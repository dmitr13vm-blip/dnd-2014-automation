import { uuidAllowed } from "../sources.mjs";
import { automationEnabled } from "../rule-config.mjs";
import { registerHigherSpellHooks } from "./higher-spells.mjs";
import { registerSpellAutomation } from "./spell-automation.mjs";
import { registerSpellSummons } from "./spell-summons.mjs";
import { registerDefense } from "./defense.mjs";
import { registerDecisions } from "./decisions.mjs";
import { permanentAlacrity, registerHighLevelHooks } from "./high-level.mjs";
import { activePower, isPaladinSpell, lateActivation, lateFeature, lateRule, restorePowerLight, syncLateProgression } from "./progression.mjs";
import { opportunityAttack, registerLateReactions } from "./reactions.mjs";
import { addEquipmentButton, offerStartingOptions, openNativeOath } from "./starting-options.mjs";
import { MODULE, PALADIN_PACK, paladinLevel } from "./rules.mjs";
import { activeToken, confirmRule, form, local, noTotalCover, readDocument, runOnce, select, targetTokens, warn } from "./foundry.mjs";
import { approveHealing, chooseOath, chooseStyle, divineSense, extraAttack, layOnHands, updateSenses } from "./actions.mjs";
import {
  activateProtection, addSacredWeaponAttack, configureAttack, updateWeaponDamage
} from "./combat.mjs";
import {
  activeOathEffects, addEmissaryBonus, channelDivinity, maintainOathEffects, oathSaveBonus, oathSkillBonus,
  onOathDamage, onTurnEnd, restoreSacredLight, selectChannel
} from "./oaths.mjs";
import { preparePaladinSpells, syncOathSpells } from "./spellbook.mjs";
import {
  burningSmite, configureDuelAttack, endDuelOnAttack, endSpellTurn, extinguishSmite, processSpellTurn, registerSpellUse,
  restoreBanished, restoreBrandLight, resolveSpellConcentration, resolveSpellHit, staggered, stopBrandInvisibility
} from "./spell-effects.mjs";

import { blessedWarrior, offerTashaOptions, harnessDivinePower, interception, paladinOptions, reduceInterceptedDamage } from "./optional.mjs";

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
  await syncLateProgression(actor);
  await permanentAlacrity(actor);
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

