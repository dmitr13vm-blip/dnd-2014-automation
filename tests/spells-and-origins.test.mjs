import assert from "node:assert/strict";
import { tokenInTemplate } from "../scripts/paladin/spell-templates.mjs";
import { readFile, readdir } from "node:fs/promises";
import { test } from "node:test";

import { OATH_SPELLS, availablePaladinSpells } from "../scripts/paladin/spellbook.mjs";
import { registerSpellAutomation, saveMultiplier } from "../scripts/paladin/spell-automation.mjs";

const moduleId = "dnd-2014-automation";
const source = new URL("../packs/_source/", import.meta.url);

async function documents(pack) {
  const directory = new URL(pack + "/", source);
  return Promise.all((await readdir(directory)).filter(file => file.endsWith(".json"))
    .map(async file => JSON.parse(await readFile(new URL(file, directory), "utf8"))));
}

test("all PHB paladin spells, five Tasha additions and all oath tiers resolve in the module", async () => {
  const spells = await documents("paladin-spells-2014");
  const index = new Map(spells.map(spell => [spell.system.identifier, spell]));
  const core = [
    "bless command compelled-duel cure-wounds detect-evil-and-good detect-magic detect-poison-and-disease divine-favor heroism protection-from-evil-and-good purify-food-and-drink searing-smite shield-of-faith thunderous-smite wrathful-smite",
    "aid branding-smite find-steed lesser-restoration locate-object magic-weapon protection-from-poison zone-of-truth",
    "aura-of-vitality blinding-smite create-food-and-water crusaders-mantle daylight dispel-magic elemental-weapon magic-circle remove-curse revivify",
    "aura-of-life aura-of-purity banishment death-ward locate-creature staggering-smite",
    "banishing-smite circle-of-power destructive-wave dispel-evil-and-good geas raise-dead"
  ];
  for (const [level, row] of core.entries()) {
    for (const key of row.split(" ")) {
      assert.equal(index.get(key)?.flags[moduleId].paladinSpell, true, key);
      assert.equal(index.get(key).system.level, level + 1, key);
    }
  }
  for (const key of ["gentle-repose", "prayer-of-healing", "spirit-shroud", "summon-celestial", "warding-bond"]) {
    assert.equal(index.get(key)?.flags[moduleId].paladinTceSpell, true, key);
  }
  for (const [indexLevel, spellsAtLevel] of Object.values(OATH_SPELLS).flatMap(oath => [...oath.entries()])) {
    for (const key of spellsAtLevel) assert.equal(index.get(key)?.system.level, indexLevel + 1, key);
  }
  for (const spell of spells) {
    const effects = new Set((spell.effects ?? []).map(effect => effect._id));
    const activities = Object.values(spell.system.activities);
    assert.ok(activities.length, spell.name);
    for (const activity of activities) {
      for (const effect of activity.effects ?? []) assert.ok(effects.has(effect._id), `${spell.name} → ${effect._id}`);
    }
  }
});

test("race and background advancements and summon profiles point to independent module documents", async () => {
  const [origins, summons, spells] = await Promise.all([
    documents("origins-2014"), documents("paladin-steeds-2014"), documents("paladin-spells-2014")
  ]);
  const ids = new Set(origins.map(doc => doc._id));
  const actorIds = new Set(summons.map(doc => doc._id));
  const races = origins.filter(doc => doc.type === "race");
  assert.equal(races.length, 1);
  assert.equal(races[0].name, "Half-Elf");
  assert.ok(races[0].flags[moduleId].halfElfHeritages["high-cantrip"]);
  assert.ok(races[0].flags[moduleId].halfElfHeritages["wood-mask"]);
  assert.ok(races[0].flags[moduleId].halfElfHeritages.storm);
  const rewarded = origins.find(doc => doc.system.identifier === "rewarded");
  const choices = Object.values(rewarded.system.advancement).find(entry => entry.type === "ItemChoice").configuration.pool;
  const feats = choices.map(entry => origins.find(doc => entry.uuid.endsWith(doc._id))?.system.identifier);
  assert.deepEqual(feats, ["lucky", "magic-initiate", "skilled"]);
  assert.ok(origins.filter(doc => doc.type === "spell").every(doc => doc.flags[moduleId].originSpell));
  for (const doc of origins) {
    for (const entry of Object.values(doc.system.advancement ?? {})) {
      for (const choice of entry.configuration.pool ?? entry.configuration.items ?? []) {
        assert.match(choice.uuid, new RegExp(`^Compendium\\.${moduleId}\\.origins-2014\\.Item\\.`));
        assert.ok(ids.has(choice.uuid.split(".").at(-1)), choice.uuid);
      }
    }
  }
  for (const doc of [...origins, ...spells].filter(doc => doc.type === "spell")) {
    for (const activity of Object.values(doc.system.activities)) {
      if (activity.type !== "summon") continue;
      for (const profile of activity.profiles ?? []) {
        assert.match(profile.uuid, new RegExp(`^Compendium\\.${moduleId}\\.paladin-steeds-2014\\.Actor\\.`));
        assert.ok(actorIds.has(profile.uuid.split(".").at(-1)), profile.uuid);
      }
    }
  }
});

