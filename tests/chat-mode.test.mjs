import assert from "node:assert/strict";
import { test } from "node:test";

import { inheritedRollMode, registerChatModeCompatibility } from "../scripts/chat-mode.mjs";

test("usage cards and raw rolls normalize legacy and invalid Foundry 14 chat modes", async () => {
  const hooks = new Map();
  const modes = { public: {}, gm: {}, blind: {}, self: {}, ic: {}, custom: {} };
  let mode = "gmroll";
  const updated = [];
  globalThis.CONFIG = { ChatMessage: { modes } };
  globalThis.game = {
    settings: {
      get(scope, key) {
        assert.equal(`${scope}.${key}`, "core.messageMode");
        return mode;
      },
      async set(scope, key, value) {
        assert.equal(`${scope}.${key}`, "core.messageMode");
        updated.push(value);
        mode = value;
      }
    }
  };
  globalThis.Hooks = { on: (hook, fn) => hooks.set(hook, fn), once: (hook, fn) => hooks.set(hook, fn) };
  try {
    registerChatModeCompatibility();
    const createUsageCard = rollMode => {
      const message = { rollMode };
      hooks.get("dnd5e.preCreateUsageMessage")({}, message);
      assert.ok(Object.hasOwn(modes, message.rollMode));
      return message.rollMode;
    };
    assert.equal(createUsageCard("gmroll"), "gm");
    assert.equal(createUsageCard("blindroll"), "blind");
    assert.equal(createUsageCard("custom"), "custom");
    const roll = {};
    hooks.get("dnd5e.preRoll")({}, {}, roll);
    assert.equal(roll.rollMode, "gm");

    hooks.get("ready")();
    assert.deepEqual(updated, ["gm"]);
    mode = "unknown";
    assert.equal(createUsageCard(mode), "self");
    assert.equal(createUsageCard(undefined), "self");
    mode = "public";
    hooks.get("ready")();
    assert.deepEqual(updated, ["gm"]);
    const configuredByFoundry = {};
    hooks.get("dnd5e.preRoll")({}, {}, configuredByFoundry);
    assert.deepEqual(configuredByFoundry, {});
  } finally {
    for (const key of ["CONFIG", "game", "Hooks"]) delete globalThis[key];
  }
});

test("weapon damage and smites inherit Foundry 14's public, self, GM, and blind modes", () => {
  const author = { id: "player" };
  assert.equal(inheritedRollMode({ author }), "public");
  assert.equal(inheritedRollMode({ author, whisper: ["player"] }), "self");
  assert.equal(inheritedRollMode({ author, whisper: ["gm"] }), "gm");
  assert.equal(inheritedRollMode({ author, whisper: ["gm"], blind: true }), "blind");
});
