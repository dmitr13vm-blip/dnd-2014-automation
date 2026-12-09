import assert from "node:assert/strict";
import { test } from "node:test";

import { MODULE } from "../scripts/paladin/rules.mjs";
import { canRegenerate, registerVampireHooks } from "../scripts/vampire-spawn.mjs";

function harness() {
  const events = new Map();
  function fire(name, ...args) {
    for (const callback of events.get(name) ?? []) if (callback(...args) === false) return false;
  }
  const gm = { id: "gm", isActiveGM: true, active: true };
  const globals = {
    game: { user: gm, users: { activeGM: gm }, time: { worldTime: 0 }, combats: {}, messages: new Map() },
    ChatMessage: { getSpeaker: () => ({}) },
    Hooks: {
      on(name, fn) { events.set(name, [...(events.get(name) ?? []), fn]); },
      onError(_scope, error) { throw error; }
    }
  };
  Object.assign(globalThis, globals);
  registerVampireHooks(() => true);
  function actor({ vampire=false, current=40, maximum=82 }={}) {
    const attributes = { hp: { value: current, max: maximum, effectiveMax: maximum, tempmax: 0 } };
    const flags = new Map(vampire ? [["testEnemy", "vampire-spawn"]] : []);
    const activity = (type, phase, value, damageType) => ({
      type, activation: { type: phase },
      async rollDamage() { return [{ options: { type: damageType }, total: value }]; }
    });
    const traits = vampire ? [
      { system: { identifier: "regeneration",
        activities: new Map([["pGwOWm6umxeSdbMO", activity("heal", "turnStart", 10, "healing")]]) } },
      { system: { identifier: "vampire-weaknesses", activities: new Map([
        ["3lO6XvaimPKCB5te", activity("damage", "turnStart", 20, "radiant")],
        ["zTY3HiiTYj5yJ7Io", activity("damage", "turnEnd", 20, "acid")]
      ]) } }
    ] : [];
    return {
      itemTypes: { feat: traits },
      uuid: vampire ? "Actor.vampire" : "Actor.target", isOwner: true, statuses: new Set(),
      system: { attributes }, getFlag: (_scope, key) => flags.get(key),
      async setFlag(_scope, key, value) { flags.set(key, value); },
      async toggleStatusEffect(status) { this.statuses.add(status); },
      async update(changes) {
        const biteDrains = {};
        for (const [key, value] of Object.entries(changes)) {
          if (key.startsWith(`flags.${MODULE}.biteDrains.`)) biteDrains[key.split(".").at(-1)] = value;
          if (key.startsWith(`flags.${MODULE}.`)) flags.set(key.slice(`flags.${MODULE}.`.length), value);
          if (key.startsWith("system.attributes.hp.")) attributes.hp[key.split(".").at(-1)] = value;
        }
        attributes.hp.effectiveMax = Math.max(0, attributes.hp.max + attributes.hp.tempmax);
        fire("updateActor", this, { flags: { [MODULE]: { biteDrains } } }, {}, game.user.id);
      },
      async applyDamage(parts, options={}) {
        const amount = parts.reduce((total, part) => total + (part.type === "healing" ? -part.value : part.value), 0);
        const summary = Object.assign(parts.map(part => ({ ...part })), { amount });
        fire("dnd5e.calculateDamage", this, summary, options);
        const updates = { "system.attributes.hp.value": Math.max(0, attributes.hp.value - amount) };
        if (fire("dnd5e.preApplyDamage", this, amount, updates, options) === false) return;
        await this.update(updates);
        fire("dnd5e.applyDamage", this, amount, options);
      }
    };
  }
  return {
    actor, fire, cleanup() { for (const key of Object.keys(globals)) delete globalThis[key]; }
  };
}

test("vampire regeneration requires surviving HP, missing hit points, and no suppression", () => {
  const hp = { value: 75, max: 82 };
  assert.equal(canRegenerate(hp, {}), true);
  assert.equal(canRegenerate({ ...hp, value: 82 }, {}), false);
  assert.equal(canRegenerate({ ...hp, value: 0 }, {}), false);
  for (const key of ["dead", "sunlight", "water", "suppressed"]) {
    assert.equal(canRegenerate(hp, { [key]: true }), false);
  }
});