test("the paladin receives the entire eligible spellbook and oath spells are always prepared", async () => {
  const spells = (await documents("paladin-spells-2014")).map(doc => ({
    ...doc, getFlag: (scope, key) => doc.flags[scope]?.[key]
  }));
  const actor = {
    classes: { paladin: { system: { levels: 5, source: { rules: "2014" } } } },
    itemTypes: { subclass: [{ system: { classIdentifier: "paladin", identifier: "oath-of-the-crown" } }] }
  };
  const actual = availablePaladinSpells(spells, actor);
  assert.equal(actual.get("bless")?.always, false);
  assert.equal(actual.get("prayer-of-healing")?.always, false);
  assert.equal(actual.get("warding-bond")?.always, true);
  assert.equal(actual.has("aura-of-vitality"), false);
  assert.equal(actual.has("toll-the-dead"), false);
});

test("all background equipment and contained equipment resolve to module documents", async () => {
  const [origins, gear] = await Promise.all([documents("origins-2014"), documents("equipment-2014")]);
  const authored = origins.filter(doc => doc.type === "background" && doc.flags[moduleId].backgroundGear);
  const equipment = new Set(gear.map(doc => doc._id));
  assert.equal(authored.filter(doc => doc.flags[moduleId].backgroundReference
    && doc._id !== undefined).length, authored.length);
  assert.equal(new Set(authored.map(doc => doc.flags[moduleId].backgroundReference)).size, 84);
  for (const doc of authored) {
    for (const entry of doc.flags[moduleId].backgroundGear.entries) {
      for (const choice of entry.options ?? []) assert.ok(equipment.has(choice.id), choice.id);
    }
  }
  for (const entry of gear) {
    for (const choice of entry.flags[moduleId].backgroundContents ?? []) assert.ok(equipment.has(choice.id), choice.id);
  }
});

test("spell damage uses the activity's native successful-save multiplier", () => {
  assert.equal(saveMultiplier(false, "none"), 1);
  assert.equal(saveMultiplier(true, "none"), 0);
  assert.equal(saveMultiplier(true, "half"), 0.5);
  assert.equal(saveMultiplier(true, "full"), 1);
});


test("the 2014 equipment has prices and weights, with native pouch and bottle capacities", async () => {
  const equipment = await documents("equipment-2014");
  for (const item of equipment) {
    assert.ok(Number.isFinite(item.system.weight.value), item.name);
    assert.ok(Number.isFinite(item.system.price.value), item.name);
  }
  for (const [name, maximum] of [["pouch", 6], ["glass-bottle", 1.5], ["half-empty-bottle", 1.5]]) {
    const item = equipment.find(entry => entry.system.identifier === name);
    assert.equal(item.type, "container");
    assert.equal(item.system.capacity.weight.value, maximum);
  }
});

test("Foundry 14 spell regions use bounds, elevation, and levels without a measured-template shape", () => {
  const parent = {};
  const level = { id: "lower" };
  const token = { parent, level, elevation: 3, getCenterPoint: () => ({ x: 15, y: 20 }) };
  const region = { parent, includedInLevel: candidate => candidate === level,
    testPoint: point => point.x < 20 && point.y < 30 && point.elevation < 5
  };
  assert.equal(tokenInTemplate(token, region), true);
  assert.equal(tokenInTemplate({ ...token, elevation: 6 }, region), false);
  assert.equal(tokenInTemplate({ ...token, level: { id: "upper" } }, region), false);
  assert.equal(tokenInTemplate({ ...token, parent: {} }, region), false);
});

test("Divine Favor adds the chosen formula and damage type to the native damage prompt", () => {
  const handlers = new Map();
  globalThis.Hooks = { on: (key, fn) => handlers.set(key, fn), once() {} };
  globalThis.game = { settings: { get: () => ({}) }, user: { targets: new Set() } };
  const spell = { getFlag: () => ({ values: { "divine-favor.damage": "2d6", "divine-favor.damageType": "fire" } }) };
  globalThis.fromUuidSync = uuid => uuid === "spell" ? spell : null;
  const actor = {
    effects: [{ getFlag: () => ({ key: "divine-favor", item: "spell" }) }],
    getRollData: () => ({ prof: 3 }), getActiveTokens: () => []
  };
  globalThis.canvas = {};
  registerSpellAutomation(() => true);
  const config = {
    subject: { type: "attack", actor, item: { type: "weapon", system: { identifier: "longsword" } } },
    rolls: [{ parts: ["1d8"], data: {}, options: { type: "slashing" } }]
  };
  handlers.get("dnd5e.preRollDamageV2")(config);
  assert.deepEqual(config.rolls[1].parts, ["2d6"]);
  assert.equal(config.rolls[1].options.type, "fire");
  assert.equal(config.rolls[1].data.prof, 3);
});


test("every spell in both spell catalogs has bilingual body text and a retained translation fingerprint", async () => {
  const spells = [...await documents("paladin-spells-2014"), ...await documents("origins-2014")]
    .filter(document => document.type === "spell");
  assert.equal(spells.length, 176);
  for (const spell of spells) {
    const localized = spell.flags[moduleId].contentLocale;
    assert.ok(spell.system.description.value.startsWith("<p>"), spell.name);
    assert.ok(localized.description.startsWith("<p>"), spell.name);
    assert.ok(localized.previousDescriptions.every(hash => /^[a-f0-9]{8}$/.test(hash)), spell.name);
  }
  const byKey = new Map(spells.map(spell => [spell.system.identifier, spell]));
  const description = key => byKey.get(key).flags[moduleId].contentLocale.description;
  assert.match(description("bless"), /три|трёх/);
  assert.match(description("bless"), /На больших уровнях/);
  assert.match(description("divine-favor"), /1к4/);
  assert.match(description("command"), /Падай/);
});
