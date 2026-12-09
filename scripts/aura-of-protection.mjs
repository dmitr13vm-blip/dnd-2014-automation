import { automationEnabled, ruleValue } from "./rule-config.mjs";

function isLegacyAura(item) {
  return item.system.identifier === "aura-of-protection" && item.system.source?.rules === "2014";
}

export const auraOfProtection = {
  id: "auraOfProtection",
  color: 0xf6c750,
  formulaTerm: "@dlaAuraOfProtection",

  read(actor) {
    const paladin = actor?.classes?.paladin;
    const level = paladin?.system.levels;
    if (!Number.isInteger(level)) return null;
    const rules = paladin.system.source?.rules;
    if (rules && rules !== "2014") return null;
    const aura = actor.itemTypes.feat.find(isLegacyAura);
    if (!aura || !automationEnabled("auras", aura) || level < ruleValue("aura-of-protection", "minimumLevel", aura)) return null;
    if (actor.statuses.has("unconscious") || actor.statuses.has("dead")) return null;

    const charisma = actor.system.abilities?.cha?.mod;
    if (!Number.isFinite(charisma)) return null;
    const nativeRadius = Number(aura.system.range?.value ?? paladin.system.scale?.["aura-radius"]?.value);
    const expanded = level >= ruleValue("aura-of-protection", "greaterLevel", aura);
    const radiusFeet = ruleValue("aura-of-protection", expanded ? "greaterRadius" : "radius", aura,
      Number.isFinite(nativeRadius) && nativeRadius > 0 ? nativeRadius : expanded ? 30 : 10);
    return {
      radiusFeet,
      bonus: Math.max(ruleValue("aura-of-protection", "minimumBonus", aura), charisma)
        + ruleValue("aura-of-protection", "additionalBonus", aura)
    };
  }
};
