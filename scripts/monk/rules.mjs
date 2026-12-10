import { automationEnabled, requirementMode, ruleValue } from "../rule-config.mjs";
import { resolveWorkflowSave } from "../workflow-rules.mjs";
import { moduleText } from "../content-language.mjs";
import { activeToken, escape, form, sendNotice } from "../paladin/foundry.mjs";
import { MODULE } from "../paladin/rules.mjs";
import { reserveReaction } from "../paladin/combat.mjs";
import { noteSpent } from "../paladin/turn-actions.mjs";
import { isIncapacitated, isOwnTurn, turnKey } from "../barbarian/rules.mjs";

export { MODULE, isIncapacitated, isOwnTurn, turnKey, activeToken, noteSpent };
export const PACK = `${MODULE}.monk-2014`;
export const monkText = (key, data) => moduleText(`Monk.${key}`, data);
export const monkRule = (item, name, native, group=item?.system?.identifier) => ruleValue(group, name, item, native);
export const kiCost = (item, native, group) => monkRule(item, "kiCost", native, group);
export const artwork = (key="ki") => `modules/${MODULE}/assets/monk/${key}.webp`;

export function classItem(actor) {
  const item = actor?.classes?.monk;
  if (item?.system.source?.rules === "2014" && item.getFlag(MODULE, "monkFeature") === "monk") return item;
}

export const monkLevel = actor => classItem(actor)?.system.levels ?? 0;

export function feature(actor, key) {
  const item = actor?.itemTypes?.feat?.find(item => item.getFlag(MODULE, "monkFeature") === key);
  if (!item || !automationEnabled("monk", item)) return;
  if (item.getFlag(MODULE, "monkOptional") && game.settings.get(MODULE, "monkOptions") === false) return;
  return item;
}

export const ki = actor => feature(actor, "ki");
export const kiAvailable = actor => Math.max(0, ki(actor)?.system.uses?.value ?? 0);
export function monkRollData(actor, extra={}) {
  return { ...actor.getRollData(), monkLevel: monkLevel(actor), martialArtsDie: maDie(actor), ...extra };
}

export function monkSave(item, ability, { half, abilityField, data }={}) {
  const actor = item.actor;
  const dcAbility = monkRule(item, "dcAbility", "wis");
  return resolveWorkflowSave(item.system.identifier, item, {
    ability, dc: 8 + actor.system.attributes.prof + actor.system.abilities[dcAbility].mod,
    half, abilityField, data: monkRollData(actor, data)
  });
}
export const actionData = activity => activity.item.getFlag(MODULE, "monkActions")?.[activity.id];
export const optionalKiCap = level => level >= 17 ? 6 : level >= 13 ? 5 : level >= 9 ? 4 : level >= 5 ? 3 : 0;

export function maDie(actor) {
  const level = monkLevel(actor);
  const scale = actor.system.scale?.monk?.["martial-arts"];
  const size = Number(scale?.value ?? scale);
  return size || (level >= 17 ? 10 : level >= 11 ? 8 : level >= 5 ? 6 : 4);
}

export function hasArmor(actor) {
  return !!actor.itemTypes?.equipment?.some(item => item.system.equipped && ["light", "medium", "heavy", "shield"].includes(item.system.type?.value));
}

export const weaponKey = item => item?.system.type?.baseItem || item?.system.identifier;
export const standardWeapon = item => item.type === "weapon" && !!item.system.identifier
  && item.getFlag(MODULE, "legacyWeapon") === item.system.identifier && item.system.identifier !== "unarmed-strike";
export const dedicatedCandidate = item => ["simpleM", "simpleR", "martialM", "martialR"].includes(item.system.type?.value)
  && item.system.quantity !== 0 && item.system.proficiencyMultiplier > 0 && !item.getFlag(MODULE, "monkWeapon")
  && !item.system.properties?.has("hvy") && !item.system.properties?.has("spc");
export const unarmed = item => ["unarmed-strike", "monk-unarmed-strike", "astral-arms-strike"].includes(item?.system.identifier);
export const kensei = (actor, item) => (actor?.getFlag(MODULE, "kenseiWeapons") ?? []).includes(weaponKey(item));

