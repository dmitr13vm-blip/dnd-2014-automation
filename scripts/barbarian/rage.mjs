import { activeToken, escape, form, runOnce, sendNotice } from "../paladin/foundry.mjs";
import { MODULE } from "../paladin/rules.mjs";
import { noteSpent } from "../paladin/turn-actions.mjs";
import { requirementMode } from "../rule-config.mjs";
import {
  activityKey, add, feature, hasHeavyArmor, rageEffect, rageState, RAGE_STATUS, isIncapacitated, override, rule, setting,
  statusEffect, turnKey
} from "./rules.mjs";

const PHYSICAL = ["bludgeoning", "piercing", "slashing"];
const ARMOR_SENSITIVE = new Set(["fast-movement", "rage-physical"]);
const RAGE_EVIDENCE = "barbarianRageEvidence";

function resistance(types) {
  return types.map(type => add("system.traits.dr.value", type));
}

export function rageChanges(actor, state, item=feature(actor, "rage")) {
  const changes = hasHeavyArmor(actor) ? [] : resistance(PHYSICAL);
  if (feature(actor, "totem-3-bear")) {
    const types = Object.keys(CONFIG.DND5E.damageTypes).filter(type => type !== "psychic" && !PHYSICAL.includes(type));
    changes.push(...resistance(types), ...resistance(hasHeavyArmor(actor) ? PHYSICAL : []));
  }
  if (feature(actor, "mindless-rage")) {
    changes.push(add("system.traits.ci.value", "charmed"), add("system.traits.ci.value", "frightened"));
  }
  if (!hasHeavyArmor(actor) && feature(actor, "totem-3-elk")) {
    changes.push(add("system.attributes.movement.walk", rule(item, "barbarian-rage", "elkSpeed", 15)));
  }
  if (!state.eagleRest && feature(actor, "totem-14-eagle")) {
    changes.push({ key: "system.attributes.movement.fly", type: "upgrade", value: "@attributes.movement.walk" });
  }
  if (state.size) changes.push(override("system.traits.size", state.size));
  if (state.size) {
    const spaces = state.size === "huge" ? 3 : 2;
    changes.push(override("token.width", spaces), override("token.height", spaces));
  }
  if (state.surge === 6) changes.push(add("system.attributes.ac.bonus", 1));
  return changes;
}

function rageDocument(actor, item, state) {
  return statusEffect(item.name, item.img, "barbarianRage", state, {
    statuses: [RAGE_STATUS], duration: { value: state.expires - game.time.worldTime, units: "seconds" },
    changes: rageChanges(actor, state, item)
  });
}

export async function attainedRageState(actor, patch) {
  const effect = rageEffect(actor);
  const old = effect?.getFlag(MODULE, "barbarianRage");
  if (!old) return;
  const state = { ...old, ...patch };
  const doc = rageDocument(actor, feature(actor, "rage"), state);
  await effect.update({ [`flags.${MODULE}.barbarianRage`]: state, "system.changes": doc.system.changes });
  return state;
}

export async function enterRage(actor, item, use, configurePath, entered) {
  const active = rageEffect(actor);
  const token = activeToken(actor);
  const duration = rule(item, "barbarian-rage", "seconds", 60);
  const state = await configurePath(actor, { turn: turnKey(actor, token), source: token?.uuid,
    expires: game.time.worldTime + duration, id: foundry.utils.randomID(), heavy: hasHeavyArmor(actor) });
  if (active) await active.delete();
  for (const effect of actor.concentration?.effects ?? []) await actor.endConcentration(effect.id);
  const data = rageDocument(actor, item, state);
  data.origin = item.uuid;
  await actor.createEmbeddedDocuments("ActiveEffect", [data]);
  if (token) await sendNotice(actor, `<p><strong>${escape(item.name)}</strong></p>`);
  await entered(actor, state);
}

export async function rageEvidence(actor, combat=game.combats.active) {
  if (!actor?.isOwner || !feature(actor, "rage") || !combat?.started) return;
  if (actor.getFlag(MODULE, RAGE_EVIDENCE) !== combat.id) await actor.setFlag(MODULE, RAGE_EVIDENCE, combat.id);
}

export function shouldEndRage({ persistent, unconscious, active, participated }) {
  return active && (unconscious || (!persistent && !participated));
}

export async function rageAtTurnEnd(actor, combat) {
  if (!actor?.isOwner || !feature(actor, "rage")) return;
  const participated = actor.getFlag(MODULE, RAGE_EVIDENCE) === combat.id;
  const effect = rageEffect(actor);
  if (shouldEndRage({ persistent: !!feature(actor, "persistent-rage"), unconscious: actor.statuses.has("unconscious"),
    active: !!effect, participated })) await effect.delete();
  if (participated) await actor.unsetFlag(MODULE, RAGE_EVIDENCE);
}

export async function maintainRage(actor) {
  const effect = actor.effects?.find(row => row.getFlag(MODULE, "barbarianRage"));
  const state = effect?.getFlag(MODULE, "barbarianRage");
  if (!state || !actor.isOwner) return;
  if (!feature(actor, "rage") || effect.duration?.expired || state.expires <= game.time.worldTime
    || actor.statuses.has("unconscious") || actor.statuses.has("dead")) return effect.delete();
  if (state.heavy !== hasHeavyArmor(actor)) await attainedRageState(actor, { heavy: hasHeavyArmor(actor) });
}