export function registerPaladinHooks(legacy) {
  const supported = () => legacy() && automationEnabled("paladin");
  const spells = () => game.system.id === "dnd5e" && automationEnabled("spells");
  Hooks.once("setup", () => {
    if (game.system.id !== "dnd5e") return;
    const Actor = CONFIG.Actor.documentClass;
    const prepare = Actor.prototype.prepareDerivedData;
    Actor.prototype.prepareDerivedData = function (...args) {
      const result = prepare.apply(this, args);
      if (spells()) stopBrandInvisibility(this);
      return result;
    };
  });
  const lateSpells = () => legacy() && spells();
  registerDecisions(() => supported() || spells());
  registerDefense(supported);
  registerHighLevelHooks(supported);
  registerHigherSpellHooks(lateSpells);
  registerSpellAutomation(spells);
  registerSpellSummons(lateSpells);
  registerLateReactions(supported);

  Hooks.on("dnd5e.preUseActivity", (activity, usage, dialog, message) => {
    if (!activity.actor || !automationEnabled(null, activity.item)) return;
    if (!supported()) {
      if (spells() && activity.id === "DlaPalSpellPrep1" && activity.actor.isOwner && paladinLevel(activity.actor) > 1) {
        void runOnce(`${activity.actor.uuid}.paladin-preparation`, () => preparePaladinSpells(activity.actor));
        return false;
      }
      return;
    }
    if (activity.activation?.type === "reaction" && (staggered(activity.actor) || activeOathEffects(activity.actor)
      .some(effect => effect.getFlag(MODULE, "oath").key === "turned"))) return warn("TurnedReaction");
    const late = activity.item.getFlag(MODULE, "paladinLate")?.key;
    if (late === "dread-lord" && activity.type === "attack") {
      const source = activeToken(activity.actor);
      const target = [...game.user.targets][0]?.document;
      if (!activePower(activity.actor, late) || !source || !target || !noTotalCover(source, target)
        || !targetTokens(source, lateRule(activity.actor, "dread-lord", "radius")).includes(target)) return warn("DreadShadowUnavailable");
      return;
    }
    const lateAction = lateActivation(activity) ?? (late === "relentless-avenger" && lateFeature(activity.actor, late)
      ? () => opportunityAttack(activity.actor) : null);
    if (lateAction) {
      if (!activity.actor.isOwner) return false;
      void runOnce(`${activity.actor.uuid}.paladin-late-action`, lateAction);
      return false;
    }
    if (isPaladinSpell(activity.item) && activity.activation?.type === "action"
      && activePower(activity.actor, "elder-champion")) {
      if (usage.dlaElderCastingTime === "bonus") {
        activity.updateSource({ activation: { type: "bonus", value: 1, override: true } });
      } else if (!usage.dlaElderCastingTime) {
        void runOnce(`${activity.actor.uuid}.elder-casting-time`, async () => {
          const choice = await form(local("Late.elder-champion"), select("time", local("CastingTime"),
            [["action", local("Action")], ["bonus", local("BonusAction")]]));
          const time = choice?.get("time");
          if (time) await activity.use({ ...usage, dlaElderCastingTime: time }, dialog, message);
        });
        return false;
      }
    }
    const channel = activity.item.getFlag(MODULE, "paladinChannel");
    const action = actions[activity.id] ?? (channel && [3, () => channelDivinity(activity.item, channel)]);
    if (!action) return;
    const [level, activate] = action;
    if (!activity.actor.isOwner) return false;
    if (activity.item.getFlag(MODULE, "optionalPaladinFeature") && !paladinOptions()) return warn("OptionsDisabled");
    void runOnce(`${activity.actor.uuid}.paladin-action`, async () => {
      if (await confirmRule(paladinLevel(activity.actor) >= level, "WrongLevel", undefined, activity.item)) await activate(activity);
    });
    return false;
  });

  Hooks.on("dnd5e.preRollSavingThrowV2", config => { if (supported()) oathSaveBonus(config); });
  Hooks.on("dnd5e.preRollSkillV2", config => { if (supported()) oathSkillBonus(config); });
  Hooks.on("dnd5e.postBuildSkillRollConfig", (...args) => { if (supported()) addEmissaryBonus(...args); });
  Hooks.on("dnd5e.preRollAttackV2", (...args) => {
    if (supported()) configureAttack(...args);
    if (lateSpells()) configureDuelAttack(...args);
  });
  Hooks.on("createChatMessage", (message, _options, userId) => {
    const receipt = message.getFlag(MODULE, "spellSmiteReceipt");
    const authority = game.users.activeGM?.id ?? userId;
    if (spells() && receipt?.pending?.spell === "branding-smite" && receipt.token
      && message.type === "damage" && game.user.id === authority) {
      const attack = message.getOriginatingMessage();
      const target = readDocument(receipt.token);
      if (target?.actor?.isOwner && attack?.author?.id === message.author?.id
        && message.system.targets.some(row => row.token === target.uuid && row.actor === target.actor.uuid)) {
        void runOnce(`${target.actor.uuid}.spell-smite-effects`, () => resolveSpellHit(message, target.actor));
      }
    }
    if (lateSpells() && message.type === "attack") {
      void runOnce(`${message.id}.duel`, () => endDuelOnAttack(message, userId));
    }
  });
  Hooks.on("dnd5e.postBuildAttackRollConfig", (...args) => { if (supported()) addSacredWeaponAttack(...args); });
  Hooks.on("dnd5e.postBuildDamageRollConfig", (...args) => { if (supported()) updateWeaponDamage(...args); });

  Hooks.on("dnd5e.postUseActivity", (activity, usage, results) => {
    if (spells() && activity.item?.type === "spell") {
      void runOnce(`${activity.uuid}.spell-activation`, () => registerSpellUse(activity, usage, results));
    }
  });
  Hooks.on("deleteActiveEffect", (effect, _options, userId) => {
    if (effect.getFlag?.(MODULE, "spellMark") || effect.parent?.documentName === "Actor") {
      resolveSpellConcentration(effect);
      void runOnce(`${effect.uuid}.banished-return`, () => restoreBanished(effect, userId));
      void runOnce(`${effect.uuid}.branding-light`, () => restoreBrandLight(effect, userId));
    }
    if (!supported()) return;
    void runOnce(`${effect.uuid}.light-restore`, () => restoreSacredLight(effect, userId));
    void runOnce(`${effect.uuid}.power-light-restore`, () => restorePowerLight(effect, userId));
  });
  Hooks.on("renderChatMessageHTML", (message, html) => {
    if (!supported()) return;
    if (game.user.isGM && message.getFlag(MODULE, "healingRequest") && !message.getFlag(MODULE, "healingApplied")) {
      button(html, "ApplyTreatment", "treatment", () => runOnce(`${message.id}.treatment`, () => approveHealing(message)));
    }
  });

  Hooks.on("renderCharacterActorSheet", (app, html) => {
    const actor = app.actor;
    if (!actor?.isOwner || !paladinLevel(actor)) return;
    void runOnce(`${actor.uuid}.paladin-spellbook`, () => syncOathSpells(actor));
    if (!supported()) return;
    addEquipmentButton(app, html);
    if (!syncedActors.has(actor.uuid)) {
      void runOnce(`${actor.uuid}.paladin-hydrate`, () => hydrateFeatures(actor));
    }
    void runOnce(`${actor.uuid}.paladin-options`, () => offerStartingOptions(actor));
  });

  for (const hook of ["renderCharacterActorSheet", "renderNPCActorSheet"]) {
    Hooks.on(hook, (sheet, html) => {
      const actor = sheet.actor;
      const root = html.querySelector?.(".sheet-header") ?? html;
      if (spells() && actor?.isOwner && burningSmite(actor)) {
        button(root, "ExtinguishSmite", "extinguish-smite", () => extinguishSmite(actor));
      }
    });
  }

  Hooks.on("renderSubclassFlow", (flow, html) => { if (supported()) void openNativeOath(flow, html); });
  Hooks.on("dnd5e.preAdvancementManagerRender", manager => {
    const item = manager.clone?.classes?.paladin;
    const style = item?.advancement?.byType?.ItemChoice?.find(entry => entry.id === "DlaPalStyleAdv02");
    if (!supported() || !style) return;
    const extra = ["DlaPalStyle00005", "DlaPalStyle00006", "DlaPalStyle00007"];
    const pool = style.configuration.pool.filter(entry => !extra.includes(entry.uuid.split(".").at(-1)));
    if (paladinOptions()) pool.push(...extra.map(id => ({ uuid: `Compendium.${PALADIN_PACK}.Item.${id}` })));
    style.configuration.pool = pool.filter(entry => uuidAllowed(entry.uuid));
  });

  Hooks.on("closeAdvancementManager", manager => {
    const actor = manager.actor;
    if (supported() && paladinLevel(actor)) {
      void runOnce(`${actor.uuid}.paladin-options`, () => offerStartingOptions(actor, manager));
    }
  });

  Hooks.on("dnd5e.advancementManagerComplete", ({ actor }) => {
    if (actor?.isOwner && paladinLevel(actor)) {
      void runOnce(`${actor.uuid}.paladin-level-options`, async () => {
        if (supported()) await offerTashaOptions(actor, chooseStyle);
        await syncOathSpells(actor);
      });
    }
  });

  for (const hook of ["createItem", "updateItem", "deleteItem"]) {
    Hooks.on(hook, (item, ...args) => {
      const actor = item.actor;
      if (!actor?.isOwner) return;
      const initiated = args.at(-1) === game.user.id;
      const affectsSpellbook = item.type === "class" && item.system.identifier === "paladin"
        && item.system.source?.rules !== "2024" || ["subclass","background","race"].includes(item.type) && paladinLevel(actor);
      if (initiated && affectsSpellbook) void runOnce(`${actor.uuid}.paladin-spellbook`, () => syncOathSpells(actor));
      if (!supported() || !paladinLevel(actor)) return;
      if (item.type === "class" && hook !== "deleteItem" && initiated) {
        void runOnce(`${actor.uuid}.paladin-options`, () => offerStartingOptions(actor));
      }
      if (initiated && ["class", "subclass"].includes(item.type)) {
        void runOnce(`${actor.uuid}.paladin-progression`, async () => {
          await syncLateProgression(actor);
          await permanentAlacrity(actor);
        });
      }
    });
  }

  for (const hook of ["updateToken", "createToken", "deleteToken", "updateWall", "createWall", "deleteWall", "updateWorldTime"]) {
    Hooks.on(hook, () => { if (supported()) updateSenses(); });
  }
  Hooks.on("updateCombat", (combat, changes) => {
    if ((!supported() && !lateSpells()) || (!("turn" in changes) && !("round" in changes))) return;
    if (supported()) updateSenses();
    const previous = combat.combatants.get(combat.previous?.combatantId)?.actor;
    if (!game.user.isGM || game.users.activeGM?.id !== game.user.id) return;
    if (previous?.isOwner) void runOnce(`${previous.uuid}.repeat-save`, async () => {
      if (supported()) await onTurnEnd(previous);
      if (lateSpells()) await endSpellTurn(previous);
    });
    const current = combat.combatant?.actor;
    if (spells() && current?.isOwner) void runOnce(`${current.uuid}.spell-turn`, () => processSpellTurn(current));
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
  Hooks.on("dnd5e.applyDamage", (actor, amount, options) => {
    if (supported()) void runOnce(`${actor.uuid}.oath-damage`, () => onOathDamage(actor, amount));
    const message = options.originatingMessage ?? options.origin;
    if (spells() && (amount > 0 || message?.getFlag?.(MODULE, "spellSmiteReceipt"))) void runOnce(`${actor.uuid}.spell-smite-effects`, () => resolveSpellHit(message, actor));
  });
  const staggeringDisadvantage = config => {
    const actor = config.subject?.actor ?? config.subject;
    if (lateSpells() && staggered(actor)) for (const roll of config.rolls ?? []) (roll.options ??= {}).disadvantage = true;
  };
  Hooks.on("dnd5e.preRollAttackV2", staggeringDisadvantage);
  Hooks.on("dnd5e.preRollAbilityCheckV2", staggeringDisadvantage);
  Hooks.on("dnd5e.preRollSkillV2", staggeringDisadvantage);
}