export function monkWeapon(actor, item) {
  if (!item || item.type !== "weapon") return false;
  const key = item.system.identifier;
  const properties = item.system.properties;
  return unarmed(item) || key === "deflected-missile" || weaponKey(item) === "shortsword"
    || (item.system.type.value === "simpleM" && !properties?.has("hvy") && !properties?.has("two"))
    || (feature(actor, "dedicated-weapon") && actor.getFlag(MODULE, "monkDedicatedWeapon") === item.id)
    || kensei(actor, item);
}

export function dedicatedWeapons(actor) {
  return actor.itemTypes.weapon.filter(weapon => dedicatedCandidate(weapon) && !monkWeapon(actor, weapon));
}

export function blockingWeapon(actor) {
  return actor.itemTypes.weapon.find(weapon => weapon.system.equipped && weapon.system.quantity !== 0
    && !monkWeapon(actor, weapon) && weapon.system.identifier !== "radiant-bolt");
}

export function useMartialArts(actor, item) {
  return !!feature(actor, "martial-arts") && monkWeapon(actor, item) && !hasArmor(actor) && !blockingWeapon(actor);
}

export function monkEffects(actor, key) {
  return actor?.effects?.filter(effect => {
    const flag = effect.getFlag?.(MODULE, "monkEffect");
    return flag && (!key || flag.key === key) && !effect.disabled && !effect.isSuppressed && !effect.duration?.expired
      && automationEnabled("monk");
  }) ?? [];
}

export const hasEffect = (actor, key) => monkEffects(actor, key)[0];
export const flag = effect => effect?.getFlag(MODULE, "monkEffect");
export const statusChange = (key, value, type="add") => ({ key, value, type });

export async function effectOn(target, item, key, {
  source=item.actor, statuses=[], changes=[], seconds, phase, fields={}
}={}) {
  if (!target?.isOwner || !source) return;
  if (seconds) seconds = Math.max(1, seconds);
  const existing = monkEffects(target, key).find(effect => flag(effect).source === source.uuid);
  const mark = { key, source: source.uuid, phase,
    ...(phase ? { turn: turnKey(source) } : {}), ...fields };
  const data = { type: "base", name: item.name, img: item.img ?? artwork(), origin: item.uuid,
    statuses, system: { changes }, flags: { [MODULE]: { monkEffect: mark } },
    ...(seconds ? { duration: { units: "seconds", value: seconds } } : {}) };
  if (existing) await existing.delete();
  return (await target.createEmbeddedDocuments("ActiveEffect", [data]))[0];
}

const spent = new Map();

export async function spendKi(actor, amount, activation) {
  if (!amount) return true;
  if (!actor?.isOwner || !Number.isInteger(amount) || amount < 0) return false;
  const pending = spent.get(actor.uuid) ?? Promise.resolve();
  const next = pending.catch(() => {}).then(async () => {
    const pool = ki(actor);
    if (!pool || kiAvailable(actor) < amount) {
      ui.notifications.warn(monkText("NotEnoughKi", { amount }));
      return false;
    }
    const updates = { "system.uses.spent": pool.system.uses.spent + amount };
    if (activation === "action" && isOwnTurn(actor)) {
      await pool.update(updates);
      await actor.setFlag(MODULE, "monkKiAction", turnKey(actor));
      return true;
    }
    await pool.update(updates);
    return true;
  });
  spent.set(actor.uuid, next);
  try { return await next; }
  finally { if (spent.get(actor.uuid) === next) spent.delete(actor.uuid); }
}

export function inform(actor, key, values, whisper) {
  return sendNotice(actor, `<p>${escape(monkText(key, values))}</p>`, whisper);
}

export async function approve(item, test, key, data) {
  if (test) return true;
  const mode = requirementMode(item);
  if (mode === "effects") return true;
  if (mode === "strict") {
    ui.notifications.warn(monkText(key, data));
    return false;
  }
  return foundry.applications.api.DialogV2.confirm({ window: { title: item.name }, modal: true, rejectClose: false,
    content: `<p>${escape(monkText(key, data))}</p>` });
}

export async function optional(item, key, data) {
  return !!await form(item.name, `<p>${escape(monkText(key, data))}</p>`, { modal: true });
}

export async function complete(item, type) {
  const token = activeToken(item.actor);
  if (type === "reaction") return reserveReaction(token, item);
  await noteSpent(item.actor, type, token);
  return true;
}
