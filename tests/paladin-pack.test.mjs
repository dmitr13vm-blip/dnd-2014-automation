import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { test } from "node:test";

const root = new URL("../", import.meta.url);

async function json(url) {
  return JSON.parse(await readFile(url, "utf8"));
}

test("Paladin grants resolve within the module compendium, including Aura of Protection at level 6", async () => {
  const manifest = await json(new URL("module.json", root));
  const pack = manifest.packs.find(pack => pack.name === "paladin-2014");
  assert.equal(pack.type, "Item");
  assert.equal(pack.system, "dnd5e");
  await readFile(new URL(`${pack.path}/CURRENT`, root), "utf8");

  const sources = new URL("packs/_source/paladin-2014/", root);
  const items = await Promise.all((await readdir(sources)).map(file => json(new URL(file, sources))));
  const prefix = `Compendium.${manifest.id}.${pack.name}.Item.`;
  const itemIndex = new Map(items.map(item => [prefix + item._id, item]));
  assert.equal(itemIndex.size, items.length);
  assert.ok(items.every(item => item.system.source.rules === "2014"));

  const paladin = items.find(item => item.type === "class");
  assert.equal(paladin.system.identifier, "paladin");
  assert.equal(paladin.system.hd.denomination, "d10");
  assert.equal(paladin.system.spellcasting.progression, "half");
  const advances = paladin.system.advancement;
  const grants = advances.filter(advance => advance.type === "ItemGrant");
  const feats = grants.flatMap(grant => grant.configuration.items.map(({ uuid }) => ({
    level: grant.level, item: itemIndex.get(uuid)
  })));
  assert.equal(feats.length, items.length - 1);
  assert.ok(feats.every(({ item }) => item?.type === "feat"));
  const aura = feats.find(({ item }) => item.system.identifier === "aura-of-protection");
  assert.equal(aura.level, 6);
  assert.equal(aura.item.system.prerequisites.level, 6);
  assert.deepEqual(advances.find(advance => advance.type === "ScaleValue").configuration.scale,
    { 6: { value: 10 }, 18: { value: 30 } });
  assert.deepEqual(advances.filter(advance => advance.type === "AbilityScoreImprovement").map(advance => advance.level),
    [4, 8, 12, 16, 19]);
  assert.ok(!JSON.stringify(items).includes("Compendium.dnd5e."));
});
