import assert from "node:assert/strict";
import { test } from "node:test";

import { MODULE } from "../scripts/paladin/rules.mjs";
import { registerVampireHooks, vampireRegeneration } from "../scripts/vampire-spawn.mjs";

function harness() {
  const events = new Map();
  function fire(name, ...args) {
    for (const callback of events.get(name) ?? []) callback(...args);
  }
  const gm = { id: "gm", isActiveGM: true };
  const globals = {
    game: { user: gm, users: { activeGM: gm }, time: { worldTime: 0 }, combats: {} },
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
    return {
      uuid: vampire ? "Actor.vampire" : "Actor.target", isOwner: true, statuses: new Set(),
      system: { attributes }, getFlag: (_scope, key) => flags.get(key),
      async setFlag(_scope, key, value) { flags.set(key, value); },
      async update(changes) {
        for (const [key, value] of Object.entries(changes)) {
          if (key.startsWith(`flags.${MODULE}.`)) flags.set(key.slice(`flags.${MODULE}.`.length), value);
          if (key.startsWith("system.attributes.hp.")) attributes.hp[key.split(".").at(-1)] = value;
        }
        attributes.hp.effectiveMax = attributes.hp.max + attributes.hp.tempmax;
      },
      async applyDamage(parts, options={}) {
        const amount = parts.reduce((total, part) => total + (part.type === "healing" ? -part.value : part.value), 0);
        const summary = Object.assign(parts.map(part => ({ ...part })), { amount });
        fire("dnd5e.calculateDamage", this, summary, options);
        const updates = { "system.attributes.hp.value": Math.max(0, attributes.hp.value - amount) };
        fire("dnd5e.preApplyDamage", this, amount, updates, options);
        await this.update(updates);
        fire("dnd5e.applyDamage", this, amount, options);
      }
    };
  }
  return {
    actor, fire, cleanup() { for (const key of Object.keys(globals)) delete globalThis[key]; }
  };
}

test("vampire regeneration caps at ten, requires surviving HP, and honors all suppression conditions", () => {
  const hp = { value: 75, max: 82 };
  assert.equal(vampireRegeneration(hp, {}), 7);
  assert.equal(vampireRegeneration({ ...hp, value: 1 }, {}), 10);
  assert.equal(vampireRegeneration({ ...hp, value: 0 }, {}), 0);
  for (const key of ["dead", "sunlight", "water", "suppressed"]) {
    assert.equal(vampireRegeneration(hp, { [key]: true }), 0);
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
  } finally {
    cleanup();
  }
});

test("a bite drains only necrotic damage after resistance and heals the vampire once", async () => {
  const { actor, fire, cleanup } = harness();
  try {
    const victim = actor();
    const vampire = actor({ vampire: true });
    const origin = { id: "damage-card", system: { origin: "attack-card" },
      getAssociatedActivity: () => ({ id: "Y3OF7ilrZH7nRDlp", actor: vampire }) };
    const options = { originatingMessage: origin };
    const parts = [{ type: "piercing", value: 5 }, { type: "necrotic", value: 3 }];
    const changes = { "system.attributes.hp.value": 32, "system.attributes.hp.tempmax": 0 };
    fire("dnd5e.calculateDamage", victim, parts, options);
    fire("dnd5e.preApplyDamage", victim, 8, changes, options);
    await victim.update(changes);
    fire("dnd5e.applyDamage", victim, 8, options);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(victim.system.attributes.hp.effectiveMax, 79);
    assert.equal(vampire.system.attributes.hp.value, 43);
    fire("dnd5e.calculateDamage", victim, parts, options);
    const repeated = {};
    fire("dnd5e.preApplyDamage", victim, 8, repeated, options);
    assert.deepEqual(repeated, {});
  } finally {
    cleanup();
  }
});
