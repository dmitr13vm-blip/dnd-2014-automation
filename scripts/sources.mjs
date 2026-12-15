import { invocations } from "./feats/invocation-data.mjs";
import { books, content } from "./generated/content.mjs";

const MODULE = "dnd-2014-automation";
export const SOURCE_SETTING = "sourcePolicy";
export { books };

// Persist independent permissions so disabling a parent never forgets its children.
export const groups = {
  origin: ["Customizing your origin", "Персонализация происхождения", {
    abilities: ["Reassign ability increases", "Свободное распределение характеристик"],
    skills: ["Swap skill proficiencies", "Замена навыков"],
    languages: ["Swap languages", "Замена языков"],
    proficiencies: ["Swap armor, weapon and tool proficiencies", "Замена владений доспехами, оружием и инструментами"]
  }],
  barbarian: ["Barbarian", "Варвар", {
    "primal-knowledge": ["Primal Knowledge", "Первобытное знание"],
    "instinctive-pounce": ["Instinctive Pounce", "Инстинктивный бросок"]
  }],
  monk: ["Monk", "Монах", {
    "dedicated-weapon": ["Dedicated Weapon", "Выбранное оружие"],
    "ki-fueled-attack": ["Ki-Fueled Attack", "Атака с подпиткой ци"],
    "quickened-healing": ["Quickened Healing", "Ускоренное исцеление"],
    "focused-aim": ["Focused Aim", "Сосредоточенная точность"]
  }],
  paladin: ["Paladin", "Паладин", {
    "additional-spells": ["Additional Paladin Spells", "Дополнительные заклинания паладина"],
    "harness-divine-power": ["Harness Divine Power", "Обуздание божественной силы"],
    "martial-versatility": ["Martial Versatility", "Боевая универсальность"],
    "blind-fighting": ["Blind Fighting", "Слепой бой"],
    "blessed-warrior": ["Blessed Warrior", "Благословённый воин"],
    interception: ["Interception", "Перехват"]
  }],
  ranger: ["Ranger", "Следопыт", {
    "deft-explorer": ["Deft Explorer", "Искусный исследователь"],
    "favored-foe": ["Favored Foe", "Избранный противник"],
    "additional-spells": ["Additional Ranger Spells", "Дополнительные заклинания следопыта"],
    "blind-fighting": ["Blind Fighting", "Слепой бой"],
    "druidic-warrior": ["Druidic Warrior", "Воин-друид"],
    "thrown-weapon-fighting": ["Thrown Weapon Fighting", "Бой метательным оружием"],
    "spellcasting-focus": ["Spellcasting Focus", "Магическая фокусировка"],
    "primal-awareness": ["Primal Awareness", "Первозданная осведомлённость"],
    "martial-versatility": ["Martial Versatility", "Боевая универсальность"],
    "natures-veil": ["Nature’s Veil", "Природная завеса"],
    "primal-companion": ["Primal Companion", "Первобытный спутник"]
  }],
  bard: ["Bard", "Бард", {
    "additional-spells": ["Additional Bard Spells", "Дополнительные заклинания барда"],
    "magical-inspiration": ["Magical Inspiration", "Магическое вдохновение"],
    "bardic-versatility": ["Bardic Versatility", "Бардовская универсальность"]
  }],
  cleric: ["Cleric", "Жрец", {
    "additional-spells": ["Additional Cleric Spells", "Дополнительные заклинания жреца"],
    "harness-divine-power": ["Harness Divine Power", "Обуздание божественной силы"],
    "cantrip-versatility": ["Cantrip Versatility", "Универсальность заговоров"],
    "blessed-strikes": ["Blessed Strikes", "Благословлённые удары"]
  }],
  druid: ["Druid", "Друид", {
    "additional-spells": ["Additional Druid Spells", "Дополнительные заклинания друида"],
    "wild-companion": ["Wild Companion", "Дикий спутник"],
    "cantrip-versatility": ["Cantrip Versatility", "Универсальность заговоров"]
  }],
  fighter: ["Fighter", "Воин", {
    "blind-fighting": ["Blind Fighting", "Слепой бой"],
    interception: ["Interception", "Перехват"],
    "superior-technique": ["Superior Technique", "Превосходная техника"],
    "thrown-weapon-fighting": ["Thrown Weapon Fighting", "Бой метательным оружием"],
    "unarmed-fighting": ["Unarmed Fighting", "Безоружный бой"],
    "martial-versatility": ["Martial Versatility", "Боевая универсальность"],
    ambush: ["Ambush", "Засада"], "bait-and-switch": ["Bait and Switch", "Подмена"],
    brace: ["Brace", "Встречный удар"], "commanding-presence": ["Commanding Presence", "Командирская осанка"],
    "grappling-strike": ["Grappling Strike", "Захватывающий удар"],
    "quick-toss": ["Quick Toss", "Быстрый бросок"], "tactical-assessment": ["Tactical Assessment", "Тактическая оценка"]
  }],
  rogue: ["Rogue", "Плут", { "steady-aim": ["Steady Aim", "Точное прицеливание"] }],
  sorcerer: ["Sorcerer", "Чародей", {
    "additional-spells": ["Additional Sorcerer Spells", "Дополнительные заклинания чародея"],
    "seeking-spell": ["Seeking Spell", "Ищущее заклинание"],
    "transmuted-spell": ["Transmuted Spell", "Преобразованное заклинание"],
    "sorcerous-versatility": ["Sorcerous Versatility", "Чародейская универсальность"],
    "magical-guidance": ["Magical Guidance", "Магическое наставление"]
  }],
  warlock: ["Warlock", "Колдун", {
    "additional-spells": ["Additional Warlock Spells", "Дополнительные заклинания колдуна"],
    "pact-of-the-talisman": ["Pact of the Talisman", "Договор талисмана"],
    "eldritch-versatility": ["Eldritch Versatility", "Таинственная универсальность"],
    "bond-of-the-talisman": ["Bond of the Talisman", "Связь талисмана"],
    "eldritch-mind": ["Eldritch Mind", "Таинственный разум"],
    "far-scribe": ["Far Scribe", "Дальний писец"],
    "gift-of-the-protectors": ["Gift of the Protectors", "Дар защитников"],
    "investment-of-the-chain-master": ["Investment of the Chain Master", "Дар мастера цепи"],
    "protection-of-the-talisman": ["Protection of the Talisman", "Защита талисмана"],
    "rebuke-of-the-talisman": ["Rebuke of the Talisman", "Укор талисмана"],
    "undying-servitude": ["Undying Servitude", "Бессмертное служение"]
  }],
  wizard: ["Wizard", "Волшебник", {
    "additional-spells": ["Additional Wizard Spells", "Дополнительные заклинания волшебника"],
    "cantrip-formulas": ["Cantrip Formulas", "Формулы заговоров"]
  }]
};

