import { fighterOption, metamagicAllowed } from "../sources.mjs";
import { automationEnabled, MODULE } from "../rule-config.mjs";
import { contentLanguage } from "../content-language.mjs";

export const PACK = `${MODULE}.feats-2014`;
export const identifier = item => item?.system?.identifier;
export const rules = item => item?.getFlag(MODULE, "featRules");
export function selected(item) {
  const value = item?.getFlag(MODULE, "featSelection");
  if (!value?.maneuvers && !value?.metamagic) return value;
  return { ...value, maneuvers: value.maneuvers?.filter(key => fighterOption(key)),
    metamagic: value.metamagic?.filter(key => metamagicAllowed(key)) };
}
export const feat = (actor, key) => actor?.itemTypes?.feat?.find(item =>
  identifier(item) === key && rules(item) && automationEnabled("feats", item));
export const text = (en, ru) => contentLanguage() === "ru" ? ru : en;
export const abilities = Object.freeze(["str", "dex", "con", "int", "wis", "cha"]);
export const elements = Object.freeze(["acid", "cold", "fire", "lightning", "thunder"]);
export const elementsWithPoison = [...elements, "poison"];
export const metamagic = {
  careful: ["Careful Spell", "Аккуратное заклинание", 1],
  distant: ["Distant Spell", "Далёкое заклинание", 1],
  empowered: ["Empowered Spell", "Усиленное заклинание", 1],
  extended: ["Extended Spell", "Продлённое заклинание", 1],
  heightened: ["Heightened Spell", "Повышенное заклинание", 3],
  quickened: ["Quickened Spell", "Ускоренное заклинание", 2],
  seeking: ["Seeking Spell", "Ищущее заклинание", 2],
  subtle: ["Subtle Spell", "Неуловимое заклинание", 1],
  transmuted: ["Transmuted Spell", "Преобразованное заклинание", 1],
  twinned: ["Twinned Spell", "Удвоенное заклинание", 1]
};
export const giants = {
  cloud: ["Cloud Strike", "Облачный удар", "1d4", "thunder", "wis"],
  fire: ["Fire Strike", "Огненный удар", "1d10", "fire"],
  frost: ["Frost Strike", "Ледяной удар", "1d6", "cold", "con"],
  hill: ["Hill Strike", "Холмовой удар", "1d6", null, "str"],
  stone: ["Stone Strike", "Каменный удар", "1d6", "force", "str"],
  storm: ["Storm Strike", "Штормовой удар", "1d6", "lightning", "con"]
};
const backgrounds = actor => actor?.itemTypes?.background?.map(identifier) ?? [];
const items = actor => [...(actor?.items ?? [])];
const worldCampaigns = () => (game.settings.get(MODULE, "featCampaigns") ?? "")
  .split(/[,\s]+/).map(code => code.toUpperCase());
export function hasSpellcasting(actor) {
  return actor.itemTypes?.class?.some(item => item.system.spellcasting?.progression
    && !["none", "pact"].includes(item.system.spellcasting.progression))
    && (Number(actor.system.spells?.spell1?.max ?? 0) > 0 || actor.itemTypes.spell?.length > 0)
    || items(actor).some(item => item.type === "feat" && identifier(item) === "spellcasting");
}
const hasPactMagic = actor => (actor.classes?.warlock?.system?.levels ?? 0) > 0
  || items(actor).some(item => identifier(item) === "pact-magic");
