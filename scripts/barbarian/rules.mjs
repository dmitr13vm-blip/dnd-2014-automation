import { automationEnabled, ruleValue } from "../rule-config.mjs";
import { moduleText } from "../content-language.mjs";
import { activeToken } from "../paladin/foundry.mjs";
import { MODULE } from "../paladin/rules.mjs";

export const BARBARIAN_PACK = `${MODULE}.barbarian-2014`;
export const RAGE_STATUS = "dlaRaging";
export const RECKLESS_STATUS = "dlaReckless";
export const setting = (key, data) => moduleText(`Barbarian.${key}`, data);

export function barbarianClass(actor) {
  const item = actor?.classes?.barbarian;
  if (item?.system.source?.rules === "2014" && item.getFlag(MODULE, "barbarianFeature") === "barbarian") return item;
}

export function barbarianLevel(actor) {
  return barbarianClass(actor)?.system.levels ?? 0;
}

export function feature(actor, key) {
  return actor?.itemTypes?.feat?.find(item => item.getFlag(MODULE, "barbarianFeature") === key
    && automationEnabled("barbarian", item));
}

export function hasHeavyArmor(actor) {
  return actor?.itemTypes?.equipment?.some(item => item.system.equipped && item.system.type?.value === "heavy");
}

export function isIncapacitated(actor) {
  return ["dead", "unconscious", "incapacitated", "stunned", "paralyzed", "petrified"].some(status => actor.statuses.has(status));
}

export function rageEffect(actor) {
  return actor?.effects?.find(effect => !effect.disabled && !effect.isSuppressed && !effect.duration?.expired
    && effect.getFlag(MODULE, "barbarianRage"));
}

export function rageState(actor) {
  return rageEffect(actor)?.getFlag(MODULE, "barbarianRage");
}

export function turnKey(actor, token=activeToken(actor)) {
  const combat = game.combats.active;
  const entry = combat?.started && combat.combatants.find(row => row.tokenId === token?.id && row.actor?.uuid === actor.uuid);
  return entry ? `${combat.id}.${combat.round}.${combat.turn}` : `world.${Math.floor(game.time.worldTime / 6)}`;
}

export function isOwnTurn(actor, token=activeToken(actor)) {
  const combat = game.combats.active;
  if (!combat?.started || !combat.combatants.some(row => row.actor?.uuid === actor.uuid)) return true;
  return combat.combatant?.actor?.uuid === actor.uuid && (!token || combat.combatant.tokenId === token.id);
}

export const hasRageBenefit = actor => rageEffect(actor) && !hasHeavyArmor(actor);
export const damageBonus = actor => Number(actor.system.scale?.barbarian?.["rage-damage"] ?? 0);
export const saveDC = (actor, ability) => 8 + actor.system.attributes.prof + actor.system.abilities[ability].mod;
export const rule = (item, group, name, native) => ruleValue(group, name, item, native);
export const isFoe = (a, b) => a && b && a !== b && (a.disposition * b.disposition < 0 || b.combatant?.isEnemy === true);

export const activityKey = activity => activity.item.getFlag(MODULE, "barbarianActions")?.[activity.id];

export function statusEffect(name, img, key, value, { statuses=[], changes=[], duration }={}) {
  return { name, img, type: "base", statuses, system: { changes }, ...(duration ? { duration } : {}),
    flags: { [MODULE]: { [key]: value } } };
}

export const add = (key, value) => ({ key, type: "add", value });
export const multiply = (key, value) => ({ key, type: "multiply", value });
export const override = (key, value) => ({ key, type: "override", value });
