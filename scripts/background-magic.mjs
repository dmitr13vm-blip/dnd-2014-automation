import { choicePool, selectionSpells as spellDocuments } from "./classes/feat-lists.mjs";
import { sourceAllowed } from "./sources.mjs";
import { form, local, runOnce, select, warn } from "./paladin/foundry.mjs";
import { MODULE } from "./paladin/rules.mjs";

const classes = {bard:"cha",cleric:"wis",druid:"wis",sorcerer:"cha",warlock:"cha",wizard:"int"};
const colleges = {
  lorehold: ["light prestidigitation sacred-flame", ["cleric", "wizard"]],
  prismari: ["fire-bolt prestidigitation ray-of-frost", ["bard", "sorcerer"]],
  quandrix: ["druidcraft guidance mage-hand", ["druid", "wizard"]],
  silverquill: ["sacred-flame thaumaturgy vicious-mockery", ["bard", "cleric"]],
  witherbloom: ["chill-touch druidcraft spare-the-dying", ["druid", "wizard"]]
};
const moons = {
  nuitari: "dissonant-whispers false-life hex ray-of-sickness",
  lunitari: "color-spray disguise-self feather-fall longstrider",
  solinari: "comprehend-languages detect-evil-and-good protection-from-evil-and-good shield"
};
const planes = {
  chaotic: ["poison", "minor-illusion"],
  evil: ["necrotic", "chill-touch"],
  good: ["radiant", "sacred-flame"],
  lawful: ["force", "guidance"],
  outlands: ["psychic", "mage-hand"]
};
const runes = {
  cloud: "fog-cloud", death: "inflict-wounds", dragon: "chromatic-orb", enemy: "disguise-self",
  fire: "burning-hands", friend: "speak-with-animals", frost: "armor-of-agathys", hill: "goodberry",
  journey: "longstrider", king: "command", mountain: "entangle", stone: "sanctuary", storm: "thunderwave"
};
const abilityOptions = () => ["int", "wis", "cha"].map(key => [key, CONFIG.DND5E.abilities[key].label]);
const options = (table, group) => Object.keys(table).map(key => [key, local(`BackgroundMagic.${group}.${key}`)]);
const spellChoice = "backgroundMagic";

function isMagicFeat(item) {
  const key = item.system.identifier;
  return item.type === "feat" && item.getFlag(MODULE, "originFeature")
    && (key.startsWith("magic-initiate") || key.startsWith("strixhaven-")
      || ["initiate-of-high-sorcery", "scion-of-the-outer-planes", "rune-shaper"].includes(key));
}

async function pickKeys(feat, label, rows, count=1) {
  if (rows.length < count) return;
  const seen = new Set(rows.map(([key]) => key));
  for (;;) {
    const response = await form(feat.name, Array.from({ length: count }, (_, i) =>
      select(`choice-${i}`, label, [...rows.slice(i), ...rows.slice(0, i)])).join(""), { modal: true });
    if (!response) return;
    const picked = Array.from({ length: count }, (_, i) => response.get(`choice-${i}`));
    if (new Set(picked).size === count && picked.every(key => seen.has(key))) return picked;
    warn("BackgroundMagic.Unique");
  }
}

