import { automationEnabled } from "../rule-config.mjs";
import { activeToken, runOnce } from "../paladin/foundry.mjs";
import { MODULE } from "../paladin/rules.mjs";
import { toSceneDistance, measureWithin } from "../geometry.mjs";
import { installReckless, installTests, maintainInitiative, recordFirstAttack, registerCombat } from "./combat.mjs";
import { followUpClaws, pathDamageTaken, registerPathCombat } from "./path-combat.mjs";
import { activatePath, applyTurnExpiry, bestialSoul, chooseDevelopment, cleanPath, configurePath, runPathAction, syncSpikes } from "./paths.mjs";
import { registerProgression } from "./progression.mjs";
import { attainedRageState, installArmorSensitiveEffects, rageAtTurnEnd, registerRageHooks } from "./rage.mjs";
import { activityKey, add, feature, isFoe, rageEffect, rageState, RAGE_STATUS, RECKLESS_STATUS, setting, statusEffect, turnKey } from "./rules.mjs";
import { burstAtTurnEnd, expireMagicAwareness, magicAwareness, resetSpellSlot, rollWildSurge, triggerWildSurge,
  updateMagicAwareness, useBolsteringMagic } from "./wild-magic.mjs";
import { registerSpikedGrapple, trySpikedGrapple } from "./grapple.mjs";

const AURA = "barbarianWildWard";
const auraScenes = new Set();

async function syncWildAura(scene) {
  const sources = [...scene.tokens].filter(token => rageState(token.actor)?.surge === 6 && feature(token.actor, "wild-surge"));
  if (sources.length) auraScenes.add(scene.id);
  else auraScenes.delete(scene.id);
  for (const token of scene.tokens) {
    const actor = token.actor;
    if (!actor?.isOwner) continue;
    const source = sources.find(origin => token !== origin && token.disposition === origin.disposition
      && measureWithin(origin, token, 10));
    const effect = actor.effects.find(effect => effect.getFlag(MODULE, AURA));
    if (source && !effect) {
      const item = feature(source.actor, "wild-surge");
      await actor.createEmbeddedDocuments("ActiveEffect", [statusEffect(item.name, item.img, AURA, true,
        { changes: [add("system.attributes.ac.bonus", 1)] })]);
    } else if (!source && effect) await effect.delete();
  }
}

function installWildTerrain(Token, supported) {
  if (!Token?.prototype._getMovementCostFunction) return;
  const original = Token.prototype._getMovementCostFunction;
  Token.prototype._getMovementCostFunction = function (...args) {
    const calculate = original.apply(this, args);
    if (!supported() || !this.actor || !this.document.parent) return calculate;
    const scene = this.document.parent;
    const origins = [...scene.tokens].filter(token => rageState(token.actor)?.surge === 7 && isFoe(token, this.document));
    if (!origins.length || this.actor.system.attributes.movement.ignoredDifficultTerrain?.has("all")) return calculate;
    const radius = toSceneDistance(scene.grid, 15);
    return (from, to, distance, segment) => {
      const cost = calculate(from, to, distance, segment);
      if (["blink", "fly", "burrow"].includes(segment?.action)) return cost;
      const end = scene.grid.isGridless ? to : scene.grid.getCenterPoint(to);
      const rough = end && origins.some(token => scene.grid.measurePath([token.getCenterPoint(), end]).distance <= radius);
      return rough ? Math.max(cost, distance * 2) : cost;
    };
  };
}

function registerBarbarianStatuses() {
  const status = [
    [RAGE_STATUS, setting("Rage"), "berserker"],
    [RECKLESS_STATUS, setting("Reckless"), "beast"]
  ];
  for (const [id, name, icon] of status) {
    const data = { name, img: `modules/${MODULE}/assets/barbarian/${icon}.webp` };
    CONFIG.DND5E.conditionTypes[id] = data;
    CONFIG.statusEffects[id] = { ...data, id, _id: dnd5e.utils.staticID(`dnd5e${id}`) };
  }
}

