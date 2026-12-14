import assert from "node:assert/strict";
import test from "node:test";

import { asSubject, executeWorkflow } from "../scripts/workflows/engine.mjs";
import { newStep, newWorkflow, normalizeProgram, STUDIO_SETTING } from "../scripts/workflows/schema.mjs";
import { abilityProgram, hasReplacement, writeProgram } from "../scripts/workflows/store.mjs";
import { automationEnabled, MODULE } from "../scripts/rule-config.mjs";

const step = (type, options={}) => ({ ...newStep(type), ...options });
const workflow = (event, steps) => ({ ...newWorkflow("example", event), steps });
const program = rule => ({ version: 1, policy: "replace", workflows: [rule] });

test("validates the stored graph and rejects incompatible nodes and unsafe paths", () => {
  const valid = program(workflow("beforeDamage", [
    step("reduceDamage", { formula: "1d10 + @abilities.dex.mod" })
  ]));
  assert.deepEqual(normalizeProgram(valid), { program: valid, errors: [] });
  assert.equal(normalizeProgram(program(workflow("manual", valid.workflows[0].steps))).program, null);
  const unsafe = step("effect", { changes: [{ key: "system.__proto__.actor", mode: "add", value: "1" }] });
  assert.deepEqual(normalizeProgram(program(workflow("manual", [unsafe]))).errors, ["workflows.1.steps.1.changes.1.key"]);
});

test("one ability can choose a damage type, then branch separately for each saving throw", async () => {
  const actor = { getRollData: () => ({ prof: 3 }), system: {}, statuses: [] };
  const makeSubject = (id, total) => asSubject({ id, total, system: { attributes: { hp: { value: 30 } } } });
  const targets = [makeSubject("first", 12), makeSubject("second", 20)];
  const rule = workflow("manual", [
    step("choice", { options: [{ label: "Fire", value: "fire" }, { label: "Cold", value: "cold" }], as: "element" }),
    step("each", { steps: [
      step("save", { ability: "int", dc: "@prof", as: "result" }),
      step("if", { left: "@vars.result.failed", operator: "truthy",
        then: [step("damage", { damageType: "@vars.element" })],
        otherwise: [step("effect", { statuses: ["prone"] })] })
    ] })
  ]);
  assert.ok(normalizeProgram(program(rule)).program);
  const applied = [];
  const services = {
    choice: async () => "cold",
    evaluate: async (_formula, data) => data.prof + 10,
    save: async (_state, target, save, dc) => {
      assert.equal(save.ability, "int");
      assert.equal(dc, 13);
      return target.actor.total;
    },
    damage: async (_state, subject, damage) => { applied.push([subject.actor.id, damage.damageType]); },
    effect: async (_state, subject, effect) => { applied.push([subject.actor.id, ...effect.statuses]); }
  };
  await executeWorkflow({ actor }, rule, { targets }, services);
  assert.deepEqual(applied, [["first", "cold"], ["second", "prone"]]);
});

test("replacement is bound to the item and can switch from a reaction to manual use and restore", async () => {
  let world = {};
  globalThis.game = {
    user: { isGM: true },
    settings: { settings: new Map([[`${MODULE}.${STUDIO_SETTING}`, true]]),
      get: (_module, key) => key === STUDIO_SETTING ? world : {},
      set: async (_module, _key, value) => { world = value; } }
  };
  const item = { uuid: "Actor.example.Item.feat", documentName: "Item", isOwner: true };
  const sibling = { ...item, uuid: "Actor.example.Item.other" };
  assert.equal(automationEnabled("monk", item), true);
  for (const draft of [[], [workflow("manual", [])], [{ ...workflow("manual", [step("heal")]), enabled: false }]]) {
    await writeProgram(item, { version: 1, policy: "replace", workflows: draft });
    assert.equal(hasReplacement(item), false);
    assert.equal(automationEnabled("monk", item), true);
  }
  await writeProgram(item, program(workflow("beforeDamage", [step("reduceDamage")])));
  assert.equal(hasReplacement(item), true);
  assert.equal(automationEnabled("monk", item), false);
  assert.equal(automationEnabled("monk", sibling), true);

  const changed = program(workflow("manual", [step("heal")]));
  globalThis.game.user.isGM = false;
  await writeProgram(item, changed);
  assert.equal(abilityProgram(item).workflows[0].event, "beforeDamage");
  globalThis.game.user.isGM = true;
  await writeProgram(item, changed);
  assert.equal(abilityProgram(item).workflows[0].steps[0].type, "heal");
  await writeProgram(item, null);
  assert.equal(automationEnabled("monk", item), true);
  delete globalThis.game;
});

test("preview follows save branches without posting rolls, spending slots or modifying targets", async () => {
  const { previewRule } = await import("../scripts/workflows/preview.mjs");
  const actor = { name: "Caster", getRollData: () => ({}), system: {}, statuses: [] };
  const target = { actor: { ...actor, name: "Target" } };
  const rule = workflow("manual", [
    step("spend", { resource: "slot", slot: "spell1" }),
    step("save", { ability: "wis", dc: "12", as: "check" }),
    step("if", { left: "@vars.check.failed", operator: "truthy",
      then: [step("damage", { formula: "9", damageType: "fire" }), step("effect", { name: "Burn" })],
      otherwise: [step("message", { message: "Saved" })] })
  ]);
  globalThis.CONFIG = { DND5E: { damageTypes: { fire: { label: "Fire" } } } };
  globalThis.Roll = class {
    constructor(formula) { this.isDeterministic = true; this.total = Number(formula); }
    async evaluate() { return this; }
    async toMessage() { assert.fail("Posted a roll"); }
  };
  try {
    const preview = async total => (await previewRule({ actor }, rule, { targets: [target], event: {} }, total)).join(" ");
    const failed = await preview(11);
    assert.match(failed, /spell1.*Target.*9.*Fire.*Burn/);
    assert.doesNotMatch(failed, /Saved/);
    const success = await preview(12);
    assert.match(success, /Saved/);
    assert.doesNotMatch(success, /Burn/);
  } finally { delete globalThis.Roll; delete globalThis.CONFIG; }
});

test("inapplicable reduction cannot unlock a later step using remaining damage", async () => {
  const actor = { getRollData: () => ({}), system: {}, statuses: [] };
  const result = await executeWorkflow({ actor }, workflow("beforeDamage", [
    step("reduceDamage", { damageType: "fire", formula: "10" }),
    step("if", { left: "@event.remaining", operator: "lte", right: "2",
      then: [step("reduceDamage", { damageType: "cold", formula: "2" })] })
  ]), { event: { amount: 12, remaining: 12, damageTypes: ["cold"] } }, { evaluate: async formula => Number(formula) });
  assert.deepEqual(result.reductions, []);
});
