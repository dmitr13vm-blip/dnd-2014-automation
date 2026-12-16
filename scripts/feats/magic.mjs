import { choicePool, selectionSpells as featSpells } from "../classes/feat-lists.mjs";
export { featSpells };
import { sourceAllowed } from "../sources.mjs";
import { featSpellData } from "../background-magic.mjs";
import { MODULE } from "../rule-config.mjs";
import { abilities, identifier, rules, selected, text } from "./data.mjs";
import { invocations } from "./invocations.mjs";

const casterAbility = { artificer: "int", bard: "cha", cleric: "wis", druid: "wis", sorcerer: "cha", warlock: "cha", wizard: "int" };
const schoolBy = { white: ["abj", "div"], red: ["ill", "trs"], black: ["enc", "nec"] };
export async function pickMagic(actor, item, value, pick) {
  const key = identifier(item);
  if (!rules(item).spells && value.invocation !== "book-of-ancient-secrets") return value;
  const catalog = await featSpells();
  const original = selected(item) ?? {};
  const cantrip = text("Cantrip", "Заговор");
  const spell = text("Spell", "Заклинание");
  const rowAbility = abilities.slice(3).map(id => [id, CONFIG.DND5E.abilities[id].label]);
  const candidates = (pool, valid) => [...new Set(pool.split(" "))].filter(id => catalog.has(id) && valid(catalog.get(id)));
  const classRows = (table, count, valid) => Object.keys(table).filter(id => candidates(table[id], valid).length >= count)
    .map(id => [id, CONFIG.DND5E.classIds?.[id]?.label ?? id]);
  const choose = (pool, property, label, count=1, valid=()=>true) =>
    pick(item, label, candidates(pool, valid)
      .map(id => [id, catalog.get(id).name]), count, original[property]);
  const auto = (ability, spells, rest="lr", withSlots=false, extras={}) =>
    ({ ...value, magic: { ability, spells, rest, withSlots, ...extras } });
  const ability = async () => value.ability && rowAbility.some(([id]) => id === value.ability) ? value.ability
    : (await pick(item, text("Spellcasting ability", "Базовая характеристика заклинаний"), rowAbility, 1, [original.magic?.ability]))?.[0];

  if (key === "fey-touched" || key === "shadow-touched") {
    const fey = key === "fey-touched";
    const chosen = await choose(choicePool(catalog,1,[],fey?["div","enc"]:["ill","nec"]), "bonusSpell", spell);
    if (chosen) return auto(value.ability, [...chosen, fey ? "misty-step" : "invisibility"], "lr", true);
    return;
  }
  if (key === "spell-sniper" || key === "ritual-caster" || value.invocation === "book-of-ancient-secrets") {
    const sniper = key === "spell-sniper";
    const book = value.invocation === "book-of-ancient-secrets";
    const table = Object.fromEntries(["bard","cleric","druid","sorcerer","warlock","wizard"]
      .map(cls=>[cls,choicePool(catalog,sniper?0:1,[cls])]));
    const count = sniper ? 1 : 2;
    const valid = doc => sniper ? doc.system.level === 0
      && [...doc.system.activities.values()].some(activity => activity.type === "attack") : doc.system.properties.has("ritual");
    const [cls] = book ? ["warlock"] : await pick(item, text("Class", "Класс"), classRows(table, count, valid), 1, [original.magic?.classId]) ?? [];
    if (!cls) return;
    const choices = await choose(book ? choicePool(catalog,1) : table[cls], "spells",
      sniper ? cantrip : spell, count, valid);
    if (choices) return auto(casterAbility[cls], choices, "lr", false, { ritual: !sniper, classId: cls });
    return;
  }
  if (key === "artificer-initiate" || key === "aberrant-dragonmark") {
    const artificer = key === "artificer-initiate";
    const cls = artificer ? "artificer" : "sorcerer";
    const c = await choose(choicePool(catalog,0,[cls]), "cantrip", cantrip);
    if (!c) return;
    const s = await choose(choicePool(catalog,1,[cls]), "spell", spell);
    if (s) return auto(artificer ? "int" : "con", [...c, ...s], artificer ? "lr" : "sr", artificer);
    return;
  }
  if (key === "wood-elf-magic") {
    const chosen = await choose(choicePool(catalog,0,["druid"]), "cantrip", cantrip);
    if (chosen) return auto("wis", [...chosen, "longstrider", "pass-without-trace"]);
    return;
  }
  if (key === "divinely-favored") {
    const abl = await ability();
    const c = abl && await choose(choicePool(catalog,0,["cleric"]), "cantrip", cantrip);
    const [alignment] = c ? await pick(item, text("Alignment", "Мировоззрение"),
      [["good", text("Good", "Добро")], ["neutral", text("Neutral", "Нейтральное")],
        ["evil", text("Evil", "Зло")]]) ?? [] : [];
    const list = { good: "cleric", neutral: "druid", evil: "warlock" }[alignment];
    const s = list && await choose(choicePool(catalog,1,[list]), "spell", spell);
    if (s) return auto(abl, [...c, ...s, "augury"], "lr", true);
    return;
  }
  if (key.includes("-robes")) {
    const group = key.split("-")[3];
    const initiates = actor.itemTypes.feat.find(item => identifier(item) === "initiate-of-high-sorcery");
    const abl = initiates?.getFlag(MODULE, "backgroundMagic")?.ability ?? await ability();
    const s = abl && await choose(choicePool(catalog,2,[],schoolBy[group]), "spell", spell, 1, doc => doc.system.level === 2 && schoolBy[group].includes(doc.system.school));
    if (s) return auto(abl, s, "lr", true);
    return;
  }
  if (key === "gift-of-metallic-dragon" || key === "outlands-envoy") {
    const abl = await ability();
    if (abl) return auto(abl, key === "outlands-envoy" ? ["misty-step", "tongues"] : ["cure-wounds"], "lr", true);
    return;
  }
  if (key === "telekinetic") return auto(value.ability, ["mage-hand"], "lr", false, {
    withoutComponents: ["mage-hand"], bonusRange: actor.itemTypes.spell.some(item => identifier(item) === "mage-hand"
      && !item.getFlag(MODULE, "featSpell")) ? 30 : 0
  });
  if (key === "telepathic") return auto(value.ability, ["detect-thoughts"], "lr", true, { withoutComponents: ["detect-thoughts"] });
  if (key === "svirfneblin-magic") return auto("int", ["nondetection", "blindness-deafness", "blur", "disguise-self"], "lr", false,
    { atWill: ["nondetection"], self: ["nondetection"], withoutComponents: ["nondetection"] });
  if (key === "drow-high-magic") return auto("cha", ["detect-magic", "levitate", "dispel-magic"], "lr", false, { atWill: ["detect-magic"] });
  if (key === "fey-teleportation") return auto("int", ["misty-step"], "sr");
  if (key === "cartomancer") return auto("cha", ["prestidigitation"]);
  if (key === "strixhaven-mascot") return auto("int", ["find-familiar"], "lr", false, { ritual: true });
  return value;
}

