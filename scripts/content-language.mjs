import { materials } from "./classes/materials.mjs";
import { classes, title } from "./classes/profiles.mjs";
import { content, messages } from "./generated/content.mjs";
import { MODULE } from "./paladin/rules.mjs";

const SETTING = "contentLanguage";
const packNames = {
  ...Object.fromEntries(Object.entries(classes).map(([id,[ru]]) => [id+"-2014", {en:title(id)+" (2014)", ru:ru+" (2014)"}])),
  "paladin-2014": { en: "Paladin (2014)", ru: "Паладин (2014)" },
  "barbarian-2014": { en: "Barbarian (2014)", ru: "Варвар (2014)" },
  "monk-2014": { en: "Monk (2014)", ru: "Монах (2014)" },
  "paladin-spells-2014": { en: "Paladin Spells (2014)", ru: "Заклинания паладина (2014)" },
  "class-spells-2014": { en: "Supplemental Class Spells (2014)", ru: "Дополнительные заклинания классов (2014)" },
  "companions-2014": { en: "Class Companions (2014)", ru: "Классовые спутники (2014)" },
  "paladin-steeds-2014": { en: "Paladin Summons (2014)", ru: "Призываемые существа паладина (2014)" },
  "feats-2014": { en: "Feats (2014)", ru: "Черты (2014)" },
  "equipment-2014": { en: "Weapons & Equipment (2014)", ru: "Оружие и снаряжение (2014)" },
  "races-2014": { en: "Species (2014)", ru: "Расы (2014)" },
  "origins-2014": { en: "Species & Backgrounds (2014)", ru: "Расы и предыстории (2014)" },
  "enemies-2014": { en: "Enemies (2014)", ru: "Противники (2014)" }
};
const defaultActivities = {
  attack: ["Attack", "Атака"], cast: ["Cast", "Сотворить"], check: ["Check", "Проверка"],
  damage: ["Damage", "Урон"], enchant: ["Enchant", "Зачаровать"], heal: ["Healing", "Лечение"],
  save: ["Saving Throw", "Спасбросок"], summon: ["Summon", "Призвать"],
  transform: ["Transform", "Превращение"], utility: ["Use", "Использовать"]
};

const entries = Object.values(content).flatMap(Object.values);
const byIdentifier = new Map(entries.slice().reverse().map(entry => [entry.key, entry]));
const originByIdentifier = new Map(Object.values(content["origins-2014"]).map(entry => [entry.key, entry]));
const featureNames = new Map(Object.values(content["paladin-2014"]).map(entry => [entry.names.en, entry.names.ru]));
featureNames.set("Aura Radius", "Радиус аур");
const effectNames = {
  Blinded: "Ослеплённый", Prone: "Сбитый с ног", "Magic Weapon, +1": "Магическое оружие, +1",
  "Magic Weapon, +2": "Магическое оружие, +2", "Magic Weapon, +3": "Магическое оружие, +3",
  "Knowledge: Secondhand": "Знакомство понаслышке", "Knowledge: Firsthand": "Личное знакомство",
  "Knowledge: Familiar": "Хорошее знакомство", "Connection: Likeness or Picture": "Связь через изображение",
  "Connection: Possession or Garment": "Связь через вещь или одежду", "Connection: Body Part": "Связь через часть тела",
  "Defense +1 AC": "Оборона, +1 к КД"
};
const vampire = content["enemies-2014"].DlaVampSpawn0001;

export function contentLanguage() {
  const settings = globalThis.game?.settings;
  if (settings?.settings?.has(`${MODULE}.${SETTING}`)) return settings.get(MODULE, SETTING);
  return globalThis.game?.i18n?.lang === "ru" ? "ru" : "en";
}

export function moduleText(key, data) {
  const message = key.split(".").reduce((object, part) => object?.[part], messages[contentLanguage()]);
  if (typeof message !== "string") {
    const id = `DLA.${key}`;
    return data ? game.i18n.format(id, data) : game.i18n.localize(id);
  }
  return data ? message.replace(/\{([^{}]+)\}/g, (match, name) => data[name] ?? match) : message;
}

