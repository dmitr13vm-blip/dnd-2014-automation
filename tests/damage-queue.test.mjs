import assert from "node:assert/strict";
import test from "node:test";

import { deferDamage, queueDamage, reduceIncoming, rememberDamage, resistPart, transferDamage, afterDamage } from "../scripts/damage.mjs";
import { registerReactions } from "../scripts/monk/reactions.mjs";
import { registerWorkflowRuntime } from "../scripts/workflows/runtime.mjs";
import { newWorkflow, newStep, STUDIO_SETTING } from "../scripts/workflows/schema.mjs";

const hooks = new Map();
const on = (name, fn) => hooks.set(name, [...(hooks.get(name) ?? []), fn]);
const fire = (name, ...args) => !(hooks.get(name) ?? []).some(fn => fn(...args) === false);
const gm = { id: "gm", isGM: true, isActiveGM: true, active: true };
const users = Object.assign([gm], { activeGM: gm });
const scene = { tokens: [] };
const tick = () => new Promise(resolve => setImmediate(resolve));
const source = { getOriginatingMessage: () => ({ type: "attack", getAssociatedActivity: () => ({ getActionType: () => "rwak" }) }) };
const hit = (actor, value) => actor.applyDamage([{ type: "piercing", value }], { originatingMessage: source });
let library = {};
const messages = [];

// Mirror the synchronous, cancellable 6.1.2 hooks around an asynchronous update.
class Actor {
  constructor(id, resistance=false) {
    Object.assign(this, {
      id, uuid: "Actor." + id, documentName: "Actor", isOwner: true, isToken: true,
      statuses: new Set(), effects: [], items: [], flags: {}, resistance, applied: [],
      system: { attributes: { hp: { value: 40, max: 40, temp: 0 } }, scale: {} }
    });
    this.token = { actor: this, id, parent: scene, uuid: "Token." + id };
    scene.tokens.push(this.token);
    this.itemTypes = { feat: [{ name: "Deflect Missiles", actor: this, system: { identifier: "deflect-missiles" },
      getFlag: (_, key) => key === "monkFeature" ? "deflect-missiles" : undefined }] };
  }
  getRollData() { return {}; }
  getFlag(_, key) { return this.flags[key]; }
  async setFlag(_, key, value) { this.flags[key] = value; }
  calculateDamage(raw, options) {
    const parts = raw.map(part => ({ ...part }));
    fire("dnd5e.preCalculateDamage", this, parts, options);
    for (const part of parts) {
      part.value *= options.multiplier ?? 1;
      if (this.resistance) part.value = Math.floor(part.value / 2);
    }
    parts.amount = parts.reduce((sum, part) => sum + part.value, 0);
    fire("dnd5e.calculateDamage", this, parts, options);
    return parts;
  }
  async applyDamage(raw, options) {
    const { amount } = this.calculateDamage(raw, options);
    const hp = this.system.attributes.hp;
    const changes = { "system.attributes.hp.value": Math.max(0, hp.value - amount) };
    if (!fire("dnd5e.preApplyDamage", this, amount, changes, options)) return this;
    await tick();
    this.applied.push(amount);
    hp.value = changes["system.attributes.hp.value"];
    fire("dnd5e.applyDamage", this, amount, options);
    return this;
  }
}

Object.assign(globalThis, {
  Hooks: { on, once: on, onError: (_, error) => { throw error; } },
  game: { user: gm, users, time: { worldTime: 0 }, combats: {}, messages: [], i18n: { lang: "en" },
    settings: { register() {}, settings: new Set(["dnd-2014-automation." + STUDIO_SETTING]),
      get: (_, key) => key === STUDIO_SETTING ? library : undefined } },
  ChatMessage: { getSpeaker: () => ({}), create: async data => messages.push(data) },
  CONFIG: { Dice: { BasicRoll: { getMessageMode: () => "public" } }, Actor: { documentClass: Actor }, DND5E: { damageTypes: { piercing: {} } } },
  foundry: { utils: { randomID: () => "example" }, applications: { api: { DialogV2: {} } } },
  Roll: class {
    constructor(formula) { this.total = Number(formula) || 6; }
    async evaluate() { return this; }
    async toMessage() {}
  }
});
registerWorkflowRuntime(() => true);
registerReactions(() => true);
fire("setup");

test("two simultaneous hits wait for separate choices, other actors continue", { timeout: 2000 }, async () => {
  const monk = new Actor("one"), other = new Actor("two");
  other.itemTypes.feat = [];
  let release, prompts = 0;
  foundry.applications.api.DialogV2.wait = async () => {
    if (++prompts === 1) await new Promise(resolve => { release = resolve; });
    return null;
  };
  const first = hit(monk, 11), second = hit(monk, 7);
  await tick();
  await hit(other, 3);
  assert.deepEqual(other.applied, [3]);
  assert.deepEqual(monk.applied, []);
  release();
  assert.equal(await first, monk);
  await second;
  assert.equal(prompts, 2);
  assert.deepEqual(monk.applied, [11, 7]);
  assert.equal(monk.system.attributes.hp.value, 22);
});

test("6 deflection before resistance leaves 7 of 20 and uses the reaction just once", async () => {
  const monk = new Actor("three", true);
  let prompts = 0;
  foundry.applications.api.DialogV2.wait = async () => { prompts++; return { get: () => true }; };
  await Promise.all([hit(monk, 20), hit(monk, 10)]);
  assert.deepEqual(monk.applied, [7, 5]);
  assert.equal(prompts, 1);
});

