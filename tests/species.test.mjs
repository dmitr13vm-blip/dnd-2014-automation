import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { test } from "node:test";
import { choiceData } from "../scripts/species/choices.mjs";

const moduleId = "dnd-2014-automation";
const packRoot = new URL("../packs/_source/", import.meta.url);
const read = async (pack, name) => JSON.parse(await readFile(new URL(`${pack}/${name}.json`, packRoot), "utf8"));
const race = name => read("races-2014", name);
const variant = (doc, key) => doc.flags[moduleId].speciesVariants[key];
const configs = (doc, type) => Object.values(doc.system.advancement)
  .filter(advancement => advancement.type === type).map(advancement => advancement.configuration);
const grants = (doc, level) => Object.values(doc.system.advancement)
  .filter(advancement => advancement.type === "ItemGrant" && (level === undefined || advancement.level === level))
  .flatMap(advancement => advancement.configuration.items.map(item => item.uuid));
const resist = doc => doc.effects.flatMap(effect => effect.system.changes.filter(change => change.key === "system.traits.dr.value")
  .map(change => change.value));

test("the legacy species compendium keeps source editions and own item references stable", async () => {
  const manifest = JSON.parse(await readFile(new URL("../module.json", import.meta.url), "utf8"));
  const documents = new Map();
  for (const pack of manifest.packs) {
    for (const name of (await readdir(new URL(pack.name + "/", packRoot))).filter(name => name.endsWith(".json"))) {
      const doc = await read(pack.name, name.slice(0, -5));
      documents.set(`Compendium.${moduleId}.${pack.name}.${doc.type === "npc" ? "Actor" : "Item"}.${doc._id}`, doc);
    }
  }
  const races = [...documents].filter(([uuid, doc]) => uuid.includes(".races-2014.") && doc.type === "race")
    .map(([, doc]) => doc);
  assert.ok(races.length >= 100);
  const versions = new Set();
  for (const doc of races) {
    const { speciesEdition, speciesVariants } = doc.flags[moduleId];
    const id = `${speciesEdition.family}/${speciesEdition.book}`;
    assert.ok(!versions.has(id), id);
    versions.add(id);
    assert.ok(manifest.flags.dnd5e.sourceBooks[speciesEdition.book], id);
    assert.equal(doc.system.source.rules, "2014", id);
    for (const entry of [doc, ...Object.values(speciesVariants ?? {})]) {
      for (const ref of [...grants(entry), ...configs(entry, "ItemChoice").flatMap(choice => choice.pool.map(entry => entry.uuid))]) {
        assert.ok(documents.has(ref), `${id} → ${ref}`);
      }
    }
  }
  assert.ok(versions.has("aasimar/DMG"));
  assert.ok(versions.has("aasimar/VGM"));
  assert.ok(versions.has("aasimar/MPMM"));
  assert.ok(versions.has("genasi/EEPC"));
  assert.ok(versions.has("genasi/EGW"));
  assert.ok(versions.has("genasi/MPMM"));
  assert.ok(versions.has("half-elf/ERLW"));
});

test("Aarakocra, Tabaxi and Goliath snapshots preserve movement and resistance differences", async () => {
  const [early, modern, tabaxi, newerTabaxi, goliath, corrected] = await Promise.all(
    ["aarakocra-eepc", "aarakocra-mpmm", "tabaxi-vgm", "tabaxi-mpmm", "goliath-eepc", "goliath-mpmm"].map(race));
  assert.deepEqual(early.system.movement, { units: "ft", walk: 25, fly: 50 });
  assert.deepEqual(modern.system.movement, { units: "ft", walk: 30, fly: "@attributes.movement.walk" });
  assert.equal(early.system.advancement[Object.keys(early.system.advancement)[0]].configuration.fixed.dex, 2);
  assert.equal(grants(early, 3).length, 0);
  assert.equal(grants(modern, 3).length, 1);
  assert.equal(tabaxi.system.movement.climb, 20);
  assert.equal(newerTabaxi.system.movement.climb, "@attributes.movement.walk");
  assert.ok(!resist(goliath).includes("cold"));
  assert.ok(resist(corrected).includes("cold"));
});

test("Genasi branches retain only their own spell unlocks and ability choices", async () => {
  const [early, modern] = await Promise.all(["genasi-eepc", "genasi-mpmm"].map(race));
  assert.equal(variant(early, "fire").system.source.book, "EEPC");
  assert.equal(configs(variant(early, "fire"), "AbilityScoreImprovement")[0].fixed.con, 2);
  assert.ok(resist(variant(early, "fire")).includes("fire"));
  assert.ok(!resist(variant(modern, "earth")).includes("fire"));
  assert.equal(grants(variant(modern, "earth"), 3).length, 0);
  assert.equal(grants(variant(modern, "earth"), 5).length, 1);
  assert.equal(grants(variant(modern, "fire"), 3).length, 1);
  assert.equal(grants(variant(modern, "fire"), 5).length, 1);
});

test("Dragonborn armor, breath and uses are provenance-specific", async () => {
  const [classic, sapphire, wild] = await Promise.all(
    ["breath-classic-red", "breath-gem-sapphire", "breath-wildemount-red"].map(race));
  const activity = doc => Object.values(doc.system.activities)[0];
  assert.equal(classic.system.source.book, "PHB");
  assert.equal(classic.system.uses.recovery[0].period, "sr");
  assert.equal(activity(classic).activation.type, "action");
  assert.equal(activity(classic).damage.onSave, "half");
  assert.ok(resist(classic).includes("fire"));
  assert.equal(sapphire.system.uses.max, "@prof");
  assert.equal(sapphire.system.uses.recovery[0].period, "lr");
  assert.deepEqual(activity(sapphire).damage.parts[0].types, ["thunder"]);
  assert.deepEqual(resist(wild), []);
});

test("applying one branch rewrites the native ASI and racial casting ability without leaking choices", async () => {
  const modern = await race("genasi-mpmm");
  const item = { toObject: () => structuredClone(modern), uuid: `Compendium.${moduleId}.races-2014.Item.${modern._id}` };
  const old = globalThis.foundry;
  try {
    globalThis.foundry = { utils: { deepClone: structuredClone } };
    const result = choiceData(item, "water", { casting: "wis", ability: { dex: 2, cha: 1 }, abilityPattern: "2-1" });
    assert.equal(result.flags[moduleId].speciesEdition.option, "water");
    assert.ok(!result.flags[moduleId].speciesVariants);
    assert.equal(result.system.movement.swim, "@attributes.movement.walk");
    assert.equal(configs(result, "AbilityScoreImprovement")[0].fixed.dex, 2);
    for (const { spell } of configs(result, "ItemGrant").filter(config => config.spell)) assert.deepEqual(spell.ability, ["wis"]);
    assert.equal(variant(modern, "water").flags.speciesEdition.option, "water");
  } finally { globalThis.foundry = old; }
});
