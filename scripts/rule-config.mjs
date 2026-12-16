import { revisedDocument, sourceAllowed } from "./sources.mjs";
import { hasReplacement } from "./workflows/store.mjs";
import { AUTOMATION_RULES } from "./automation-rules.mjs";

export const MODULE = "dnd-2014-automation";
export const RULE_SETTING = "automationRules";
export const CHECK_SETTING = "requirementMode";
export const RULE_FLAG = "automationRules";
export const CHECK_MODES = ["strict", "warn", "effects"];
export const AUTOMATION_SECTIONS = ["paladin", "barbarian", "monk", "classes", "feats", "spells", "weapons", "vampire", "origins", "auras"];

function flag(document) {
  return document?.getFlag?.(MODULE, RULE_FLAG) ?? document?.flags?.[MODULE]?.[RULE_FLAG];
}

export function worldRules() {
  const settings = globalThis.game?.settings;
  // Settings may not be registered while Foundry constructs documents during startup.
  if (!settings?.get || (settings.settings && !settings.settings.has(`${MODULE}.${RULE_SETTING}`))) return {};
  return settings.get(MODULE, RULE_SETTING) ?? {};
}

export function normalizeRuleValue(definition, value) {
  if (value === undefined || value === null || value === "") return undefined;
  if (definition.type === "boolean") {
    if (value === true || value === "true") return true;
    if (value === false || value === "false") return false;
    return undefined;
  }
  if (definition.type === "number" || definition.type === "integer") {
    const number = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
    return Number.isFinite(number) && (definition.type !== "integer" || Number.isInteger(number))
      && number >= definition.min && number <= definition.max ? number : undefined;
  }
  if (typeof value !== "string" || !value.trim() || value.length > 200) return undefined;
  if (definition.type === "ability" && !["str", "dex", "con", "int", "wis", "cha"].includes(value)) return undefined;
  if (definition.type === "damage" && globalThis.CONFIG?.DND5E?.damageTypes
    && !Object.hasOwn(CONFIG.DND5E.damageTypes, value)) return undefined;
  if (["formula", "formulaNumber"].includes(definition.type) && globalThis.Roll?.validate) {
    if (!Roll.validate(value)) return undefined;
    if (definition.type === "formulaNumber" && !new Roll(value.replace(/@[\w.-]+/g, "0")).isDeterministic) return undefined;
  }
  return value.trim();
}

export function resolvedRule(group, field, document, nativeValue, { inherit=false }={}) {
  const definition = AUTOMATION_RULES[group]?.[field];
  if (!definition) return { value: nativeValue, source: "Native" };
  const item = document?.item ?? document;
  const key = `${group}.${field}`;
  const isActor = item?.documentName === "Actor";
  const levels = [[isActor ? "Actor" : "Item", inherit ? undefined : flag(item)],
    ["Actor", flag(item?.actor)], ["World", worldRules()]];
  for (const [source, settings] of levels) {
    const value = normalizeRuleValue(definition, settings?.values?.[key]);
    if (value !== undefined) return { value, source };
  }
  const value = normalizeRuleValue(definition, nativeValue);
  return value === undefined ? { value: definition.default, source: "Default" } : { value, source: "Native" };
}

export function ruleValue(group, field, document, nativeValue) {
  return resolvedRule(group, field, document, nativeValue).value;
}

export function automationEnabled(section, document) {
  if (section && worldRules().sections?.[section] === false) return false;
  const item = document?.item ?? document;
  return !revisedDocument(item) && !revisedDocument(item?.actor) && sourceAllowed(item) && sourceAllowed(item?.actor)
    && !hasReplacement(item) && flag(item)?.enabled !== false && flag(item?.actor)?.enabled !== false;
}

export function requirementMode(document) {
  const item = document?.item ?? document;
  const settings = globalThis.game?.settings;
  const world = (!settings?.settings || settings.settings.has(`${MODULE}.${CHECK_SETTING}`))
    ? settings?.get?.(MODULE, CHECK_SETTING) : undefined;
  return [flag(item)?.mode, flag(item?.actor)?.mode, world].find(mode => CHECK_MODES.includes(mode)) ?? "strict";
}

export function passesRule(condition, document) {
  return Boolean(condition) || requirementMode(document) === "effects";
}

export function ownRules(document) {
  return flag(document) ?? {};
}