async function magicSelection(feat, spells) {
  const key = feat.system.identifier;
  const college = colleges[key.replace("strixhaven-", "")] ?? colleges[feat.getFlag(MODULE, "featSelection")?.college];
  if (key === "strixhaven-initiate" && !college) return;
  const chooser = async (label, pool, count) => pickKeys(feat, local(`BackgroundMagic.${label}`),
    [...new Set(pool.split(" "))].filter(id => spells.has(id)).map(id => [id, spells.get(id).name])
      .sort((a, b) => a[1].localeCompare(b[1])), count);
  const genericAbility = async () => (await pickKeys(feat, local("BackgroundMagic.Ability"), abilityOptions()))?.[0];
  if (key.startsWith("magic-initiate") || college) {
    const classNames = Object.keys(classes).map(id => [id, CONFIG.DND5E.classIds?.[id]?.label ?? local(`BackgroundMagic.Class.${id}`)]);
    const id = key === "magic-initiate-cleric" ? "cleric" : !college &&
      (await pickKeys(feat, local("BackgroundMagic.Source"), classNames))?.[0];
    if (!college && !id) return;
    const ability = college ? await genericAbility() : classes[id];
    if (!ability) return;
    const cantrips = await chooser("Cantrip", college?.[0] ?? choicePool(spells,0,[id]), 2);
    if (!cantrips) return;
    const pool = choicePool(spells,1,college ? college[1] : [id]);
    const levelled = await chooser("FirstLevel", pool, 1);
    if (levelled) return { ability, cantrips, levelled, classId: id || undefined, withSlots: Boolean(college) };
    return;
  }
  const ability = await genericAbility();
  if (!ability) return;
  if (key === "scion-of-the-outer-planes") {
    const [plane] = await pickKeys(feat, local("BackgroundMagic.Plane"), options(planes, "Planes")) ?? [];
    if (!plane) return;
    const [resistance, cantrip] = planes[plane];
    return { ability, cantrips: [cantrip], levelled: [], resistance };
  }
  if (key === "initiate-of-high-sorcery") {
    const [moon] = await pickKeys(feat, local("BackgroundMagic.Moon"), options(moons, "Moons")) ?? [];
    if (!moon) return;
    const cantrips = await chooser("Cantrip", choicePool(spells,0,["wizard"]), 1);
    if (!cantrips) return;
    const levelled = await chooser("FirstLevel", moons[moon], 2);
    if (levelled) return { ability, cantrips, levelled, withSlots: true };
    return;
  }
  const count = Math.floor(feat.actor.system.attributes.prof / 2);
  const chosen = await pickKeys(feat, local("BackgroundMagic.Rune"), Object.entries(runes).filter(([, id]) =>
    spells.has(id)).map(([rune, id]) => [rune, spells.get(id).name]), count);
  if (chosen) return { ability, known: chosen, cantrips: [], levelled: ["comprehend-languages"], withSlots: true };
}

export function featSpellData(document, feat, selection, usage, runeItem) {
  const data = document.toObject();
  delete data._id;
  delete data._key;
  delete data.folder;
  data._stats = { compendiumSource: document.uuid };
  data.system = { ...data.system, sourceItem: `feat:${feat.system.identifier}`, ability: selection.ability,
    method: usage === "slots" ? "spell" : "innate", prepared: 2 };
  data.flags ??= {};
  data.flags[MODULE] ??= {};
  if (document.uuid?.startsWith("Compendium.dnd5e.spells.") && !data.system.source.book) data.system.source.book="PHB";
  data.flags[MODULE].backgroundSpell = { feat: feat.id, usage, runeItem };
  if (selection.resistance || runeItem && usage === "free") {
    data.system.properties = data.system.properties.filter(key => key !== "material");
  }
  const free = usage === "free" && data.system.level > 0;
  if (free) data.system.uses = { max: "1", spent: 0, recovery: [{ period: "lr", type: "recoverAll" }] };
  for (const activity of Object.values(data.system.activities)) {
    if (activity.flags?.[MODULE]?.continuation) continue;
    const cost = activity.consumption ??= {};
    cost.spellSlot = usage === "slots";
    cost.targets = (cost.targets ?? []).filter(entry => entry.type !== "itemUses");
    if (free) cost.targets.push({ type: "itemUses", target: "", value: "1", scaling: {} });
  }
  return data;
}

async function synchronizeFeat(feat, selection, spells) {
  const actor = feat.actor;
  const withSlots = selection.withSlots || Boolean(selection.classId && actor.classes[selection.classId]);
  const entries = [
    ...selection.cantrips.map(key => ({ key, usage: "cantrip" })),
    ...selection.levelled.map(key => ({ key, usage: "free" })),
    ...(withSlots ? selection.levelled.map(key => ({ key, usage: "slots" })) : []),
    ...Object.entries(selection.inscribed ?? {}).flatMap(([rune, runeItem]) => runeItem ?
      ["free", "slots"].map(usage => ({ key: runes[rune], usage, runeItem })) : [])
  ];
  const issued = actor.itemTypes.spell.filter(item => item.getFlag(MODULE, "backgroundSpell")?.feat === feat.id);
  const matches = (item, entry) => {
    const info = item.getFlag(MODULE, "backgroundSpell");
    return item.system.identifier === entry.key && info.usage === entry.usage && info.runeItem === entry.runeItem;
  };
  const removals = issued.filter(item => !entries.some(entry => matches(item, entry))).map(item => item.id);
  if (removals.length) await actor.deleteEmbeddedDocuments("Item", removals);
  const newSpells = entries.filter(entry => spells.has(entry.key) && !issued.some(item => matches(item, entry)))
    .map(entry => featSpellData(spells.get(entry.key), feat, selection, entry.usage, entry.runeItem));
  if (newSpells.length) await actor.createEmbeddedDocuments("Item", newSpells);
  if (selection.resistance && !feat.effects.some(effect => effect.getFlag(MODULE, "planarResistance"))) {
    await feat.createEmbeddedDocuments("ActiveEffect", [{
      name: feat.name, type: "base", img: feat.img, transfer: true,
      flags: { [MODULE]: { planarResistance: true } },
      system: { changes: [{ key: "system.traits.dr.value", value: selection.resistance, type: "add" }] }
    }]);
  }
}

