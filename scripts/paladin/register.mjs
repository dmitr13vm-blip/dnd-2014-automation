import { addEquipmentButton, offerStartingOptions, openNativeOath } from "./starting-options.mjs";
import { MODULE, PALADIN_PACK, paladinLevel } from "./rules.mjs";
import { local, runOnce, warn } from "./foundry.mjs";
import { approveHealing, chooseOath, chooseStyle, divineSense, extraAttack, layOnHands, updateSenses } from "./actions.mjs";
import {
  activateProtection, addSacredWeaponAttack, canSmite, configureAttack, divineSmite, syncDefense, updateWeaponDamage
} from "./combat.mjs";
import {
  activeOathEffects, addEmissaryBonus, channelDivinity, maintainOathEffects, oathSaveBonus, oathSkillBonus,
  onOathDamage, onTurnEnd, restoreSacredLight, selectChannel
} from "./oaths.mjs";
import { preparePaladinSpells, syncOathSpells } from "./spellbook.mjs";
import {
  canSpellSmite, configureDuelAttack, endDuelOnAttack, processSpellTurn, registerSpellUse,
  resolveSpellConcentration, resolveSpellSmite
} from "./spell-effects.mjs";

import { blessedWarrior, ensureHarness, harnessDivinePower, interception, paladinOptions, reduceInterceptedDamage } from "./optional.mjs";

const actions = {
  "DlaDivineSense01": [1, activity => divineSense(activity.item)],
  "DlaLayOnHands001": [1, activity => layOnHands(activity.item)],
  "DlaChooseStyle01": [2, activity => chooseStyle(activity.actor)],
  "DlaPalSpellPrep1": [2, activity => preparePaladinSpells(activity.actor)],
  "DlaChooseOath001": [3, activity => chooseOath(activity.actor)],
  "DlaChannelDiv001": [3, activity => selectChannel(activity.actor)],
  "DlaExtraAttack01": [5, activity => extraAttack(activity.actor)],
  "DlaShieldReact01": [2, activity => activateProtection(activity.actor)],
  "DlaWarriorCantrp": [2, activity => blessedWarrior(activity.actor)],
  "DlaInterception1": [2, activity => interception(activity.actor)],
  "DlaHarnessPower2": [3, activity => harnessDivinePower(activity.item)]
};

const syncedActors = new Set();

async function hydrateFeatures(actor) {
  const pack = game.packs.get(PALADIN_PACK);
  if (!pack) return;
  const prefix = `Compendium.${PALADIN_PACK}.Item.`;
  const sources = actor.itemTypes.feat.filter(item => item._stats.compendiumSource?.startsWith(prefix));
  const updates = [];
  for (const item of sources) {
    const id = item._stats.compendiumSource.slice(prefix.length);
    const source = await pack.getDocument(id);
    if (!source) continue;

    const update = { _id: item.id };
    for (const activity of source.system.activities) {
      if (!item.system.activities.has(activity.id)) update[`system.activities.${activity.id}`] = activity.toObject();
    }
    if (source.system.uses?.max && !item.system.uses?.max) {
      update["system.uses.max"] = source.system.uses.max;
      update["system.uses.recovery"] = source.system.uses.toObject().recovery;
    }
    if (Object.keys(update).length > 1) updates.push(update);
  }
  if (updates.length) await actor.updateEmbeddedDocuments("Item", updates);
  await syncOathSpells(actor);
  await ensureHarness(actor);
  await syncDefense(actor);
  syncedActors.add(actor.uuid);
}

function button(html, label, key, callback) {
  if (!html?.querySelector || html.querySelector(`[data-dla-action="${key}"]`)) return;
  const root = html.querySelector(".message-content") ?? html;
  const control = document.createElement("button");
  control.type = "button";
  control.dataset.dlaAction = key;
  control.textContent = local(label);
  control.addEventListener("click", async event => {
    event.stopPropagation();
    control.disabled = true;
    try {
      await callback();
    } finally {
      control.disabled = false;
    }
  });
  root.append(control);
}

