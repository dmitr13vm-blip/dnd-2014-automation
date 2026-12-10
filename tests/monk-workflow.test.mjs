import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { effectProfileKey, applyEffectProfile } from "../scripts/effect-profiles.mjs";
import { dedicatedCandidate, dedicatedWeapons, monkRule, standardWeapon } from "../scripts/monk/rules.mjs";
import { installMartialArts } from "../scripts/monk/strikes.mjs";
import { isRangedAttack } from "../scripts/paladin/smite.mjs";
import { MODULE, resolvedRule } from "../scripts/rule-config.mjs";
import { resolveWorkflowSave } from "../scripts/workflow-rules.mjs";

function packWeapon(key) {
  const { _id, type, system, flags } = JSON.parse(readFileSync(new URL(
    `../packs/_source/equipment-2014/${key}.json`, import.meta.url
  )));
  return { id: _id, type, system: { ...system, properties: new Set(system.properties), proficiencyMultiplier: 1 },
    getFlag: (scope, flag) => flags?.[scope]?.[flag] };
}

test("monk catalog lists standard weapons and dedication can use the actor's proficient variant", () => {
  const dagger = packWeapon("dagger");
  const variant = packWeapon("background-fallen-comrades-dagger");
  const shortbow = packWeapon("shortbow");
  assert.equal(monkRule(false, "extraCost", 1), 1);
  assert.equal(standardWeapon(dagger), true);
  assert.equal(standardWeapon(variant), false);
  assert.equal(dedicatedCandidate(variant), true);
  assert.equal(dedicatedCandidate(shortbow), true);
  shortbow.system.proficiencyMultiplier = 0;
  assert.equal(dedicatedCandidate(shortbow), false);
  dagger.system.properties.add("spc");
  assert.equal(dedicatedCandidate(dagger), false);
});

function monk(weapons, flags={}) {
  const feat = ["martial-arts", "dedicated-weapon", "path-of-the-kensei"].map(key => ({
    getFlag: (_module, flag) => flag === "monkFeature" ? key : undefined
  }));
  return {
    itemTypes: { weapon: weapons, feat, equipment: [] },
    system: { abilities: { str: { mod: 1 }, dex: { mod: 4 } } },
    getFlag: (_module, key) => flags[key]
  };
}

test("the dedication picker omits existing monk weapons and keeps eligible ranged and two-handed simple weapons", () => {
  const names = ["shortsword", "dagger", "quarterstaff", "dart", "greatclub", "shortbow", "longsword", "maul"];
  const weapons = names.map(packWeapon);
  const current = weapons.find(item => item.system.identifier === "longsword");
  const actor = monk(weapons, { monkDedicatedWeapon: current.id, kenseiWeapons: ["shortbow"] });
  assert.deepEqual(dedicatedWeapons(actor).map(item => item.system.identifier), ["dart", "greatclub"]);
});

test("Martial Arts extends the native attack configuration and keeps the selected ability for the roll", async () => {
  const oldConfig = globalThis.CONFIG;
  globalThis.CONFIG = { DND5E: { abilities: { str: { label: "Strength" }, dex: { label: "Dexterity" } } } };
  class NativeAttack {
    get availableAbilities() { return new Set(["str"]); }
    get ability() { return "str"; }
    _getAbilityOptions() { return [{ value: "str", label: "Strength" }]; }
    rollAttack(config) { return config.ability ?? "str"; }
  }
  class Attack extends NativeAttack {}
  try {
    const sword = packWeapon("longsword");
    const actor = monk([sword], { monkDedicatedWeapon: sword.id });
    installMartialArts(Attack, () => true);
    const attack = Object.assign(new Attack(), { actor, item: sword, attack: { ability: "", type: { classification: "weapon" } } });
    assert.deepEqual([...attack.availableAbilities], ["str", "dex"]);
    assert.deepEqual(attack._getAbilityOptions().map(option => option.value), ["dex", "str"]);
    assert.equal(attack.ability, "dex");
    assert.equal(await attack.rollAttack(), "dex");
    assert.equal(await attack.rollAttack({ ability: "str" }), "str");

    actor.itemTypes.equipment.push({ system: { equipped: true, type: { value: "shield" } } });
    assert.deepEqual([...attack.availableAbilities], ["str"]);
    assert.equal(await attack.rollAttack(), "str");
  } finally { globalThis.CONFIG = oldConfig; }
});

test("throwing a melee weapon stays a ranged attack even when only one native source records the mode", () => {
  const activity = { getActionType: () => "mwak" };
  for (const [message, roll] of [["oneHanded", "thrown"], ["thrown-offhand", undefined], [null, "ranged"]]) {
    assert.equal(isRangedAttack({ system: { mode: message }, rolls: [{ options: { attackMode: roll } }] }, activity), true);
  }
  assert.equal(isRangedAttack({ system: { mode: "oneHanded" }, rolls: [] }, activity), false);
});

test("saving throw parameters and zero ki costs are effective overrides", () => {
  globalThis.Roll = class {
    isDeterministic = true;
    constructor(formula, data) {
      assert.equal(formula, "10 + @prof");
      this.prof = data.prof;
    }
    evaluateSync() { return { total: 10 + this.prof }; }
  };
  const values = { "stunning-strike.saveAbility": "int", "stunning-strike.saveDC": "10 + @prof", "stunning-strike.kiCost": 0 };
  const actor = { getRollData: () => ({ prof: 3 }) };
  const item = { actor, getFlag: () => ({ values }) };
  assert.deepEqual(resolvedRule("stunning-strike", "kiCost", item), { value: 0, source: "Item" });
  assert.deepEqual(resolvedRule("stunning-strike", "kiCost", item, undefined, { inherit: true }), { value: 1, source: "Default" });
  assert.deepEqual(resolveWorkflowSave("stunning-strike", item, { ability: "con", dc: 15 }), { ability: "int", dc: 13, half: false });
  delete globalThis.Roll;
});

test("generated effect templates update native duration and statuses without copying target links", () => {
  let patch;
  const effect = { origin: "Actor.monk.Item.ki", updateSource: data => { patch = data; },
    flags: { [MODULE]: { monkEffect: { key: "patient-defense", source: "Actor.monk", turn: "old" } } } };
  const key = effectProfileKey(effect);
  assert.equal(key, "monkEffect:patient-defense");
  const item = { getFlag: () => ({ [key]: { duration: { value: 12, units: "seconds" }, statuses: ["prone"],
    start: { time: 1234 }, flags: { [MODULE]: { monkEffect: { source: "Actor.other" } } } } }) };
  applyEffectProfile(effect, item, key);
  assert.deepEqual(patch, { statuses: ["prone"], "duration.value": 12, "duration.units": "seconds" });
});