test("a failed defence does not poison the queue and nested defences finish in order", async () => {
  const actor = new Actor("four");
  const order = [];
  const first = queueDamage(actor, {}, async options => {
    deferDamage(actor, options, async () => { throw new Error("cancelled"); });
  });
  const second = queueDamage(actor, {}, async options => {
    deferDamage(actor, options, () => queueDamage(actor, options, async next => {
      order.push(1);
      deferDamage(actor, next, async () => { await tick(); order.push(2); });
    }));
  });
  await assert.rejects(first, /cancelled/);
  await second;
  assert.deepEqual(order, [1, 2]);
});

test("typed reductions skip immunity, temporary HP and unrelated parts, and respect the save multiplier", async () => {
  const actor = new Actor("five");
  const raw = [{ type: "cold", value: 20 }, { type: "temphp", value: 5 }, { type: "fire", value: 12 },
    { type: "piercing", value: 8 }];
  await queueDamage(actor, { multiplier: 0.5 }, async options => {
    rememberDamage([{ active: { type: { immunity: true } } }], options);
    const result = reduceIncoming(raw, options, 9, ["fire", "cold"]);
    assert.equal(result.used, 6);
    assert.deepEqual(result.parts.map(part => part.value), [20, 5, 0, 8]);
    assert.deepEqual(raw.map(part => part.value), [20, 5, 12, 8]);
  });
});

test("a workflow sees only the actual damage remaining and runs once across a deferred defence", async () => {
  const actor = new Actor("six");
  const item = { uuid: "Actor.six.Item.custom", documentName: "Item", isOwner: true, actor, name: "Ward" };
  actor.items.push(item);
  const reduce = { ...newStep("reduceDamage"), damageType: "fire", formula: "10" };
  const report = { ...newStep("message"), message: "Damage {@event.remaining}" };
  library = { [item.uuid]: { version: 1, policy: "append", workflows: [
    { ...newWorkflow("ward", "beforeDamage"), steps: [reduce, reduce, report] },
    { ...newWorkflow("second", "beforeDamage"), steps: [reduce, report] },
    { ...newWorkflow("after", "damageTaken"), steps: [report] }
  ] } };
  foundry.applications.api.DialogV2.wait = async () => null;
  await actor.applyDamage([{ type: "fire", value: 3 }, { type: "piercing", value: 12 }], { originatingMessage: source });
  assert.deepEqual(actor.applied, [12]);
  assert.equal(messages.length, 3);
  for (const message of messages) assert.match(message.content, /Damage 12/);
});

test("resistance from two auras or an existing native or special resistance does not stack", () => {
  for (const active of [{ type: { resistance: true } }, { special: { physical: { resistance: true } } }]) {
    const part = { value: 7, type: "piercing", active };
    const summary = { amount: 7 };
    resistPart(summary, part);
    assert.equal(summary.amount, 7);
  }
  const part = { value: 14, type: "fire", active: { type: { vulnerability: true }, multiplier: 2 } };
  const summary = { amount: 14 };
  resistPart(summary, part);
  resistPart(summary, part);
  assert.equal(summary.amount, 6);
  assert.equal(part.active.multiplier, 1);
});

test("two actors taking each other's hit finish without deadlock", { timeout: 2000 }, async () => {
  const one = new Actor("guard1"), two = new Actor("guard2");
  await Promise.all([[one, two, 8], [two, one, 11]].map(([from, to, value]) =>
    queueDamage(from, {}, options => transferDamage(options, to, [{ type: "fire", value }], {}))));
  assert.deepEqual(one.applied, [11]);
  assert.deepEqual(two.applied, [8]);
});

test("post-hit decisions are queued rather than discarded", async () => {
  const actor = new Actor("seven");
  const order = [];
  afterDamage(actor, "retort", async () => { await tick(); order.push(1); });
  await new Promise(resolve => afterDamage(actor, "retort", () => { order.push(2); resolve(); }));
  assert.deepEqual(order, [1, 2]);
});

test("the GM routes Stone's Endurance to its active owner and commits the chosen defence once", { timeout: 2000 }, async () => {
  const { registerSpeciesTraits } = await import("../scripts/species/traits.mjs");
  const { registerDecisions } = await import("../scripts/paladin/decisions.mjs");
  registerSpeciesTraits(() => true);
  registerDecisions(() => true);
  users.get = id => users.find(user => user.id === id);
  const actor = new Actor("goliath", true);
  const player = { id: "owner", active: true, character: actor };
  users.push(player);
  actor.testUserPermission = user => user === player;
  let spent = 0;
  actor.itemTypes.feat = [{ actor, name: "Stone's Endurance", isOwner: true,
    system: { identifier: "stone-s-endurance", uses: { value: 1, spent: 0 } },
    getFlag: (_, key) => ({ speciesFamily: "goliath", speciesTrait: "stone-s-endurance" })[key],
    update: async data => { spent = data["system.uses.spent"]; } }];
  foundry.applications.api.DialogV2.wait = () => assert.fail("GM should not be prompted");
  const pending = hit(actor, 20);
  await tick();
  const card = messages.at(-1);
  const request = card.flags["dnd-2014-automation"].optionalPaladinRequest;
  const reply = { author: player, getFlag: (_, key) => key === "optionalPaladinReply" ? { id: request.id, choice: "yes" } : null };
  fire("createChatMessage", reply, {}, player.id);
  await pending;
  assert.deepEqual(card.whisper, [player.id]);
  assert.equal(request.action, "species-defend");
  assert.equal(spent, 1);
  assert.deepEqual(actor.applied, [7]);
});
