import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { books, bookAllowed, feats, groups, invocationAllowed, optionAllowed, sourceAllowed, uuidAllowed } from "../scripts/sources.mjs";
import { filterAdvancement, registerSources } from "../scripts/source-settings.mjs";
import { preparePassives, obsoleteEffect } from "../scripts/passives.mjs";
import { assignBonuses, customizeTraits, originOptions } from "../scripts/species/custom-origin.mjs";
import { availablePaladinSpells } from "../scripts/paladin/spellbook.mjs";
import { MODULE, automationEnabled } from "../scripts/rule-config.mjs";
import { pickEquipment } from "../scripts/native-equipment.mjs";
import { content } from "../scripts/generated/content.mjs";

const read = async path => JSON.parse(await readFile(new URL(`../packs/_source/${path}.json`, import.meta.url)));
const set = (rules, extra={}) => {
  globalThis.game = { settings: { get: (_, key) => key === "sourcePolicy" ? rules : extra[key] } };
};
const doc = (identifier, book, type="feat") => ({ type, system: { identifier, source: { rules: "2014", book } } });
const uid = (pack, id) => `Compendium.${MODULE}.${pack}.Item.${id}`;
afterEach(() => {
  for (const key of ["game", "ui", "Hooks", "dnd5e", "foundry"]) delete globalThis[key];
});

test("each bundled document respects its own book, even if only its UUID is available", () => {
  assert.equal(Object.keys(books).length, 38);
  assert.equal(books.LLK, "Lost Laboratory of Kwalish");
  assert.equal(feats.size, 105);
  for (const [pack, entries] of Object.entries(content)) for (const [id, entry] of Object.entries(entries)) {
    const uuid = uid(pack, id).replace(".Item.", entry.key.startsWith("npc:") ? ".Actor." : ".Item.");
    assert.ok(books[entry.source.book], uuid);
    assert.ok(uuidAllowed(uuid, { books: { [entry.source.book]: true } }), uuid);
    assert.equal(uuidAllowed(uuid, { books: { [entry.source.book]: false } }), false, uuid);
  }
});

test("TCoE gates origin, active features, extra spell access and choices without masking XGtE", () => {
  set({ books: { TCE: false } });
  assert.equal(bookAllowed("TCoE"), false);
  assert.equal(bookAllowed("XGtE"), true);
  assert.equal(optionAllowed("origin", "skills"), false);
  assert.equal(automationEnabled("monk", doc("dedicated-weapon", "TCoE")), false);
  assert.equal(sourceAllowed(doc("other", "XGE")), true);
  assert.equal(sourceAllowed(doc("monster", "TCE", "npc")), false);
  assert.equal(sourceAllowed(doc("custom", "Homebrew")), true);
  const modern = doc("alert", "TCE");
  modern.system.source.rules = "2024";
  assert.ok(sourceAllowed(modern));
  const spell = doc("warding-bond", "PHB", "spell");
  spell.system.level = 2;
  spell.getFlag = (_, key) => ["paladinSpell", "paladinTceSpell"].includes(key);
  const actor = { classes: { paladin: { system: { levels: 5 } } }, itemTypes: { subclass: [] } };
  assert.ok(sourceAllowed(spell));
  assert.equal(availablePaladinSpells([spell], actor).size, 0);
  actor.itemTypes.subclass.push({ system: { classIdentifier: "paladin", identifier: "oath-of-the-crown" } });
  assert.equal(availablePaladinSpells([spell], actor).get("warding-bond").always, true);
});

test("all Tasha class switches are independent, including compatible external ranger features", () => {
  const rules = { groups: { barbarian: false }, options: { monk: {
    "dedicated-weapon": true, "ki-fueled-attack": false, "quickened-healing": false, "focused-aim": false
  } } };
  set(rules);
  assert.ok(sourceAllowed(doc("deft-explorer", "TCE")));
  assert.ok(!sourceAllowed(doc("primal-knowledge", "TCE")));
  assert.ok(!sourceAllowed(doc("instinctive-pounce", "TCE")));
  for (const key of Object.keys(groups.monk[2])) assert.equal(sourceAllowed(doc(key, "TCE")), key === "dedicated-weapon");
  rules.groups.ranger = false;
  assert.ok(!sourceAllowed(doc("ranger-favored-foe", "TCE")));
  assert.ok(!sourceAllowed(doc("canny", "TCE")));
  assert.ok(sourceAllowed(doc("dedicated-weapon", "TCE")));
  rules.books = { TCE: false };
  assert.ok(!sourceAllowed(doc("dedicated-weapon", "PHB")));
  rules.books.TCE = true;
  assert.ok(sourceAllowed(doc("dedicated-weapon", "TCE")));
  assert.ok(!sourceAllowed(doc("focused-aim", "TCE")));
  set({}, { monkOptions: false });
  assert.ok(!optionAllowed("monk", "dedicated-weapon"));
  set({ groups: { monk: true } }, { monkOptions: false });
  assert.ok(optionAllowed("monk", "dedicated-weapon"));
});

