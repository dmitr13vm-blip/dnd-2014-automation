const number = (value, max=1000) => ({ type: "integer", min: 0, max, default: value });
const formula = value => ({ type: "formula", default: value });
const formulaNumber = { type: "formulaNumber", default: null };
const ability = value => ({ type: "ability", default: value });
const damage = value => ({ type: "damage", default: value });
const ki = value => ({ kiCost: number(value, 30) });
const range = value => ({ range: number(value) });
const save = (value, half) => ({ saveAbility: ability(value), dcAbility: ability("wis"), saveDC: formulaNumber,
  ...(half === undefined ? {} : { halfOnSave: { type: "boolean", default: half } }) });
const strike = (value, type) => ({ damage: formula(value), damageType: damage(type) });

export const MONK_RULES = {
  "deflect-missiles": { ...ki(1), reduction: formula("1d10 + @abilities.dex.mod + @monkLevel"), ...range(60) },
  "slow-fall": { reduction: formula("5 * @monkLevel") },
  "unarmored-movement": { bonus: formulaNumber },
  "flurry-of-blows": { ...ki(1), attacks: number(2, 20) },
  "patient-defense": ki(1),
  "step-of-the-wind": ki(1),
  "focused-aim": { maxKi: number(3, 30), bonus: number(2, 30) },
  "quickened-healing": { ...ki(2), healing: formula("1d@martialArtsDie + @prof") },
  "stunning-strike": { ...ki(1), ...save("con") },
  "open-hand-technique": { proneAbility: ability("dex"), pushAbility: ability("str"), dcAbility: ability("wis"),
    saveDC: formulaNumber, distance: number(15) },
  "wholeness-of-body": { healing: formula("3 * @monkLevel") },
  "quivering-palm": { ...ki(3), ...save("con"), ...strike("10d10", "necrotic") },
  "shadow-arts": ki(2),
  "shadow-step": range(60),
  "diamond-soul": ki(1),
  "empty-body": { ...ki(4), projectionCost: number(8, 30) },
  "perfect-self": { kiRestored: number(4, 30) },
  "fist-of-unbroken-air": { ...ki(2), maxKi: number(12, 30), ...range(30), distance: number(20),
    ...save("str", true), ...strike("(@damageDice)d10", "bludgeoning") },
  "water-whip": { ...ki(2), maxKi: number(12, 30), ...range(30), distance: number(25),
    ...save("dex", true), ...strike("(@damageDice)d10", "bludgeoning") },
  "fangs-of-the-fire-snake": { ...ki(1), extraCost: number(1, 30), ...strike("1d10", "fire"), ...range(10) },
  "shape-the-flowing-river": ki(1),
  "hour-of-reaping": { ...range(30), ...save("wis") },
  "mastery-of-death": ki(1),
  "touch-of-long-death": { ...ki(1), maxKi: number(10, 30), ...range(5), ...save("con", true),
    ...strike("(@damageDice)d10", "necrotic") },
  "radiant-sun-bolt": { ...ki(1), attacks: number(2, 20) },
  "searing-arc-strike": ki(2),
  "searing-sunburst": { maxKi: number(3, 30), ...range(150), radius: number(20), ...save("con", false),
    ...strike("(@damageDice)d6", "radiant") },
  "sun-shield": { bright: number(30), dim: number(60), ...strike("5 + @abilities.wis.mod", "radiant") },
  "path-of-the-kensei": { damage: formula("1d4"), ac: number(2, 30) },
  "one-with-the-blade": { ...ki(1), damage: formula("1d@martialArtsDie") },
  "sharpen-the-blade": { maxKi: number(3, 30) },
  "opportunist": range(5),
  "tipsy-sway": { ...ki(1), ...range(5) },
  "drunkards-luck": ki(2),
  "hand-of-healing": { ...ki(1), ...range(5), healing: formula("1d@martialArtsDie + @abilities.wis.mod") },
  "hand-of-harm": { ...ki(1), ...strike("1d@martialArtsDie + @abilities.wis.mod", "necrotic") },
  "hand-of-ultimate-mercy": { ...ki(5), healing: formula("4d10 + @abilities.wis.mod"), ...range(5) },
  "arms-of-astral-self": { ...ki(1), combinedCost: number(2, 30), radius: number(10), ...save("dex", false),
    ...strike("2d@martialArtsDie", "force") },
  "visage-of-astral-self": ki(1),
  "awakened-astral-self": { ...ki(5), ac: number(2, 30) },
  "body-of-astral-self": { reduction: formula("1d10 + @abilities.wis.mod"), ...strike("1d@martialArtsDie", "force") },
  "breath-of-the-dragon": { ...ki(2), extraCost: number(1, 30), cone: number(20), line: number(30),
    enhancedCone: number(60), enhancedLine: number(90), ...save("dex", true),
    damage: formula("(@damageDice)d@martialArtsDie") },
  "aspect-of-the-wyrm": { ...ki(3), radius: number(10), ...save("wis") },
  "ascendant-aspect": { radius: number(10), ...save("dex", false), damage: formula("3d10") },
  "tranquility": { dcAbility: ability("wis"), saveDC: formulaNumber }
};

export const DISCIPLINE_PROFILE = { kiCost: number(null, 30), maxKi: number(null, 30) };
