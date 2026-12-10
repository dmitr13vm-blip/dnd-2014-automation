import { runOnce } from "../paladin/foundry.mjs";
import { feature, hasArmor, MODULE, monkRule } from "./rules.mjs";

const KEY = "unarmored-movement";
const FIELD = "system.attributes.movement.bonus";
const TERM = "@dlaMonkMovement";
const LEGACY_EFFECT = "DlaMb5f89bc9e0c9";

function isStockEffect(effect) {
  if (effect.id !== LEGACY_EFFECT || !effect.transfer || effect.disabled || effect.statuses.size) return false;
  const { system, duration } = effect.toObject();
  if (duration?.value != null) return false;
  const { changes=[], conditions } = system;
  const [change] = changes;
  return (!conditions || conditions === "{}") && changes.length === 1 && change.key === "system.attributes.movement.walk"
    && (!change.conditions || change.conditions === "{}") && change.phase === "initial"
    && change.type === "add" && change.value === "@scale.monk.unarmored-movement";
}

async function syncMovement(actor) {
  if (!actor?.isOwner || actor.type !== "character") return;
  const movement = actor.system._source.attributes?.movement;
  if (!movement) return;
  // Use the owned document even when the user has switched its automation off.
  const item = actor.itemTypes.feat.find(item => item.getFlag(MODULE, "monkFeature") === KEY);
  const legacy = item?.effects.find(isStockEffect);
  const customized = item?.effects.get(LEGACY_EFFECT) && !legacy;
  const initialized = actor.getFlag(MODULE, "monkNativeMovement");
  if (item && !initialized && !customized) {
    const existing = movement.bonus?.trim();
    const bonus = existing?.includes(TERM) ? existing : [existing, TERM].filter(Boolean).join(" + ");
    await actor.update({ [FIELD]: bonus, [`flags.${MODULE}.monkNativeMovement`]: true });
  }
  if (legacy) await legacy.delete();
}

export function registerMovement(supported) {
  // This is called from init, before the world prepares its actors for the first time.
  const Actor = CONFIG.Actor?.documentClass;
  if (Actor?.prototype.getRollData) {
    const original = Actor.prototype.getRollData;
    Actor.prototype.getRollData = function (...args) {
      const data = original.apply(this, args);
      const item = supported() && !hasArmor(this) && feature(this, KEY);
      const factor = data.scale?.monk?.[KEY];
      let scale = item ? Number(factor?.value ?? factor) : 0;
      const formula = item && monkRule(item, "bonus");
      if (formula) {
        try {
          const roll = new Roll(formula, data);
          if (roll.isDeterministic) scale = roll.evaluateSync().total;
        } catch (error) {
          console.warn("D&D 2014 Automation | Could not evaluate movement bonus", formula, error);
        }
      }
      const units = this.system.attributes?.movement?.units ?? dnd5e.utils.defaultUnits("length");
      data.dlaMonkMovement = scale ? dnd5e.utils.convertLength(scale, "ft", { to: units, legacy: false }).value : 0;
      return data;
    };

    // Keep the armor restriction on deliberately customized effects from earlier versions.
    const Effect = CONFIG.ActiveEffect?.documentClass;
    const originalEffect = Effect && Object.getOwnPropertyDescriptor(Effect.prototype, "isSuppressed");
    if (originalEffect?.get) Object.defineProperty(Effect.prototype, "isSuppressed", { ...originalEffect, get() {
      return originalEffect.get.call(this) || (this.id === LEGACY_EFFECT
        && this.item?.getFlag(MODULE, "monkFeature") === KEY && hasArmor(this.actor));
    } });
  }
  const sync = actor => supported() && actor && void runOnce(`${actor.uuid}.monk-movement`, () => syncMovement(actor));
  Hooks.on("renderCharacterActorSheet", sheet => sync(sheet.actor));
  Hooks.on("dnd5e.advancementManagerComplete", ({ actor }) => sync(actor));
  Hooks.on("createItem", (item, _options, userId) => {
    if (userId === game.user.id && item.getFlag(MODULE, "monkFeature") === KEY) sync(item.actor);
  });
  Hooks.once("ready", () => {
    if (game.user.isActiveGM) for (const actor of game.actors) {
      if (actor.itemTypes.feat?.some(item => item.getFlag(MODULE, "monkFeature") === KEY)) sync(actor);
    }
  });
}