export function descriptionFingerprint(text) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return (hash >>> 0).toString(16).padStart(8, "0");
}

function entryFromPack(pack, id) {
  if (pack?.startsWith(`${MODULE}.`)) return content[pack.slice(MODULE.length + 1)]?.[id];
}

function entryFromUuid(uuid) {
  if (typeof uuid !== "string") return;
  const [scope, module, pack, ...path] = uuid.split(".");
  if (scope !== "Compendium" || module !== MODULE) return;
  const [id] = path.length === 1 ? path : path.slice(1);
  const entry = content[pack]?.[id];
  return path.length === 4 ? entry?.items?.[path[3]] : entry;
}

function entryFor(doc) {
  const flags = doc._source?.flags?.[MODULE] ?? doc.flags?.[MODULE];
  const direct = entryFromPack(doc.pack, doc.id)
    ?? entryFromUuid(doc._stats?.compendiumSource)
    ?? entryFromUuid(doc._stats?.duplicateSource)
    ?? entryFromUuid(doc.flags?.core?.sourceId);
  if (direct) {
    const choice = flags?.speciesLocale;
    return choice ? { ...direct, descriptions: { en: choice.en, ru: choice.ru } } : direct;
  }
  if (doc.parent?.documentName === "Actor") {
    const embedded = entryFor(doc.parent)?.items?.[doc.id];
    if (embedded) return embedded;
  }
  if (flags?.testEnemy === "vampire-spawn") return vampire;
  if (doc.documentName === "Actor" && flags?.contentLocale) {
    const matches = Object.values(content[flags.companion?"companions-2014":"paladin-steeds-2014"]).filter(entry =>
      entry.names.ru === flags.contentLocale.name && [entry.names.en, entry.names.ru].includes(doc._source?.name));
    return matches.length === 1 ? matches[0] : undefined;
  }
  const identifier = `${doc.type}:${doc.system?.identifier}`;
  if (flags?.originSpell) return originByIdentifier.get(identifier);
  if (flags && ["contentLocale", "paladinFeature", "paladinOath", "paladinSpell", "paladinStyle",
    "paladinChannel", "paladinLate", "legacyWeapon", "gearKey", "barbarianFeature", "monkFeature", "monkSpell"].some(key => key in flags)) {
    return byIdentifier.get(identifier);
  }
}

export function updatedAppearance(doc) {
  return doc ? entryFor(doc)?.appearance : undefined;
}

function nameFor(name, entry, language) {
  return [entry.names.en, entry.names.ru, entry.previous.name, ...(entry.previous.names ?? [])].includes(name) ? entry.names[language] : name;
}

