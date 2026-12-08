export const MODULE = "dnd-2014-automation";
export const PALADIN_PACK = `${MODULE}.paladin-2014`;
export const STYLES = ["defense", "dueling", "great-weapon-fighting", "protection"];

export function paladinLevel(actor) {
  const cls = actor?.classes?.paladin;
  return cls?.system.source?.rules === "2024" ? 0 : (cls?.system.levels ?? 0);
}

export function legacyFeature(actor, id) {
  return actor?.itemTypes?.feat?.find(item =>
    item.system.identifier === id && item.system.source?.rules === "2014"
  );
}

export function creatureKind(actor) {
  return actor?.system?.details?.type?.value ?? actor?.system?.traits?.type?.value ?? "";
}

export function isHolySenseKind(kind) {
  return ["celestial", "fiend", "undead"].includes(kind);
}

export function isLayOnHandsTarget(actor) {
  return Boolean(actor?.system.attributes?.hp) && !["undead", "construct"].includes(creatureKind(actor));
}

export function healingCost(healing, remedies, remaining) {
  if (!Number.isSafeInteger(healing) || healing < 0 || !Number.isSafeInteger(remedies) || remedies < 0) return null;
  if (healing && remedies) return null;
  const cost = healing + 5 * remedies;
  return cost > 0 && cost <= remaining ? cost : null;
}

export function spellSlots(actor) {
  return Object.entries(actor?.system?.spells ?? {}).flatMap(([key, slot]) => {
    const level = key === "pact" ? slot.level : Number(/^spell([1-9])$/.exec(key)?.[1]);
    return Number.isInteger(level) && level > 0 && slot.value > 0 ? [{ key, level, value: slot.value }] : [];
  }).sort((a, b) => a.level - b.level);
}

export function smiteDice(level, targetKind) {
  const extra = Number(targetKind === "fiend" || targetKind === "undead");
  return Math.min(5, level + 1) + extra;
}

export function isMeleeWeapon(item) {
  return item?.type === "weapon" && item.system.identifier !== "unarmed-strike"
    && !["natural", "unarmed"].includes(item.system.type?.value)
    && (item.system.attackType === "melee" || ["simpleM", "martialM"].includes(item.system.type?.value));
}

export function equipped(actor, kinds) {
  return actor.itemTypes.equipment?.some(item => item.system.equipped && kinds.includes(item.system.type?.value));
}

export function styleItem(actor, style) {
  return actor.itemTypes.feat?.find(item => item.flags?.[MODULE]?.paladinStyle === style);
}

export function duelingApplies(actor, item, mode) {
  if (!isMeleeWeapon(item) || !item.system.equipped || !["oneHanded", "thrown"].includes(mode)) return false;
  return !actor.itemTypes.weapon?.some(other => other.id !== item.id && other.system.equipped
    && other.system.identifier !== "unarmed-strike");
}

export function greatWeaponApplies(item, mode, actionType) {
  return isMeleeWeapon(item) && item.system.equipped && mode === "twoHanded" && actionType === "mwak"
    && (item.system.properties?.has("two") || item.system.properties?.has("ver"));
}

export function rerollWeaponDice(formula) {
  // Native weapon dice are the leading term. Leave damage riders and any existing reroll rule in place.
  return formula.replace(/^(\s*\d*d\d+)(?![a-z\d])/i, "$1ro<=2");
}

export function preparationLimit(actor) {
  return Math.max(1, (actor.system.abilities?.cha?.mod ?? 0) + Math.floor(paladinLevel(actor) / 2));
}