export function registerPaladinHooks(supported) {
  Hooks.on("dnd5e.preUseActivity", activity => {
    if (!supported() || !activity.actor) return;
    if (activity.activation?.type === "reaction" && activeOathEffects(activity.actor)
      .some(effect => effect.getFlag(MODULE, "oath").key === "turned")) return warn("TurnedReaction");
    const channel = activity.item.getFlag(MODULE, "paladinChannel");
    const action = actions[activity.id] ?? (channel && [3, () => channelDivinity(activity.item, channel)]);
    if (!action) return;
    const [level, activate] = action;
    if (!activity.actor.isOwner || paladinLevel(activity.actor) < level) return warn("WrongLevel");
    if (activity.item.getFlag(MODULE, "optionalPaladinFeature") && !paladinOptions()) return warn("OptionsDisabled");
    void runOnce(`${activity.actor.uuid}.paladin-action`, () => activate(activity));
    return false;
  });

  Hooks.on("dnd5e.preRollSavingThrowV2", config => { if (supported()) oathSaveBonus(config); });
  Hooks.on("dnd5e.preRollSkillV2", config => { if (supported()) oathSkillBonus(config); });
  Hooks.on("dnd5e.postBuildSkillRollConfig", (...args) => { if (supported()) addEmissaryBonus(...args); });
  Hooks.on("dnd5e.preRollAttackV2", (...args) => {
    if (!supported()) return;
    configureAttack(...args);
    configureDuelAttack(...args);
  });
  Hooks.on("createChatMessage", (message, _options, userId) => {
    if (supported() && message.type === "attack") {
      void runOnce(`${message.id}.duel`, () => endDuelOnAttack(message, userId));
    }
  });
  Hooks.on("dnd5e.postBuildAttackRollConfig", (...args) => { if (supported()) addSacredWeaponAttack(...args); });
  Hooks.on("dnd5e.postBuildDamageRollConfig", (...args) => { if (supported()) updateWeaponDamage(...args); });

  Hooks.on("dnd5e.postUseActivity", (activity, usage, results) => {
    if (supported() && activity.item?.type === "spell") {
      void runOnce(`${activity.uuid}.spell-activation`, () => registerSpellUse(activity, usage, results));
    }
  });
  Hooks.on("deleteActiveEffect", (effect, _options, userId) => {
    if (!supported()) return;
    resolveSpellConcentration(effect);
    void runOnce(`${effect.uuid}.light-restore`, () => restoreSacredLight(effect, userId));
  });
  Hooks.on("renderChatMessageHTML", (message, html) => {
    if (!supported()) return;
    if (canSpellSmite(message)) button(html, "ResolveSmiteSpell", "spell-smite", () =>
      runOnce(`${message.getAssociatedActor().uuid}.smite-spell`, () => resolveSpellSmite(message)));
    if (canSmite(message)) button(html, "DivineSmite", "smite", () =>
      runOnce(`${message.getAssociatedActor().uuid}.smite`, () => divineSmite(message)));
    if (game.user.isGM && message.getFlag(MODULE, "healingRequest") && !message.getFlag(MODULE, "healingApplied")) {
      button(html, "ApplyTreatment", "treatment", () => runOnce(`${message.id}.treatment`, () => approveHealing(message)));
    }
  });

  Hooks.on("renderCharacterActorSheet", (app, html) => {
    const actor = app.actor;
    if (!supported() || !actor?.isOwner || !paladinLevel(actor)) return;
    addEquipmentButton(app, html);
    if (!syncedActors.has(actor.uuid)) {
      void runOnce(`${actor.uuid}.paladin-hydrate`, () => hydrateFeatures(actor));
    }
    void runOnce(`${actor.uuid}.paladin-options`, () => offerStartingOptions(actor));
  });

  Hooks.on("renderSubclassFlow", flow => { if (supported()) void openNativeOath(flow); });

  Hooks.on("closeAdvancementManager", manager => {
    const actor = manager.actor;
    if (supported() && paladinLevel(actor)) {
      void runOnce(`${actor.uuid}.paladin-options`, () => offerStartingOptions(actor, manager));
    }
  });

  for (const hook of ["createItem", "updateItem", "deleteItem"]) {
    Hooks.on(hook, (item, ...args) => {
      const actor = item.actor;
      if (!supported() || !actor?.isOwner || !paladinLevel(actor)) return;
      if (item.type === "class" && hook !== "deleteItem" && args.at(-1) === game.user.id) {
        void runOnce(`${actor.uuid}.paladin-options`, () => offerStartingOptions(actor));
      }
      if (["class", "subclass"].includes(item.type)) {
        void runOnce(`${actor.uuid}.oath-spells`, () => syncOathSpells(actor));
      }
      if (["feat", "equipment"].includes(item.type)) {
        void runOnce(`${actor.uuid}.defense`, () => syncDefense(actor));
      }
    });
  }

  for (const hook of ["updateToken", "createToken", "deleteToken", "updateWall", "createWall", "deleteWall", "updateWorldTime"]) {
    Hooks.on(hook, () => { if (supported()) updateSenses(); });
  }
  Hooks.on("updateCombat", (combat, changes) => {
    if (!supported() || (!("turn" in changes) && !("round" in changes))) return;
    updateSenses();
    const previous = combat.combatants.get(combat.previous?.combatantId)?.actor;
    if (!game.user.isGM || game.users.activeGM?.id !== game.user.id) return;
    if (previous?.isOwner) void runOnce(`${previous.uuid}.repeat-save`, () => onTurnEnd(previous));
    const current = combat.combatant?.actor;
    if (current?.isOwner) void runOnce(`${current.uuid}.spell-turn`, () => processSpellTurn(current));
  });
  Hooks.on("updateActor", actor => {
    if (supported()) void runOnce(`${actor.uuid}.oath-expiry`, () => maintainOathEffects(actor));
  });
  Hooks.on("updateWorldTime", () => {
    if (!supported() || !game.user.isGM || game.users.activeGM?.id !== game.user.id) return;
    const actors = new Set([...game.actors, ...[...(canvas?.scene?.tokens ?? [])].map(token => token.actor)]);
    for (const actor of actors) {
      if (actor) void runOnce(`${actor.uuid}.oath-expiry`, () => maintainOathEffects(actor));
    }
  });
  Hooks.on("dnd5e.preCalculateDamage", (...args) => { if (supported()) reduceInterceptedDamage(...args); });
  Hooks.on("dnd5e.preApplyDamage", (_actor, _amount, changes, options) => {
    if (supported() && options.dlaInterception) {
      changes[`flags.${MODULE}.interceptionsUsed.${options.dlaInterception}`] = true;
    }
  });
  Hooks.on("dnd5e.applyDamage", (actor, amount) => {
    if (supported()) void runOnce(`${actor.uuid}.oath-damage`, () => onOathDamage(actor, amount));
  });
}