export function registerBarbarian(legacy, waitForAttack) {
  const supported = () => legacy() && automationEnabled("barbarian");
  registerRageHooks(supported, configurePath, (actor, state) => activatePath(actor, state, rollWildSurge), cleanPath);
  registerProgression(supported, {
    chooseDevelopment: async actor => { await syncSpikes(actor); await chooseDevelopment(actor); },
    chooseRest: bestialSoul
  });
  registerPathCombat(supported);
  registerSpikedGrapple(supported);
  registerCombat(supported, { damaged: pathDamageTaken, spellSlotReset: resetSpellSlot });
  Hooks.once("setup", () => {
    if (game.system.id !== "dnd5e") return;
    registerBarbarianStatuses();
    const Actor = CONFIG.Actor.documentClass;
    installArmorSensitiveEffects(Actor, CONFIG.ActiveEffect.documentClass);
    installReckless(CONFIG.DND5E.activityTypes.attack.documentClass, supported);
    installTests(Actor, CONFIG.Dice.D20Roll, supported);
    maintainInitiative(Actor, supported);
    installWildTerrain(CONFIG.Token.objectClass, supported);
  });

  Hooks.on("dnd5e.postRollAttack", (rolls, { subject }) => {
    const attack = rolls[0]?.parent;
    if (supported() && attack && attack.author?.id === game.user.id) recordFirstAttack(attack, subject);
  });

  Hooks.on("dnd5e.preUseActivity", (activity, use) => {
    if (!supported() || !activity.actor || !feature(activity.actor, "feral-instinct")) return;
    const actor = activity.actor;
    if (actor.statuses.has("surprised") && !rageEffect(actor) && activityKey(activity) !== "rage"
      && game.combats.active?.combatant?.actor?.uuid === actor.uuid) {
      ui.notifications.warn(setting("SurprisedRage"));
      return false;
    }
  });

  Hooks.on("dnd5e.postUseActivity", (activity, _use, result) => {
    if (!supported() || !activity.actor?.isOwner || !automationEnabled("barbarian", activity.item)) return;
    const key = activityKey(activity);
    if (!key) return;
    const { actor, item } = activity;
    if (key === "rage" && feature(actor, "feral-instinct") && actor.statuses.has("surprised")) {
      void actor.toggleStatusEffect("surprised", { active: false });
    }
    void runOnce(`${activity.uuid}.barbarian-use`, async () => {
      if (key === "magic-awareness") await magicAwareness(item, result.message);
      else if (key === "bolstering-magic") await useBolsteringMagic(item);
      else if (key === "wild-surge-repeat") await triggerWildSurge(item);
      else if (key === "beast-claw-follow-up") await followUpClaws(item);
      else if (key === "battlerager-grapple") await trySpikedGrapple(item, result.message);
      else if (key === "unstable-backlash") ui.notifications.info(setting("TriggeredReaction"));
      else if (["infectious-fury", "beast-tail-defense", "raging-storm", "spirit-shield"].includes(key)) {
        ui.notifications.info(setting("TriggeredReaction"));
      } else await runPathAction(key, item, result.message, waitForAttack);
    });
  });
  Hooks.on("dnd5e.rollSavingThrow", (rolls, { subject }) => {
    if (supported() && subject.isOwner && feature(subject, "unstable-backlash") && rageEffect(subject)
      && rolls[0]?.isFailure) {
      void runOnce(`${subject.uuid}.unstable-save`, () => pathDamageTaken(subject, 1, { dlaBarbarianSecondary: true }));
    }
  });
  Hooks.on("preUpdateActor", (actor, changes, options) => {
    if (!supported() || options.dlaBarbarianTemp || !actor.getFlag(MODULE, "barbarianTemp")) return;
    const temp = changes.system?.attributes?.hp?.temp ?? changes["system.attributes.hp.temp"];
    if (temp > actor.system.attributes.hp.temp) foundry.utils.setProperty(changes, `flags.${MODULE}.-=barbarianTemp`, null);
  });
  Hooks.on("dnd5e.rollDeathSaveV2", (_rolls, details) => {
    if (supported() && rageEffect(details.subject) && feature(details.subject, "rage-beyond-death")
      && details.outcome === "dead") details.outcome = null;
  });
  for (const hook of ["createItem", "updateItem", "deleteItem"]) Hooks.on(hook, (item, ...args) => {
    if (!supported() || !item.actor?.isOwner || args.at(-1) !== game.user.id) return;
    if (["spiked-armor", "battlerager-armor"].includes(item.system.identifier)) {
      void runOnce(`${item.actor.uuid}.spikes`, () => syncSpikes(item.actor));
    }
  });
  Hooks.on("combatTurnChange", (combat, previous, current) => {
    if (!supported() || !game.user.isActiveGM || !current?.round
      || previous?.combatantId === current.combatantId && previous.round === current.round) return;
    const ended = previous?.round && combat.combatants.get(previous.combatantId);
    const started = combat.combatants.get(current.combatantId);
    if (ended?.actor?.isOwner) {
      const key = `${combat.id}.${previous.round}.${previous.turn}`;
      void runOnce(`${key}.barbarian-end`, async () => {
        await burstAtTurnEnd(ended.actor, ended.token);
        await applyTurnExpiry(ended.token, ended.actor, true, key);
        await expireMagicAwareness(ended.actor, key);
        await rageAtTurnEnd(ended.actor, combat);
        if (feature(ended.actor, "totem-14-eagle") && rageEffect(ended.actor)) {
          await attainedRageState(ended.actor, { eagleRest: true });
          await ended.token?.updateFalling?.();
          if (ended.actor.statuses.has("falling")) await ended.token?.plummet?.();
        }
      });
    }
    if (started?.actor?.isOwner) {
      void runOnce(`${combat.id}.${current.round}.${started.id}.barbarian-start`, async () => {
        await applyTurnExpiry(started.token, started.actor);
        if (rageState(started.actor)?.eagleRest) await attainedRageState(started.actor, { eagleRest: false });
      });
    }
  });

  const syncAura = (scene, force=false) => {
    if (supported() && game.user.isActiveGM && scene && (force || auraScenes.has(scene.id))) {
      void runOnce(`${scene.id}.wild-ward`, () => syncWildAura(scene));
    }
  };
  Hooks.on("canvasReady", canvas => syncAura(canvas.scene, true));
  Hooks.on("moveToken", (token, _movement, _operation, user) => {
    syncAura(token.parent);
    if (supported()) updateMagicAwareness(token.parent);
    if (supported() && feature(token.actor, "totem-14-tiger") && token.isOwner && user?.id === game.user.id) {
      void token.setFlag(MODULE, "barbarianMovementTurn", turnKey(token.actor, token));
    }
  });
  Hooks.on("deleteToken", token => syncAura(token.parent));
  for (const hook of ["createActiveEffect", "updateActiveEffect", "deleteActiveEffect"]) Hooks.on(hook, effect => {
    if (effect.getFlag?.(MODULE, "barbarianRage")) {
      syncAura(activeToken(effect.parent)?.parent ?? globalThis.canvas?.scene, true);
    }
  });
}