function spellData(document, item, casting, usage) {
  const key = identifier(document);
  const data = featSpellData(document, item, casting, usage === "pact" ? "slots" : usage);
  delete data.flags[MODULE].backgroundSpell;
  data.flags[MODULE].featSpell = { feat: item.id, usage };
  if (usage === "pact") data.system.method = "pact";
  if (usage === "ritual") {
    data.system.method = "spell";
    data.system.prepared = 0;
  }
  if (usage === "free" || usage === "pact") {
    data.system.uses = { max: "1", spent: 0, recovery: [{ period: casting.rest, type: "recoverAll" }] };
  }
  if (casting.self?.includes(key)) data.system.target.affects = { type: "self" };
  if (casting.withoutComponents?.includes(key) && usage !== "slots") {
    data.system.properties = data.system.properties.filter(key => !["vocal", "somatic", "material"].includes(key));
  }
  if (key === "mage-hand" && casting.bonusRange) data.system.range.value = String(Number(data.system.range.value) + casting.bonusRange);
  for (const activity of Object.values(data.system.activities)) {
    if (activity.flags?.[MODULE]?.continuation) continue;
    if (usage === "free" || usage === "pact") {
      activity.consumption.targets = (activity.consumption.targets ?? []).filter(part => part.type !== "itemUses");
      activity.consumption.targets.push({ type: "itemUses", target: "", value: "1" });
    }
  }
  return data;
}

function invocationMagic(value) {
  const choice = invocations[value.invocation];
  const [, , , , , key, mode] = choice ?? [];
  if (!key) return;
  return { ability: "cha", spells: [key], atWill: ["self", "will"].includes(mode) ? [key] : [],
    self: mode.includes("self") ? [key] : [], withoutComponents: mode === "self" ? [key] : [],
    pact: mode === "pact", rest: "lr" };
}

export async function synchronizeMagic(item, value) {
  const casting = value.magic ?? invocationMagic(value);
  const issued = item.actor.itemTypes.spell.filter(spell => sourceAllowed(spell) && spell.getFlag(MODULE, "featSpell")?.feat === item.id);
  const entries = new Map();
  if (casting) {
    const catalog = await featSpells();
    for (const key of casting.spells) {
      const document = catalog.get(key);
      if (!document) continue;
      const usage = casting.pact ? "pact" : casting.ritual ? "ritual" : document.system.level === 0 ? "cantrip"
        : casting.atWill?.includes(key) ? "will" : "free";
      entries.set(`${key}.${usage}`, [document, usage]);
      if (casting.withSlots && document.system.level) entries.set(`${key}.slots`, [document, "slots"]);
    }
  }
  const obsolete = issued.filter(spell => !entries.has(`${identifier(spell)}.${spell.getFlag(MODULE, "featSpell").usage}`));
  if (obsolete.length) await item.actor.deleteEmbeddedDocuments("Item", obsolete.map(spell => spell.id));
  for (const spell of issued.filter(spell => !obsolete.includes(spell))) {
    const id = `${identifier(spell)}.${spell.getFlag(MODULE, "featSpell").usage}`;
    const [document, usage] = entries.get(id);
    const source = spellData(document, item, casting, usage);
    if (spell.system.ability !== source.system.ability) await spell.update({ "system.ability": source.system.ability });
    entries.delete(id);
  }
  if (entries.size) await item.actor.createEmbeddedDocuments("Item",
    [...entries.values()].map(([document, usage]) => spellData(document, item, casting, usage)));
}
