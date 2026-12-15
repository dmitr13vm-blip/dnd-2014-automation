import { contentLanguage } from "../content-language.mjs";
import { MODULE, automationEnabled } from "../rule-config.mjs";
import { classes } from "./profiles.mjs";

export { MODULE };
export const tr = (en,ru) => contentLanguage() === "ru" ? ru : en;
export const meta = item => item?.system?.source?.rules==="2014" ? item.flags?.[MODULE]?.legacyClass : undefined;
export const cls = (actor,key) => {
  const item = actor?.classes?.[key];
  return classes[key] && meta(item)?.key === key && automationEnabled("classes",item) ? item : undefined;
};
export const level = (actor,key) => cls(actor,key)?.system.levels ?? 0;
export const pathOf = (actor,key) => meta(actor.itemTypes.subclass?.find(s =>
  meta(s)?.key === key && automationEnabled("classes",s)))?.path;
export function enabled(item) {
  const info = meta(item);
  if (!info || !automationEnabled("classes",item)) return false;
  const actor = item.actor;
  if (!actor || item.type !== "feat") return true;
  if (info.requires && !actor.items?.some?.(i=>i.system.identifier===info.requires ||
    (info.requires==="hex" && i.system.identifier?.includes("curse")))) return false;
  return info.level <= level(actor,info.key) && (!info.path || pathOf(actor,info.key) === info.path);
}
export const features = (actor,key,kind) => (actor?.itemTypes?.feat ?? []).filter(i =>
  meta(i)?.key === key && (!kind || meta(i).kind === kind) && enabled(i));
export const has = (actor,key,id) => actor?.itemTypes?.feat?.find(i =>
  meta(i)?.key === key && meta(i).id === id && enabled(i));
export function copy(item) {
  const data = item.toObject();
  delete data.folder;
  delete data._key;
  data._id = foundry.utils.randomID();
  data._stats = { compendiumSource:item.uuid };
  data.flags ??= {};
  data.flags[MODULE] ??= {};
  return data;
}
export function primary(actor,item) {
  const id = actor.system.details.originalClass;
  return id ? item.id === id : actor.itemTypes.class?.length === 1;
}
