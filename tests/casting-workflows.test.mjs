import assert from "node:assert/strict";
import { test } from "node:test";

import { alignmentSide } from "../scripts/paladin/detect-alignment.mjs";
import { castingRequirements, registerCastingRequirements } from "../scripts/paladin/casting-components.mjs";
import { untargetedHit } from "../scripts/weapon-combat.mjs";
import { MODULE } from "../scripts/paladin/rules.mjs";

test("untargeted attacks hit with the kept natural die except a natural one", () => {
  const attack = { rolls: [{ d20: { total: 14 } }], system: { targets: [], evaluatedTargets: [] } };
  assert.equal(untargetedHit(attack), true);
  attack.rolls[0].d20.total = 1;
  assert.equal(untargetedHit(attack), false);
  attack.rolls[0].d20.total = 14;
  attack.system.targets = [{ token: "hidden" }];
  assert.equal(untargetedHit(attack), false);
});

test("detection recognizes alignment codes, Russian names and neutral alignment", () => {
  assert.equal(alignmentSide("ng"), "good");
  assert.equal(alignmentSide("хаотично-злой"), "evil");
  assert.equal(alignmentSide("Lawful Good"), "good");
  assert.equal(alignmentSide("true neutral"), undefined);
});

test("Ceremony uses a real silver component and honors silence and occupied hands", () => {
  const handlers = new Map();
  globalThis.Hooks = { on: (hook, fn) => handlers.set(hook, fn) };
  globalThis.game = { settings: { register() {}, get: (_scope, key) => key === "checkCastingComponents" } };
  registerCastingRequirements();
  const items = new Map();
  items[Symbol.iterator] = items.values;
  const item = { id: "ceremony", type: "spell", getFlag: () => undefined,
    system: { identifier: "ceremony", properties: new Set(["vocal", "somatic", "material"]),
      materials: { cost: 25, consumed: true, value: "Powdered silver worth 25 gp" } } };
  const actor = { isOwner: true, items, statuses: new Set(), itemTypes: { feat: [] } };
  const activity = { actor, item };
  assert.equal(castingRequirements(activity).errors[0].key, "CastMissingMaterial");
  const reagent = { id: "powder", name: "Powdered silver", getFlag: (_scope, key) => key === "spellComponent"
    ? { spells: ["ceremony"], value: 25 } : undefined,
    system: { identifier: "powdered-silver", quantity: 2, price: { value: 25, denomination: "gp" } } };
  items.set(reagent.id, reagent);
  assert.deepEqual(castingRequirements(activity).errors, []);
  const updates = { item: [], delete: [] };
  handlers.get("dnd5e.activityConsumption")(activity, { consume: true }, {}, updates);
  assert.deepEqual(updates.item, [{ _id: reagent.id, "system.quantity": 1 }]);
  actor.statuses.add("silenced");
  assert.equal(castingRequirements(activity).errors[0].key, "CastSilenced");
  actor.statuses.clear();
  items.set("sword", { type: "weapon", system: { identifier: "sword", equipped: true, quantity: 1 } });
  items.set("shield", { type: "equipment", system: { type: { value: "shield" }, equipped: true, quantity: 1 } });
  assert.equal(castingRequirements(activity).errors[0].key, "CastHands");
  assert.equal(MODULE, "dnd-2014-automation");
});