test("radiant damage disables only the next regeneration and scene areas apply their damage at the correct phase", async () => {
  const { actor, fire, cleanup } = harness();
  try {
    const vampire = actor({ vampire: true });
    const scene = { regions: [] };
    const token = { parent: scene, elevation: 0, getCenterPoint: () => ({ x: 50, y: 50 }) };
    const combatant = { id: "spawn", actor: vampire, token };
    const combat = { id: "combat", combatants: new Map([[combatant.id, combatant]]) };
    game.combats.active = combat;
    const hp = vampire.system.attributes.hp;
    const start = round => ({ round, combatantId: combatant.id });
    async function change(previous, current) {
      fire("combatTurnChange", combat, previous, current);
      await new Promise(resolve => setImmediate(resolve));
    }
    await vampire.applyDamage([{ type: "radiant", value: 5 }]);
    await change(null, start(1));
    assert.equal(hp.value, 35);
    await change(start(1), start(2));
    assert.equal(hp.value, 45);
    await change(start(1), start(2));
    assert.equal(hp.value, 45);
    scene.regions = [{ name: "[sunlight]", testPoint: () => true }];
    await change(start(2), start(3));
    assert.equal(hp.value, 25);
    scene.regions = [{ name: "[running-water]", testPoint: () => true }];
    await change(start(3), { round: 3, combatantId: "other" });
    assert.equal(hp.value, 5);
    scene.regions = [{ name: "[sunlight]", testPoint: () => true }];
    const weaknesses = vampire.itemTypes.feat[1].system.activities;
    const sun = weaknesses.get("3lO6XvaimPKCB5te");
    sun.rollDamage = async () => [{ options: { type: "fire" }, total: 3 }];
    await change(null, start(4));
    assert.equal(hp.value, 2);
    weaknesses.delete("3lO6XvaimPKCB5te");
    await change(null, start(5));
    assert.equal(hp.value, 2);
  } finally {
    cleanup();
  }
});

test("each bite from the same chat action drains final necrotic damage and heals the vampire once", async () => {
  const { actor, fire, cleanup } = harness();
  try {
    const victim = actor();
    const vampire = actor({ vampire: true });
    const root = { id: "usage-card", getAssociatedActivity: () => ({ id: "Y3OF7ilrZH7nRDlp", actor: vampire }) };
    function roll(id) {
      const card = { type: "damage", id, system: { origin: root }, getOriginatingMessage: () => root };
      game.messages.set(id, card);
      return { originatingMessage: card };
    }
    const parts = [{ type: "piercing", value: 5 }, { type: "necrotic", value: 3 }];
    const first = roll("damage1");
    const second = roll("damage2");
    await victim.applyDamage(parts, first);
    await victim.applyDamage(parts, second);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(victim.system.attributes.hp.effectiveMax, 76);
    assert.equal(victim.system.attributes.hp.value, 24);
    assert.equal(vampire.system.attributes.hp.value, 46);

    await victim.applyDamage(parts, first);
    assert.equal(victim.system.attributes.hp.effectiveMax, 76);
    assert.equal(victim.system.attributes.hp.value, 24);
    assert.equal(vampire.system.attributes.hp.value, 46);

    const short = { updateData: {}, deltas: { hitPoints: 0 } };
    fire("dnd5e.preRestCompleted", victim, short, { type: "short" });
    assert.deepEqual(short.updateData, {});
    const long = { updateData: { "system.attributes.hp.value": 76 }, deltas: { hitPoints: 52 } };
    fire("dnd5e.preRestCompleted", victim, long, { type: "long", recoverTempMax: false });
    await victim.update(long.updateData);
    assert.equal(victim.system.attributes.hp.effectiveMax, 82);
    assert.equal(victim.system.attributes.hp.value, 82);
    assert.equal(victim.getFlag(MODULE, "biteReduction"), 0);

    await victim.applyDamage([{ type: "necrotic", value: 82 }], roll("lethal"));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(victim.system.attributes.hp.effectiveMax, 0);
    assert.equal(victim.statuses.has("dead"), true);
    assert.equal(vampire.system.attributes.hp.value, 82);
  } finally {
    cleanup();
  }
});
