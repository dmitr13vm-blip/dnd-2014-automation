import assert from "node:assert/strict";
import { test } from "node:test";

import { MODULE } from "../scripts/paladin/rules.mjs";
import { applyDamageWithChoices, registerLateReactions } from "../scripts/paladin/reactions.mjs";
import { registerHighLevelHooks } from "../scripts/paladin/high-level.mjs";

function harness() {
  const events = new Map();
  const user = { id: "player", active: true, isGM: false };
  let confirm = false;
  const settings = new Map();
  const globals = {
    game: { user, users: [user], time: { worldTime: 0 }, combats: {}, messages: [],
      i18n: { localize: key => key, format: key => key } },
    Hooks: {
      on(name, fn) { events.set(name, [...(events.get(name) ?? []), fn]); },
      onError(_scope, error) { throw error; }
    },
    foundry: { utils: { randomID: () => "twenty016" }, applications: { api: { DialogV2: {
      wait: async () => confirm ? new Map() : null
    } } } }
  };
  Object.assign(globalThis, globals);
  const fire = (name, ...args) => {
    for (const callback of events.get(name) ?? []) callback(...args);
  };
  registerLateReactions(() => true);
  registerHighLevelHooks(() => true);
  function actor(lvl=15) {
    const paladin = { uuid: "Actor.paladin", isOwner: true, statuses: new Set(), effects: [],
      classes: { paladin: { system: { levels: lvl } } },
      itemTypes: { feat: [], subclass: [{ system: { identifier: "oath-of-the-ancients", classIdentifier: "paladin" } }] },
      getFlag: (_scope, key) => settings.get(key), testUserPermission: () => true,
      system: { attributes: { hp: { value: 10, max: 30, effectiveMax: 30, temp: 0 } } },
      calculateDamage(parts) { return { amount: parts.reduce((total, part) => total + part.value, 0) }; },
      async applyDamage(parts, options) {
        const { amount } = this.calculateDamage(parts);
        const hp = this.system.attributes.hp;
        const changes = { "system.attributes.hp.value": Math.max(0, hp.value - amount) };
        fire("dnd5e.preApplyDamage", this, amount, changes, options);
        hp.value = changes["system.attributes.hp.value"];
      }
    };
    const feature = {
      isOwner: true, system: { identifier: "undying-sentinel", uses: { value: 1, spent: 0 } },
      getFlag: () => ({ key: "undying-sentinel", oath: "oath-of-the-ancients", level: 15 }),
      async update(changes) {
        this.system.uses.spent = changes["system.uses.spent"];
        this.system.uses.value = 1 - this.system.uses.spent;
      }
    };
    paladin.itemTypes.feat.push(feature);
    return { paladin, feature };
  }
  return { actor, fire, approve() { confirm = true; }, cleanup() {
    for (const key of Object.keys(globals)) delete globalThis[key];
  } };
}

test("Undying Sentinel remains optional and does not prevent massive damage", async () => {
  const setup = harness();
  try {
    const { paladin, feature } = setup.actor();
    const damage = value => [{ type: "slashing", value }];
    await applyDamageWithChoices(paladin, damage(12));
    assert.equal(paladin.system.attributes.hp.value, 0);
    assert.equal(feature.system.uses.value, 1);
    setup.approve();
    paladin.system.attributes.hp.value = 10;
    await applyDamageWithChoices(paladin, damage(40));
    assert.equal(paladin.system.attributes.hp.value, 0);
    assert.equal(feature.system.uses.value, 1);
    paladin.system.attributes.hp.value = 10;
    await applyDamageWithChoices(paladin, damage(12));
    assert.equal(paladin.system.attributes.hp.value, 1);
    assert.equal(feature.system.uses.value, 0);
  } finally { setup.cleanup(); }
});

test("Improved Divine Smite appends a radiant die only to an eligible weapon at level 11", () => {
  const { actor, fire, cleanup } = harness();
  try {
    const build = (level, identifier) => {
      const { paladin } = actor(level);
      const activity = {
        type: "attack", actor: paladin,
        item: { type: "weapon", system: { identifier, attackType: "melee" } }
      };
      const config = { subject: activity, attackMode: "oneHanded", rolls: [{ parts: ["1d8"] }] };
      fire("dnd5e.preRollDamageV2", config, {}, {});
      fire("dnd5e.preRollDamageV2", config, {}, {});
      return config.rolls;
    };
    assert.deepEqual(build(10, "longsword").flatMap(roll => roll.parts), ["1d8"]);
    assert.deepEqual(build(11, "unarmed-strike").flatMap(roll => roll.parts), ["1d8"]);
    const eligible = build(11, "longsword");
    assert.equal(eligible.length, 2);
    assert.equal(eligible[1].options.type, "radiant");
    assert.deepEqual(eligible[1].parts, ["1d8"]);
  } finally { cleanup(); }
});
