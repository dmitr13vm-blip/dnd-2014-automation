import assert from "node:assert/strict";
import { test } from "node:test";

import { alignmentSide, beginDetection, registerDetection } from "../scripts/paladin/detect-alignment.mjs";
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

test("detection privately reports only yes or no and updates only when that answer changes", async t => {
  const scene = { tokens: [], grid: { isGridless: true, units: "ft", measurePath: ([a, b]) => ({ distance: Math.abs(a.x - b.x) }) } };
  const token = (uuid, x, details) => ({
    uuid, x, y: 0, parent: scene, actor: { system: { details }, effects: new Map() },
    getSize: () => ({ width: 0, height: 0 }),
    getCenterPoint() { return { x: this.x, y: this.y }; }
  });
  const source = token("source", 0, {});
  const enemy = token("secret", 15, { type: { value: "undead" }, alignment: "evil" });
  scene.tokens.push(source, enemy);
  let detection;
  source.actor.effects[Symbol.iterator] = source.actor.effects.values;
  source.actor.effects.set("concentration", {
    uuid: "concentration", isOwner: true, setFlag: async (_scope, _key, value) => { detection = value; },
    getFlag: () => detection
  });
  const notices = [];
  const hooks = new Map();
  globalThis.Hooks = { on: (hook, fn) => hooks.set(hook, fn) };
  globalThis.game = { i18n: { lang: "ru" }, user: { isActiveGM: true },
    users: [{ id: "gm", isGM: true }, { id: "caster" }, { id: "observer" }] };
  globalThis.ChatMessage = { getSpeaker: () => ({}), create: async notice => notices.push(notice) };
  globalThis.fromUuidSync = uuid => uuid === source.uuid ? source : undefined;
  t.after(() => {
    for (const key of ["Hooks", "game", "ChatMessage", "fromUuidSync"]) delete globalThis[key];
  });
  registerDetection(() => true);
  await beginDetection({ actor: source.actor, item: { uuid: "item" } },
    { author: { id: "caster" }, getAssociatedToken: () => source }, "concentration");
  assert.equal(notices[0].content, "<p><strong>Обнаружение зла и добра</strong></p><p>Да</p>");
  assert.deepEqual(notices[0].whisper, ["gm", "caster"]);
  const move = async x => {
    enemy.x = x;
    hooks.get("moveToken")(enemy);
    await new Promise(resolve => setImmediate(resolve));
  };
  await move(-15);
  assert.equal(notices.length, 1);
  await move(40);
  assert.deepEqual(notices.slice(1).map(notice => notice.content), ["<p><strong>Обнаружение зла и добра</strong></p><p>Нет</p>"]);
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