test("feat and invocation filters affect existing features and pool entries without changing the saved source", () => {
  set({ books: { XGE: false }, options: { feats: { alert: false }, paladin: { interception: false } } });
  assert.equal(invocationAllowed("tomb-of-levistus"), false);
  assert.equal(invocationAllowed("eldritch-mind"), true);
  const pool = ["DlaPalStyle00005", "DlaPalStyle00006", "DlaPalStyle00007"].map(id => ({ uuid: uid("paladin-2014", id) }));
  const config = { pool };
  const flow = { advancement: { type: "ItemChoice", configuration: config } };
  filterAdvancement({ step: { type: "reverse", flow } });
  assert.equal(config.pool.length, 3);
  filterAdvancement({ step: { type: "forward", flow } });
  assert.equal(config.pool.length, 2);
  assert.equal(pool.length, 3);
  assert.equal(uuidAllowed(uid("feats-2014", "DlaF8f1dba76b561")), false);
  assert.equal(uuidAllowed(uid("origins-2014", "DlaBgFdf905058dd")), false);
});

test("only legacy item IDs and the active race contribute to prepared stats, with no accumulation", async () => {
  const feat = await read("feats-2014/alert");
  const extra = await read("origins-2014/alert");
  const race = await read("races-2014/aasimar-vgm");
  assert.deepEqual(feat.effects, []);
  assert.deepEqual(extra.effects, []);
  feat.name = "Renamed";
  const actor = { itemTypes: { feat: [feat, extra], race: [race] } };
  const prepare = () => {
    const system = { parent: actor, attributes: { init: { roll: { bonus: "@prof + 2" } } },
      traits: { dr: { value: new Set(["radiant", "cold"]) } } };
    preparePassives(system);
    return [system.attributes.init.roll.bonus, [...system.traits.dr.value]];
  };
  for (let i = 0; i < 2; i++) assert.deepEqual(prepare(), ["(@prof + 2) + 5", ["radiant", "cold", "necrotic"]]);
  actor.itemTypes.feat = [{ ...doc("lookalike", "PHB"), name: "Alert" }];
  actor.itemTypes.race = [];
  assert.deepEqual(prepare(), ["@prof + 2", ["radiant", "cold"]]);
  actor.itemTypes.feat = [extra];
  assert.equal(prepare()[0], "(@prof + 2) + 5");
  actor.flags = { dnd5e: { initiativeAlert: true } };
  assert.equal(prepare()[0], "@prof + 2");
  const old = { id: "DlaF70f5d02a0551", parent: feat, transfer: true,
    system: { changes: [{ key: "system.attributes.init.bonus", value: "5", type: "add" }] } };
  assert.ok(obsoleteEffect(old));
  old.system.changes[0].value = "6";
  assert.ok(!obsoleteEffect(old));
});

test("all aasimar variants omit the redundant resistance feature and effect", async () => {
  for (const book of ["dmg", "mpmm", "vgm"]) {
    const race = await read("races-2014/aasimar-" + book);
    for (const entry of [race, ...Object.values(race.flags[MODULE].speciesVariants ?? {})]) {
      assert.deepEqual(entry.effects, []);
      assert.doesNotMatch(JSON.stringify(entry.system.advancement), /DlaR5c7d657e0c21|DlaR4fe4bab968bd|DlaR9ee28f1274b1/);
    }
  }
});