export async function cleanRage(effect, userId, cleanupPath) {
  const state = effect.getFlag(MODULE, "barbarianRage");
  const actor = effect.parent;
  if (!state || !actor?.isOwner || game.user.id !== (game.users.activeGM?.id ?? userId)) return;
  await cleanupPath(actor, state);
  if (state.frenzy && typeof actor.toggleStatusEffect === "function") await actor.toggleStatusEffect("exhaustion", { levels: 1 });
  const hp = actor.system.attributes.hp;
  if (feature(actor, "rage-beyond-death") && hp.value === 0) {
    if (actor.system.attributes.death?.failure >= 3) await actor.toggleStatusEffect("dead", { active: true });
    else await actor.updateDowned?.({});
  }
}

export function registerRageHooks(supported, configurePath, entered, cleanupPath) {
  Hooks.on("dnd5e.preUseActivity", (activity, use, dialog, message) => {
    if (!supported() || !activity.actor) return;
    const { actor, item } = activity;
    if (item.getFlag(MODULE, "barbarianFeature") === "rage") {
      const ending = activityKey(activity) === "end-rage";
      if (ending) {
        const active = rageEffect(actor);
        if (!active) return false;
        void runOnce(`${actor.uuid}.stop-rage`, async () => {
          await active.delete();
          await noteSpent(actor, "bonus", activeToken(actor));
        });
        return false;
      }
      if (!feature(actor, "rage") || isIncapacitated(actor)) return false;
      if (Number(item.system.uses.max) === 0 && use.consume !== false) (use.consume ??= {}).resources = false;
      return;
    }
    if (item.type !== "spell" || !rageEffect(actor) || use.dlaRageApproved) return;
    const mode = requirementMode(item);
    if (mode === "effects") return;
    if (mode === "strict") {
      ui.notifications.warn(setting("NoSpellInRage"));
      return false;
    }
    void runOnce(`${activity.uuid}.rage-spell`, async () => {
      if (await form(setting("Rage"), `<p>${escape(setting("NoSpellInRage"))}</p>`, { modal: true })) {
        await activity.use({ ...use, dlaRageApproved: true }, dialog, message);
      }
    });
    return false;
  });
  Hooks.on("dnd5e.postUseActivity", (activity, use) => {
    if (supported() && activity.actor?.isOwner && activityKey(activity) === "rage") {
      void runOnce(`${activity.actor.uuid}.start-rage`, () => enterRage(activity.actor, activity.item, use, configurePath, entered));
    }
  });
  Hooks.on("deleteActiveEffect", (effect, _options, userId) => {
    if (supported()) void runOnce(`${effect.uuid}.rage-cleanup`, () => cleanRage(effect, userId, cleanupPath));
  });
  Hooks.on("updateActor", (actor, changes) => {
    if (supported() && ("system" in changes || "effects" in changes) && actor.effects?.some(effect => effect.getFlag(MODULE, "barbarianRage"))) {
      void runOnce(`${actor.uuid}.rage-maintain`, () => maintainRage(actor));
    }
  });
  Hooks.on("updateWorldTime", () => {
    if (!supported() || !game.user.isActiveGM) return;
    const sceneActors = [...(canvas?.scene?.tokens ?? [])].map(token => token.actor);
    for (const actor of new Set([...sceneActors, ...game.actors])) if (actor?.effects.some(effect => effect.getFlag(MODULE, "barbarianRage"))) {
      void runOnce(`${actor.uuid}.rage-maintain`, () => maintainRage(actor));
    }
  });
  Hooks.on("updateItem", (item, changes, _options, userId) => {
    if (supported() && userId === game.user.id && changes.system?.equipped !== undefined && rageState(item.actor)) {
      void runOnce(`${item.actor.uuid}.rage-maintain`, () => maintainRage(item.actor));
    }
  });
  Hooks.on("dnd5e.preBeginConcentrating", (actor, item) => {
    if (supported() && rageEffect(actor) && requirementMode(item) === "strict") return false;
  });
}

export function installArmorSensitiveEffects(Actor, ActiveEffect) {
  const source = Object.getOwnPropertyDescriptor(ActiveEffect.prototype, "isSuppressed");
  if (!source?.get) return;
  Object.defineProperty(ActiveEffect.prototype, "isSuppressed", {
    ...source, get() {
      if (source.get.call(this)) return true;
      return ARMOR_SENSITIVE.has(this.item?.getFlag(MODULE, "barbarianFeature")) && !!hasHeavyArmor(this.actor);
    }
  });
  const original = Actor.prototype.prepareDerivedData;
  Actor.prototype.prepareDerivedData = function (...args) {
    const result = original.apply(this, args);
    if (this.statuses && this.effects?.size) {
      const state = rageState(this);
      if (state && feature(this, "mindless-rage")) {
        this.statuses.delete("charmed");
        this.statuses.delete("frightened");
      }
      if (state && feature(this, "rage-beyond-death") && this.system.attributes.hp.value === 0 && !this.statuses.has("dead")) {
        this.statuses.delete("unconscious");
      }
    }
    return result;
  };
  const downed = Actor.prototype.updateDowned;
  Actor.prototype.updateDowned = function (...args) {
    if (this.system.attributes?.hp?.value === 0 && rageEffect(this) && feature(this, "rage-beyond-death")) return;
    return downed.apply(this, args);
  };
}
