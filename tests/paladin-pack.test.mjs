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
  assert.equal(feats.length, 13);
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

test("every supported oath has its own Channel Divinity pair and features through level 20 and a local tier 1–5 spell list", async () => {
  const { OATH_SPELLS } = await import("../scripts/paladin/spellbook.mjs");
  const { MODULE, STYLES } = await import("../scripts/paladin/rules.mjs");
  const pack = new URL("packs/_source/paladin-2014/", root);
  const spellPack = new URL("packs/_source/paladin-spells-2014/", root);
  const items = await Promise.all((await readdir(pack)).map(file => json(new URL(file, pack))));
  const subclasses = items.filter(item => item.type === "subclass");
  assert.equal(subclasses.length, 9);
  for (const subclass of subclasses) {
    const identifier = subclass.system.identifier;
    const grant = subclass.system.advancement.find(item => item.level === 3);
    assert.equal(subclass.system.classIdentifier, "paladin");
    assert.equal(grant.configuration.items.length, 2);
    for (const { uuid } of grant.configuration.items) {
      const id = uuid.split(".").at(-1);
      const feature = items.find(row => row._id === id);
      assert.ok(feature?.flags[MODULE]?.paladinChannel);
    }
    for (const level of [7, 15, 20]) {
      const high = subclass.system.advancement.find(item => item.level === level);
      const feature = items.find(row => high.configuration.items[0].uuid.endsWith(`.${row._id}`));
      assert.equal(feature.flags[MODULE].paladinLate.level, level);
      assert.equal(feature.flags[MODULE].paladinLate.oath, identifier);
      assert.ok(feature.img);
    }
    const spellNames = OATH_SPELLS[identifier];
    assert.deepEqual(spellNames.map(group => group.length), [2, 2, 2, 2, 2]);
    for (const [tier, group] of spellNames.entries()) {
      for (const id of group) {
        const spell = await json(new URL(`${id}.json`, spellPack));
        assert.equal(spell.type, "spell");
        assert.equal(spell.system.level, tier + 1);
      }
    }
  }
  const styles = items.filter(item => item.flags?.[MODULE]?.paladinStyle);
  assert.equal(styles.length, 7);
  assert.deepEqual(styles.filter(item => !item.flags[MODULE].optionalPaladinFeature)
    .map(item => item.system.identifier).sort(), [...STYLES].sort());
  const packFiles = await readdir(spellPack);
  const spells = await Promise.all(packFiles.map(file => json(new URL(file, spellPack))));
  assert.ok(spells.filter(spell => spell.flags[MODULE].paladinSpell).length >= 45);
  assert.ok(spells.every(spell => spell.system.source.rules === "2014"));
  assert.ok(!JSON.stringify(spells).includes("Compendium.dnd5e."));
});

test("Find Steed uses five module-owned native summon profiles", async () => {
  const spell = await json(new URL("packs/_source/paladin-spells-2014/find-steed.json", root));
  const activity = Object.values(spell.system.activities).find(activity => activity.type === "summon");
  assert.equal(activity.profiles.length, 5);
  assert.deepEqual(spell.system.activation, { type: "minute", value: 10 });
  const actorRoot = new URL("packs/_source/paladin-steeds-2014/", root);
  const actors = await Promise.all((await readdir(actorRoot)).map(file => json(new URL(file, actorRoot))));
  const prefix = "Compendium.dnd-2014-automation.paladin-steeds-2014.Actor.";
  assert.ok(activity.profiles.every(profile => actors.some(actor => profile.uuid === prefix + actor._id)));
  assert.ok(actors.filter(actor => activity.profiles.some(profile => profile.uuid === prefix + actor._id))
    .every(actor => actor.system.abilities.int.value >= 6));
  for (const actor of actors) {
    for (const item of actor.items) {
      assert.equal(item._key, `!actors.items!${actor._id}.${item._id}`);
      for (const effect of item.effects ?? []) {
        assert.equal(effect._key, `!actors.items.effects!${actor._id}.${item._id}.${effect._id}`);
      }
    }
  }
});