test("origin changes preserve separate +2/+2 and +2/+1/+1, enforce 20 and keep legal proficiency pools", async () => {
  const dwarf = await read("races-2014/dwarf-phb");
  dwarf.system = dwarf.flags[MODULE].speciesVariants.mountain.system;
  assert.ok(originOptions(dwarf).includes("abilities"));
  assert.equal(assignBonuses(dwarf, ["int", "int"], {}), false);
  assert.equal(assignBonuses(dwarf, ["cha", "wis"], { cha: 19 }), false);
  assert.ok(assignBonuses(dwarf, ["cha", "wis"], { cha: 18 }));
  const configs = data => Object.values(data.system.advancement).map(a => a.configuration);
  const fixed = configs(dwarf).find(c => c.fixed).fixed;
  assert.deepEqual([fixed.str, fixed.con, fixed.wis, fixed.cha], [0, 0, 2, 2]);
  customizeTraits(dwarf, new Set(["proficiencies"]));
  const traits = configs(dwarf).find(c => c.grants);
  assert.deepEqual(traits.grants, ["languages:standard:common", "languages:standard:dwarvish"]);
  const lookup = key => traits.choices.find(row => row.pool.includes(key)).pool;
  assert.ok(lookup("armor:lgt").includes("weapon:mar:*"));
  assert.ok(lookup("weapon:sim:handaxe").includes("tool:*"));
  assert.ok(!lookup("weapon:sim:handaxe").includes("weapon:mar:*"));
  const halfElf = await read("origins-2014/half-elf");
  assert.ok(assignBonuses(halfElf, ["dex", "int", "con"], {}));
  assert.deepEqual(configs(halfElf).find(c => c.fixed).fixed, { str: 0, dex: 2, con: 1, int: 1, wis: 0, cha: 0 });
  set({ books: { TCE: false } });
  assert.deepEqual(originOptions(dwarf), []);
});

test("pre-use and creation reject disabled documents, while cancellation leaves no picker hooks or items", async () => {
  const hooks = new Map();
  set({ books: { TCE: false } });
  game.settings.register = () => {};
  globalThis.ui = { notifications: { warn() {} } };
  globalThis.Hooks = { on: (key, fn) => hooks.set(key, fn), off: key => hooks.delete(key), once() {} };
  registerSources(() => true);
  const item = { ...doc("focused-aim", "TCE"), actor: {} };
  assert.equal(hooks.get("preCreateItem")(item), false);
  assert.equal(hooks.get("dnd5e.preUseActivity")({ item }), false);
  assert.equal(hooks.get("preCreateActor")(doc("monster", "TCE", "npc")), false);
  hooks.clear();
  globalThis.foundry = { utils: { randomID: () => "1234567890123456" } };
  globalThis.dnd5e = { applications: { advancement: { AdvancementManager: {
    forNewItem: () => ({ steps: [{ flow: {} }], render() { hooks.get("closeAdvancementManager")(this); } })
  } } } };
  const choice = await pickEquipment({ system: { details: { level: 0 } } }, [["one", "Pick", [["axe", { uuid: "axe" }]]]], "Gear");
  assert.equal(choice, undefined);
  assert.equal(hooks.size, 0);
});

test("the legacy browser, mixed compendiums, registered books and automation exclude revised sources",async t=>{
  const {registerBooks,revisedDocument}=await import("../scripts/sources.mjs");
  const rows=[doc("alert","PHB"),doc("alert","PHB"),doc("new","XPHB"),doc("new","SRD 5.2"),doc("mixed","PHB")];
  rows[1].system.source.rules="2024";
  rows[4]._stats={compendiumSource:"Compendium.external.modern.Item.entry"};
  const pack={collection:"external.modern",metadata:{flags:{dnd5e:{rulesVersion:"modern",sourceBook:"NEWBOOK"}}}};
  const packs=[pack];packs.get=id=>packs.find(p=>p.collection===id);
  set({});
  game.packs=packs;
  game.settings.register=()=>{};
  registerBooks({"SRD 5.1":"SRD 5.1","SRD 5.2":"SRD 5.2",XPHB:"Player's Handbook (2024)",NEWBOOK:"New book"},packs);
  assert.ok(books.SRD51);
  assert.ok(!books.SRD52 && !books.XPHB && !books.NEWBOOK);
  assert.ok(!uuidAllowed(rows[4]._stats.compendiumSource));
  for (const row of rows.slice(1)) {
    assert.ok(revisedDocument(row));
    assert.equal(automationEnabled("feats",row),false);
  }
  let legacy=true;
  const hooks=new Map();
  globalThis.Hooks={on(){},once:(k,fn)=>hooks.set(k,fn)};
  globalThis.CONFIG={DND5E:{}};
  t.after(()=>delete globalThis.CONFIG);
  const Browser={fetch:async()=>rows};
  globalThis.dnd5e={applications:{CompendiumBrowser:Browser}};
  registerSources(()=>legacy);
  hooks.get("setup")();
  assert.deepEqual(await Browser.fetch({metadata:{name:"Item"}}),[rows[0]]);
  legacy=false;
  assert.equal(await Browser.fetch({metadata:{name:"Item"}}),rows);
});
