import assert from "node:assert/strict";
import test from "node:test";

import { confirmRule, registerMovementRule } from "../scripts/paladin/foundry.mjs";
import { automationEnabled, normalizeRuleValue, requirementMode, ruleValue } from "../scripts/rule-config.mjs";

function document(overrides, actor) {
  return { actor, getFlag: () => overrides };
}

test("rule overrides inherit from item, actor, world, native activity and default in order", () => {
  const values = { "warding-bond.transfer": 80 };
  globalThis.game = { settings: { get: (_module, key) => key === "automationRules" ? { values } : "strict" } };
  const actor = document({ values: { "warding-bond.transfer": 50 } });
  assert.equal(ruleValue("warding-bond", "transfer", document({ values: { "warding-bond.transfer": 0 } }, actor)), 0);
  assert.equal(ruleValue("warding-bond", "transfer", document({}, actor)), 50);
  assert.equal(ruleValue("warding-bond", "transfer"), 80);
  assert.equal(ruleValue("lay-on-hands", "distance", undefined, 7), 7);
  assert.equal(ruleValue("warding-bond", "distance"), 60);
  assert.equal(ruleValue("vampire", "requireInvitation", document({ values: { "vampire.requireInvitation": false } })), false);
  assert.equal(normalizeRuleValue({ type: "number", min: 0, max: 100 }, "Infinity"), undefined);
  assert.equal(normalizeRuleValue({ type: "number", min: 0, max: 100 }, null), undefined);
});

test("strict and effects resolve immediately and warn mode respects the explicit answer", async () => {
  let warnings = 0;
  let dialogs = 0;
  let proceed = false;
  globalThis.game = {
    settings: { get: (_module, key) => key === "automationRules" ? { sections: { weapons: false } } : "warn" },
    i18n: { lang: "en", localize: key => key, format: key => key }
  };
  globalThis.ui = { notifications: { warn() { warnings++; } } };
  globalThis.foundry = { applications: { api: { DialogV2: { confirm: async () => { dialogs++; return proceed; } } } } };
  assert.equal(requirementMode(document({}, document({ mode: "strict" }))), "strict");
  assert.equal(await confirmRule(false, "WrongLevel", null, document({ mode: "strict" })), false);
  assert.equal(await confirmRule(false, "WrongLevel", null, document({ mode: "effects" })), true);
  assert.equal(await confirmRule(false, "WrongLevel"), false);
  proceed = true;
  assert.equal(await confirmRule(false, "WrongLevel"), true);
  assert.equal(await confirmRule(true, "WrongLevel"), true);
  assert.deepEqual({ warnings, dialogs }, { warnings: 1, dialogs: 2 });
  assert.equal(automationEnabled("weapons"), false);
  assert.equal(automationEnabled("spells", document({}, document({ enabled: false }))), false);
  assert.equal(automationEnabled("spells", document({ enabled: true })), true);

  const fire = new Map();
  globalThis.Hooks = { once: (name, callback) => fire.set(name, callback) };
  class Token {
    async _preUpdateMovement() { return this.canMove; }
  }
  globalThis.CONFIG = { Token: { documentClass: Token } };
  registerMovementRule(() => true, token => ({ key: "WrongLevel", document: token.rule }));
  fire.get("setup")();
  const token = new Token();
  token.canMove = false;
  assert.equal(await token._preUpdateMovement({}, {}), false);
  assert.equal(dialogs, 2);
  token.canMove = true;
  token.rule = document({ mode: "strict" });
  assert.equal(await token._preUpdateMovement({}, {}), false);
  token.rule = document({ mode: "warn" });
  assert.equal(await token._preUpdateMovement({}, {}), true);
  token.rule = document({ mode: "effects" });
  assert.equal(await token._preUpdateMovement({}, {}), true);
  assert.equal(dialogs, 3);
});
