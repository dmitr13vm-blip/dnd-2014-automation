import assert from "node:assert/strict";
import { test } from "node:test";

import {
  MODULE, duelingApplies, greatWeaponApplies, healingCost, isHolySenseKind,
  isLayOnHandsTarget, paladinLevel, preparationLimit, rerollWeaponDice, smiteDice, spellSlots
} from "../scripts/paladin/rules.mjs";
import { updateWeaponDamage } from "../scripts/paladin/combat.mjs";
import { syncDefense } from "../scripts/paladin/defense.mjs";

const weapon = (type, options={}) => ({
  id: type, type: "weapon", system: {
    type: { value: type }, equipped: true, properties: new Set(), ...options
  }
});

test("Lay on Hands only spends whole pool points and excludes constructs and undead", () => {
  assert.equal(healingCost(0, 2, 10), 10);
  assert.equal(healingCost(4, 0, 4), 4);
  assert.equal(healingCost(4, 2, 14), null);
  assert.equal(healingCost(4, 2, 13), null);
  assert.equal(healingCost(0, 0, 10), null);
  assert.equal(healingCost(-2, 1, 10), null);
  assert.equal(healingCost(1.5, 0, 10), null);
  const actor = kind => ({ system: { attributes: { hp: {} }, details: { type: { value: kind } } } });
  assert.equal(isLayOnHandsTarget(actor("undead")), false);
  assert.equal(isLayOnHandsTarget(actor("construct")), false);
  assert.equal(isLayOnHandsTarget(actor("fiend")), true);
  assert.deepEqual(["undead", "construct", "celestial", "fiend", "fey"].filter(isHolySenseKind),
    ["undead", "celestial", "fiend"]);
});

test("Divine Smite caps radiant dice and uses pact slots when available", () => {
  const actor = { system: { spells: { spell1: { value: 0 }, spell2: { value: 1 }, pact: { level: 2, value: 1 } } } };
  assert.deepEqual(spellSlots(actor).map(({ key, level }) => [key, level]), [["spell2", 2], ["pact", 2]]);
  assert.equal(smiteDice(1, "humanoid"), 2);
  assert.equal(smiteDice(2, "fiend"), 4);
  assert.equal(smiteDice(4, "undead"), 6);
  assert.equal(smiteDice(9, "fey"), 5);
  assert.equal(smiteDice(9, "undead"), 6);
});

test("fighter multiclass levels do not inflate paladin spell preparation", () => {
  const actor = {
    classes: { paladin: { system: { levels: 5, source: { rules: "2014" } } }, fighter: { system: { levels: 7 } } },
    system: { abilities: { cha: { mod: 2 } } }
  };
  assert.equal(paladinLevel(actor), 5);
  assert.equal(preparationLimit(actor), 4);
  actor.system.abilities.cha.mod = -4;
  assert.equal(preparationLimit(actor), 1);
});

test("Dueling allows a shield, excludes a second weapon and does not apply to a two-handed grip", () => {
  const sword = weapon("martialM");
  const actor = { itemTypes: { weapon: [sword], equipment: [{ system: { equipped: true, type: { value: "shield" } } }] } };
  assert.equal(duelingApplies(actor, sword, "oneHanded"), true);
  assert.equal(duelingApplies(actor, sword, "twoHanded"), false);
  actor.itemTypes.weapon.push(weapon("simpleM"));
  assert.equal(duelingApplies(actor, sword, "oneHanded"), false);
});

test("Great Weapon Fighting adjusts only the weapon dice and only rerolls once", () => {
  const sword = weapon("martialM", { properties: new Set(["ver"]) });
  assert.equal(greatWeaponApplies(sword, "twoHanded", "mwak"), true);
  assert.equal(greatWeaponApplies(sword, "oneHanded", "mwak"), false);
  assert.equal(greatWeaponApplies(sword, "twoHanded", "rwak"), false);
  assert.equal(rerollWeaponDice("2d6 + 1d4"), "2d6ro<=2 + 1d4");
  assert.equal(rerollWeaponDice("1d10ro1"), "1d10ro1");

  const actor = { classes: { paladin: { system: { levels: 2 } } }, itemTypes: {
    feat: [{ flags: { [MODULE]: { paladinStyle: "great-weapon-fighting" } } }]
  }, effects: [] };
  const process = { subject: { actor, item: sword, getActionType: () => "mwak" }, attackMode: "twoHanded" };
  const base = { base: true, parts: ["1d10", "@mod"], data: {} };
  const rider = { parts: ["2d8"], data: {} };
  updateWeaponDamage(process, base);
  updateWeaponDamage(process, rider);
  assert.deepEqual(base.parts, ["1d10ro<=2", "@mod"]);
  assert.deepEqual(rider.parts, ["2d8"]);
});

test("Defense adds one editable native armor formula and removes it when the style is removed", async () => {
  const key = "system.attributes.ac.formulas";
  const flag = `flags.${MODULE}.defenseFormula`;
  const custom = { label: "Existing custom armor", formula: "17", armored: false, shielded: false };
  const tracked = new Map();
  const ac = { formulas: [custom] };
  const feat = {
    flags: { [MODULE]: { paladinStyle: "defense", nativeDefense: true } }, effects: [],
    getFlag(scope, entry) { return this.flags[scope]?.[entry]; }
  };
  const actor = {
    isOwner: true, system: { _source: { attributes: { ac } } }, itemTypes: { feat: [feat] },
    getFlag: (_scope, entry) => tracked.get(entry),
    async update(changes) {
      if (changes[key]) ac.formulas = changes[key];
      if (changes[flag]) tracked.set("defenseFormula", changes[flag]);
      if (`flags.${MODULE}.-=defenseFormula` in changes) tracked.delete("defenseFormula");
    }
  };
  globalThis.game = { i18n: { lang: "en" } };
  try {
    await syncDefense(actor);
    assert.deepEqual(ac.formulas.map(entry => entry.armored), [false, true]);
    assert.match(ac.formulas[1].formula, /clamped.dex \+ 1$/);
    ac.formulas[1].formula = "17 + 2";
    await syncDefense(actor);
    assert.equal(ac.formulas[1].formula, "17 + 2");
    actor.itemTypes.feat = [];
    await syncDefense(actor);
    assert.deepEqual(ac.formulas, [custom]);
  } finally {
    delete globalThis.game;
  }
});