export function localizeDocument(doc, language=contentLanguage()) {
  const legacy = doc.type === "race" && doc.system?.identifier?.startsWith("half-elf-")
    && doc._source?.flags?.[MODULE]?.contentLocale?.name;
  if (legacy && (doc._source.name.startsWith("Half-Elf (") || doc._source.name.startsWith("Полуэльф ("))) {
    doc.name = language === "ru" ? "Полуэльф" : "Half-Elf";
    return;
  }
  const entry = entryFor(doc);
  if (!entry || !doc._source) return;
  doc.name = nameFor(doc._source.name, entry, language);

  const system = doc.system;
  const component = materials[system.identifier];
  if (doc.flags?.[MODULE]?.supplement && component?.includes(system.materials?.value)) {
    system.materials.value = component[language==="ru"?1:0];
  }
  const description = system.description ?? system.details?.biography;
  const sourceDescription = doc._source.system?.description ?? doc._source.system?.details?.biography;
  if (description && typeof sourceDescription?.value === "string") {
    const original = sourceDescription.value;
    if (Object.values(entry.descriptions).includes(original)
      || [entry.previous.description, ...(entry.previous.descriptions ?? [])].includes(descriptionFingerprint(original))) {
      description.value = entry.descriptions[language];
    }
  }

  const source = system.source;
  if (source && entry.source.book && (!source.book || source.book === entry.previous.book)) {
    const updatedLabel = source.book ? source.label?.replace(source.book, entry.source.book) : "";
    source.label = source.custom || (updatedLabel || entry.source.book);
    source.book = source.value = entry.source.book;
    source.slug = entry.source.book.toLowerCase();
  }
  if (entry.languages && language === "ru" && system.traits.languages.custom === "the languages it knew in life") {
    system.traits.languages.custom = entry.languages;
  }

  for (const activity of system.activities ?? []) {
    const known = entry.activities[activity.id];
    if (!known || (activity._source?.name && ![known.en, known.ru, known.previous].includes(activity._source.name))) {
      continue;
    }
    activity.name = known[language] || defaultActivities[known.type]?.[language === "ru" ? 1 : 0] || activity.name;
  }
  for (const id of entry.retiredActivities ?? []) system.activities?.delete(id);

  if (language === "ru") {
    for (const advancement of system.advancement ?? []) {
      const name = featureNames.get(advancement._source?.name);
      if (name) advancement.name = name;
    }
    for (const effect of doc.effects ?? []) {
      const barbarianName = effect.getFlag?.(MODULE, "barbarianEffectName");
      if (barbarianName && effect._source?.name === doc._source.name) effect.name = barbarianName;
      const original = effect._source?.name;
      const name = effectNames[original] ?? featureNames.get(original)
        ?? (original === entry.names.en ? entry.names.ru : null);
      if (name) effect.name = name;
    }
  }

  if (entry.items && doc.prototypeToken?._source?.name) {
    doc.prototypeToken.name = nameFor(doc.prototypeToken._source.name, entry, language);
  }
}

function wrap(implementation, method, after) {
  const original = implementation.prototype[method];
  implementation.prototype[method] = function (...args) {
    return after(this, original.apply(this, args));
  };
}

export function registerContentLanguage() {
  game.settings.register(MODULE, SETTING, {
    name: "DLA.Settings.ContentLanguage.Name",
    hint: "DLA.Settings.ContentLanguage.Hint",
    scope: "client",
    config: true,
    type: String,
    choices: { en: "English", ru: "Русский" },
    default: game.i18n.lang === "ru" ? "ru" : "en",
    requiresReload: true
  });
  Hooks.once("i18nInit", () => {
    const setting = game.settings.settings?.get(`${MODULE}.${SETTING}`);
    if (setting) setting.default = game.i18n.lang === "ru" ? "ru" : "en";
  });

  for (const type of ["Actor", "Item"]) {
    wrap(CONFIG[type].documentClass, "prepareDerivedData", (doc, result) => {
      localizeDocument(doc);
      return result;
    });
  }
  wrap(CONFIG.Token.documentClass, "prepareDerivedData", (token, result) => {
    const entry = token._source.name && token.actor && entryFor(token.actor);
    if (entry) token.name = nameFor(token._source.name, entry, contentLanguage());
    return result;
  });

  Hooks.once("setup", () => {
    const Sheet = globalThis.dnd5e?.applications?.item?.ItemSheet5e;
    if (Sheet?.prototype._prepareHeaderContext) {
      const prepare = Sheet.prototype._prepareHeaderContext;
      Sheet.prototype._prepareHeaderContext = async function (...args) {
        const context = await prepare.apply(this, args);
        const entry = entryFor(this.item);
        if (entry && context.name?.value === this.item.name) {
          context.name.editable = nameFor(this.item._source.name, entry, contentLanguage());
        }
        return context;
      };
    }
    for (const [id, names] of Object.entries(packNames)) {
      const pack = game.packs.get(`${MODULE}.${id}`);
      if (!pack) continue;
      pack.metadata.label = names[contentLanguage()];
      const localizeIndex = index => {
        const language = contentLanguage();
        for (const entry of index.values()) {
          const match = content[id][entry._id];
          if (match) entry.name = nameFor(entry.name, match, language);
        }
        return index;
      };
      localizeIndex(pack.index);
      const getIndex = pack.getIndex;
      pack.getIndex = async function (...args) {
        return localizeIndex(await getIndex.apply(this, args));
      };
    }
  });
}
