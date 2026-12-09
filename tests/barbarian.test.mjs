import assert from "node:assert/strict";
import { test } from "node:test";
import { readdir, readFile } from "node:fs/promises";

import { shouldEndRage } from "../scripts/barbarian/rage.mjs";
import { stormScaling } from "../scripts/barbarian/paths.mjs";
import { surgeOptions } from "../scripts/barbarian/wild-magic.mjs";

test("the independent 2014 barbarian grants class features and nine official paths through level 20", async () => {
  const dir = new URL("../packs/_source/barbarian-2014/", import.meta.url);
  const items = await Promise.all((await readdir(dir)).map(async name => JSON.parse(await readFile(new URL(name, dir)))));
  const byId = new Map(items.map(item => [item._id, item]));
  const barbarian = items.find(item => item.type === "class");
  assert.equal(barbarian.system.hd.denomination, "d12");
  assert.equal(barbarian.system.source.rules, "2014");
  assert.equal(barbarian.system.advancement.find(a => a.type === "Subclass").level, 3);
  assert.deepEqual(barbarian.system.advancement.filter(a => a.type === "AbilityScoreImprovement").map(a => a.level), [4, 8, 12, 16, 19]);
  assert.ok(barbarian.system.advancement.some(a => a.type === "ItemGrant" && a.level === 20));
  const paths = items.filter(item => item.type === "subclass");
  assert.equal(paths.length, 9);
  assert.equal(new Set(paths.map(item => item.img)).size, 9);
  for (const item of paths) {
    assert.equal(item.system.classIdentifier, "barbarian");
    const levels = item.system.advancement.flatMap(a => a.type === "ItemChoice"
      ? Object.keys(a.configuration.choices).map(Number) : [a.level]);
    assert.ok(levels.includes(3) && levels.includes(14), item.name);
  }
  for (const item of items) {
    for (const step of item.system.advancement ?? []) {
      for (const entry of step.configuration.items ?? step.configuration.pool ?? []) {
        assert.match(entry.uuid, /^Compendium\.dnd-2014-automation\.barbarian-2014\.Item\./);
        assert.ok(byId.has(entry.uuid.split(".").at(-1)), entry.uuid);
      }
    }
  }
});

test("Rage ends on an inactive turn or unconsciousness, except that Persistent Rage survives inactivity", () => {
  const active = { active: true, persistent: false, unconscious: false };
  assert.equal(shouldEndRage({ ...active, participated: false }), true);
  assert.equal(shouldEndRage({ ...active, participated: true }), false);
  assert.equal(shouldEndRage({ ...active, participated: false, persistent: true }), false);
  assert.equal(shouldEndRage({ ...active, participated: true, persistent: true, unconscious: true }), true);
});

test("Storm Aura and Controlled Surge use the 2014 class milestones", () => {
  assert.deepEqual([3,5,10,15,20].map(level => stormScaling(level, "desert")), [2,3,4,5,6]);
  assert.deepEqual([3,5,10,15,20].map(level => stormScaling(level, "sea")), [1,1,2,3,4]);
  assert.deepEqual(surgeOptions(3), [3]);
  assert.deepEqual(surgeOptions(3, 5), [3,5]);
  assert.deepEqual(surgeOptions(2, 2), [1,2,3,4,5,6,7,8]);
});