async function inscribe(feat, selection, spells) {
  const physical = [...feat.actor.items].filter(item => item.system.quantity > 0 && !item.system.properties?.has("mgc"));
  if (!physical.length || !selection.known?.length) return;
  const choices = selection.known.map(rune => select(rune, spells.get(runes[rune]).name,
    [["", local("BackgroundMagic.NoInscription")], ...physical.map(item => [item.id, item.name])]));
  const response = await form(feat.name, choices.join(""), { modal: true });
  const result = {};
  for (const rune of selection.known) {
    const item = response?.get(rune);
    if (physical.some(doc => doc.id === item)) result[rune] = item;
  }
  const next = { ...selection, inscribed: result };
  await feat.setFlag(MODULE, spellChoice, next);
  return next;
}

async function finishFeat(feat) {
  const spells = await spellDocuments();
  if (!spells || !feat.actor.items.has(feat.id)) return;
  let selection = feat.getFlag(MODULE, spellChoice);
  if (!selection) {
    selection = await magicSelection(feat, spells);
    if (!selection || !feat.actor.items.has(feat.id)) return;
    await feat.setFlag(MODULE, spellChoice, selection);
  }
  await synchronizeFeat(feat, selection, spells);
}

export function registerBackgroundMagic(supported) {
  const handle = feat => {
    if (feat?.isOwner && feat.actor?.type === "character" && sourceAllowed(feat) && isMagicFeat(feat)) {
      void runOnce(`${feat.uuid}.background-magic`, () => finishFeat(feat));
    }
  };
  Hooks.on("createItem", (feat, _options, userId) => {
    if (supported() && game.user.id === userId && feat.type === "feat") handle(feat);
  });
  Hooks.on("dnd5e.advancementManagerComplete", manager => {
    if (supported()) for (const feat of manager.actor.itemTypes.feat) handle(feat);
  });
  Hooks.on("renderCharacterActorSheet", sheet => {
    if (supported()) for (const feat of sheet.actor.itemTypes.feat) handle(feat);
  });
  Hooks.on("updateItem", (feat, update, _options, userId) => {
    if (supported() && game.user.id === userId && update.flags?.[MODULE]?.featSelection?.college) handle(feat);
  });
  Hooks.on("deleteItem", (feat, _options, userId) => {
    if (!supported() || game.user.id !== userId || !feat.actor?.isOwner || !isMagicFeat(feat)) return;
    const spells = feat.actor.itemTypes.spell.filter(item => item.getFlag(MODULE, "backgroundSpell")?.feat === feat.id);
    if (spells.length) void feat.actor.deleteEmbeddedDocuments("Item", spells.map(item => item.id));
  });
  Hooks.on("dnd5e.restCompleted", (actor, _result, config) => {
    if (!supported() || !actor.isOwner || !config.longRest) return;
    const feat = actor.itemTypes.feat.find(item => isMagicFeat(item) && item.system.identifier === "rune-shaper");
    const selection = feat?.getFlag(MODULE, spellChoice);
    if (!selection) return;
    void runOnce(`${feat.uuid}.background-magic`, async () => {
      const spells = await spellDocuments();
      if (!spells) return;
      const next = await inscribe(feat, selection, spells) ?? { ...selection, inscribed: {} };
      await synchronizeFeat(feat, next, spells);
    });
  });
  Hooks.on("dnd5e.preUseActivity", activity => {
    const mark = activity.item.getFlag(MODULE, "backgroundSpell");
    if (supported() && mark?.runeItem && !activity.actor.items.has(mark.runeItem)) return warn("BackgroundMagic.RuneAbsent");
  });
}