const normal = value => String(value ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const codes = new Map(Object.entries(books).flatMap(([code, title]) =>
  [[code, code], [normal(title), code], [normal(title.replace(/ \(2014\)$/, "")), code]]));
for (const [alias, code] of Object.entries({ TCOE: "TCE", XGTE: "XGE", VGTM: "VGM", MTOF: "MTF", MOTM: "MPMM" })) codes.set(alias, code);
export const bookCode = value => codes.get(normal(value));
export function registerBooks(entries) {
  for (const [id, name] of Object.entries(entries ?? {})) {
    if (typeof name !== "string" || !/^[a-z0-9_-]+$/i.test(id)) continue;
    const code = bookCode(id) ?? bookCode(name) ?? normal(id);
    if (!code) continue;
    books[code] ??= name;
    codes.set(normal(id), code);
    codes.set(normal(name), code);
  }
}
export const feats = new Map(Object.values(content["feats-2014"]).filter(entry => entry.key.startsWith("feat:"))
  .map(entry => [entry.key.slice(5), entry]));
const catalogue = new Map();
for (const [pack, entries] of Object.entries(content)) for (const [id, entry] of Object.entries(entries)) {
  const [type, identifier] = entry.key.split(":");
  catalogue.set(`Compendium.${MODULE}.${pack}.${type === "npc" ? "Actor" : "Item"}.${id}`,
    { type, system: { identifier, source: entry.source }, pack });
}

function setting(key) {
  const settings = globalThis.game?.settings;
  if (!settings?.get || (settings.settings && !settings.settings.has(`${MODULE}.${key}`))) return;
  return settings.get(MODULE, key);
}
export const policy = () => setting(SOURCE_SETTING) ?? {};
export const bookAllowed = (code, rules=policy()) => rules.books?.[bookCode(code)] !== false;
export function groupEnabled(group, rules=policy()) {
  return rules.groups?.[group] ?? (!["monk", "barbarian", "paladin"].includes(group) || setting(group + "Options") !== false);
}
export function optionAllowed(group, key, rules=policy()) {
  return bookAllowed("TCE", rules) && groupEnabled(group, rules)
    && rules.options?.[group]?.[key] !== false;
}

const styles = { blind: "blind-fighting", thrown: "thrown-weapon-fighting", unarmed: "unarmed-fighting",
  interception: "interception", "superior-technique": "superior-technique" };
const maneuvers = { ambush: "ambush", bait: "bait-and-switch", brace: "brace", presence: "commanding-presence",
  grapple: "grappling-strike", assessment: "tactical-assessment", toss: "quick-toss" };
export function fighterOption(id, rules=policy()) {
  const name = styles[id] ?? maneuvers[id];
  return name ? optionAllowed("fighter", name, rules) : bookAllowed("PHB", rules);
}
export function metamagicAllowed(id, rules=policy()) {
  return ["seeking", "transmuted"].includes(id)
    ? optionAllowed("sorcerer", id + "-spell", rules) : bookAllowed("PHB", rules);
}
export function invocationAllowed(id, rules=policy()) {
  const book = invocations[id]?.[2];
  return book === "TCE" ? optionAllowed("warlock", id, rules) : bookAllowed(book, rules);
}

const rangerAliases = { canny: "deft-explorer", roving: "deft-explorer", tireless: "deft-explorer",
  "favoured-foe": "favored-foe", "additional-ranger-spells": "additional-spells",
  "beast-of-the-land": "primal-companion", "beast-of-the-sea": "primal-companion", "beast-of-the-sky": "primal-companion" };
function optionalFeature(item, record) {
  const system = item.system;
  const flags = item.flags?.[MODULE];
  if (item.type === "spell" && flags?.blessedWarriorPrepared) return ["paladin", "blessed-warrior"];
  if (item.type === "spell" && flags?.paladinCatalogue && flags.paladinTceSpell && !flags.paladinOathSpell && !flags.paladinMarkSpell) {
    return ["paladin", "additional-spells"];
  }
  if (item.type !== "feat") return;
  const id = system?.identifier || record?.system.identifier;
  if (!id) return;
  const owner = flags?.legacyClass?.key || (flags?.paladinStyle || flags?.optionalPaladinFeature ? "paladin"
    : flags?.monkFeature ? "monk" : flags?.barbarianFeature ? "barbarian"
    : record?.pack?.split("-")[0] || system?.classIdentifier || system?.sourceItem?.replace(/^class:/, "")
      || system?.type?.subtype);
  const prefix = id.split("-")[0];
  const tagged = Object.hasOwn(groups, prefix) && prefix !== "origin";
  const list = id.match(/^additional-([a-z]+)-spells$/);
  const group = list?.[1] ?? (tagged ? prefix : owner);
  const key = (tagged ? id.slice(prefix.length + 1) : id).replace(/^(fighting-style|maneuver|metamagic|eldritch-invocation)-/, "");
  const option = list ? "additional-spells" : rangerAliases[key] ?? key;
  if (groups[group]?.[2]?.[option]) return [group, option];
  if (group && !["class", "feat"].includes(group)) return;
  const candidates = Object.keys(groups).filter(g => g !== "origin" && Object.hasOwn(groups[g][2], option));
  if (candidates.length === 1) return [candidates[0], option];
}

export function sourceAllowed(item, rules=policy()) {
  if (!item || item.system?.source?.rules === "2024") return true;
  const record = catalogue.get(item._stats?.compendiumSource ?? item.flags?.dnd5e?.sourceId ?? item.flags?.core?.sourceId ?? item.uuid);
  const source = item.system?.source;
  if (!record && source?.rules !== "2014" && !item.flags?.[MODULE]?.contentLocale) return true;
  const code = bookCode(source?.book) ?? record?.system.source.book;
  if (code && !bookAllowed(code, rules)) return false;
  const id = item.system?.identifier || record?.system.identifier;
  if (item.type === "feat" && feats.has(id) && (item.flags?.[MODULE]?.featRules ||
    ["feats-2014", "origins-2014"].includes(record?.pack))) {
    if (rules.groups?.feats === false || rules.options?.feats?.[id] === false) return false;
  }
  const info = item.flags?.[MODULE]?.legacyClass;
  if (info && !info.kind && item.type === "feat" && item.actor?.itemTypes?.feat?.some(other => {
    const alt = other.flags?.[MODULE]?.legacyClass;
    return alt?.kind === "option" && alt.key === info.key && alt.replaces?.includes(info.id)
      && item.actor.classes?.[info.key]?.system.levels >= alt.level && optionAllowed(info.key, alt.id, rules)
      && (!alt.path || info.path === alt.path);
  })) return false;
  const selection = item.flags?.[MODULE]?.featSelection;
  if (selection?.invocation && !invocationAllowed(selection.invocation, rules)) return false;
  if (selection?.style && !fighterOption(selection.style, rules)) return false;
  if (item.type === "spell") {
    const flags = item.flags?.[MODULE];
    const grant = flags?.classSpell;
    if (grant) {
      if (grant.extra && !optionAllowed(grant.key, "additional-spells", rules)) return false;
      if (item.actor) {
        const owner = item.actor.classes?.[grant.key];
        if (!owner || owner.system.levels < grant.min || !sourceAllowed(owner, rules)) return false;
        if (grant.path && !item.actor.itemTypes.subclass?.some(s => s.flags?.[MODULE]?.legacyClass?.path === grant.path
          && sourceAllowed(s, rules))) return false;
        if (grant.feature && !item.actor.itemTypes.feat?.some(f => f.flags?.[MODULE]?.legacyClass?.key === grant.key
          && f.system.identifier === grant.feature && sourceAllowed(f, rules))) return false;
      }
    }
    const parentId = flags?.featSpell?.feat ?? flags?.backgroundSpell?.feat ?? flags?.speciesInnate?.source;
    const owner = parentId && item.actor?.items?.get?.(parentId);
    if (owner && ["feat", "race"].includes(owner.type) && !sourceAllowed(owner, rules)) return false;
  }
  const option = optionalFeature(item, record);
  return !option || optionAllowed(...option, rules);
}

export function uuidAllowed(uuid, rules=policy()) {
  const item = catalogue.get(uuid);
  if (item) return sourceAllowed({ ...item, uuid }, rules);
  const match = /^Compendium\.(.+)\.(?:Actor|Item)\.([^.]+)$/.exec(uuid);
  const entry = match && globalThis.game?.packs?.get?.(match[1])?.index?.get?.(match[2]);
  return !entry || sourceAllowed(entry, rules);
}