const hasSpell = actor => hasSpellcasting(actor) || hasPactMagic(actor) || actor.itemTypes?.spell?.length;
export function isRace(actor, accepted) {
  const race = actor.itemTypes?.race?.[0];
  const edition = race?.getFlag?.(MODULE, "speciesEdition");
  const group = edition?.family;
  const options = { "high": "high-elf", wood: "wood-elf", drow: "drow", hill: "hill-dwarf", mountain: "mountain-dwarf" };
  const declared = group === "elf" || group === "dwarf" ? options[edition.option] : null;
  const families = { "astral-elf": "elf", "sea-elf": "elf", eladrin: "elf", "shadar-kai": "elf",
    duergar: "dwarf", "deep-gnome": "gnome" };
  const ids = [identifier(race), group, families[group], declared, ...items(actor)
    .filter(item => item.type === "feat" && item.system.type?.value === "race").map(identifier)].filter(Boolean);
  if (ids.some(id => accepted.includes(id))) return true;
  const parent = { drow: "elf", "high-elf": "elf", "wood-elf": "elf",
    "deep-gnome": "gnome", "hill-dwarf": "dwarf", "mountain-dwarf": "dwarf",
    "lightfoot-halfling": "halfling", "stout-halfling": "halfling" };
  return ids.some(id => accepted.includes(parent[id]));
}
const martial = actor => {
  const proficient = actor.system.traits?.weaponProf?.value;
  return proficient?.has("mar") || actor.itemTypes?.weapon?.some(item =>
    ["martialM", "martialR"].includes(item.system.type?.value) && item.system.proficiency?.hasProficiency)
    || [...(proficient ?? [])].some(id => id in (CONFIG.DND5E.weaponIds ?? {})
      && !["club", "dagger", "dart", "greatclub", "handaxe", "javelin", "lightcrossbow", "lighthammer",
        "mace", "quarterstaff", "shortbow", "sickle", "sling", "spear"].includes(id));
};

function check(actor, rule) {
  const [kind, value, option] = rule.split("/");
  const backgroundsOfActor = backgrounds(actor);
  switch (kind) {
    case "level": return Number(actor.system.details.level) >= Number(value);
    case "score": return value.split(",").some(key => actor.system.abilities[key]?.value >= Number(option));
    case "race": return isRace(actor, value.split(","));
    case "campaign": return worldCampaigns().includes(value);
    case "armor": return actor.system.traits?.armorProf?.value?.has(value);
    case "feat": return items(actor).some(item => identifier(item) === value && (!option
      || Object.values({ ...selected(item), ...item.getFlag(MODULE, "backgroundMagic") }).includes(option)));
    case "classes": return value.split(",").some(key => actor.classes?.[key]) || backgroundsOfActor.includes(option);
    case "spellcasting": return hasSpellcasting(actor);
    case "spellcasting,pact": return hasSpellcasting(actor) || hasPactMagic(actor);
    case "spellcasting,rune": return hasSpellcasting(actor) || backgroundsOfActor.includes("rune-carver");
    case "spell": return hasSpell(actor);
    case "martial": return martial(actor);
    case "martial,giant": return martial(actor) || backgroundsOfActor.includes("giant-foundling");
    case "solamnia": return backgroundsOfActor.includes("knight-of-solamnia");
    case "strixhaven": return items(actor).some(item => /^(strixhaven-(?!mascot)|strixhaven-initiate)/.test(identifier(item) ?? ""));
    case "dragonmark": return !items(actor).some(item => /dragonmark|^mark-of-/.test(identifier(item) ?? "")
      || item.type === "race" && (item.getFlag(MODULE, "speciesEdition")?.option?.startsWith("mark-of-")
        || ["storm", "detection"].includes(item.getFlag(MODULE, "halfElfHeritage")?.heritage)));
    case "dwarfOrSmall": return isRace(actor, ["dwarf"]) || actor.system.traits?.size === "sm";
    default: return true;
  }
}

export function issues(actor, item, { existing=false }={}) {
  const key = identifier(item);
  const duplicates = actor.itemTypes?.feat?.filter(other => other.id !== (existing ? item.id : null)
    && identifier(other) === key) ?? [];
  if (key !== "elemental-adept" && duplicates.length) return "duplicate";
  if (key === "elemental-adept" && elements.every(type => duplicates.some(other => selected(other)?.element === type))) {
    return "duplicate";
  }
  return rules(item)?.prerequisites?.every(rule => check(actor, rule)) ? null : "requirements";
}

export function localizedRows(entries) {
  return Object.entries(entries).map(([key, [en, ru]]) => [key, text(en, ru)]);
}
