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
    if (!Number.isInteger(level) || level < 6) return null;
    const rules = paladin.system.source?.rules;
    if (rules && rules !== "2014") return null;
    if (!actor.itemTypes.feat.some(isLegacyAura)) return null;
    if (actor.statuses.has("unconscious") || actor.statuses.has("dead")) return null;

    const charisma = actor.system.abilities?.cha?.mod;
    if (!Number.isFinite(charisma)) return null;
    return {
      radiusFeet: level >= 18 ? 30 : 10,
      bonus: Math.max(1, charisma)
    };
  }
};
