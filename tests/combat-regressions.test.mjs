import assert from "node:assert/strict";
import test from "node:test";

import { entersArea, registerAreaSpells } from "../scripts/paladin/spell-areas.mjs";
import { configureLegacyWeapon, registerWeaponCombat, weaponDistance } from "../scripts/weapon-combat.mjs";
import { foundryActions } from "../scripts/workflows/foundry-actions.mjs";
import { pickMagic } from "../scripts/feats/magic.mjs";

const grid = {
  size: 100, distance: 5, units: "ft", getCenterPoint: cell => ({ x: cell.j * 100, y: cell.i * 100 }),
  measurePath: ([a, b]) => ({ distance: Math.hypot((a.x - b.x) / 20, (a.y - b.y) / 20, a.elevation - b.elevation) })
};
const pos = (x, y=0, elevation=0) => ({ x, y, elevation });
const tick = () => new Promise(resolve => setImmediate(resolve));

test("area entry follows a drag, including forced movement and re-entry, but skips a teleport path", () => {
  const within = p => Math.hypot(p.x, p.y, p.elevation * 20) <= 100;
  const enters = (origin, destination, ...waypoints) => entersArea({ origin, passed: { waypoints } }, destination, grid, within);
  const a = pos(-400), b = pos(400), center = pos(0);
  assert.ok(enters(a, b));
  assert.ok(enters(a, b, a, { ...b, action: "displace" }));
  assert.ok(enters(center, center, b));
  assert.ok(!enters(center, pos(10)));
  assert.ok(!enters(a, b, pos(-400, 200), pos(400, 200)));
  assert.ok(!enters(a, b, a, { ...b, action: "blink" }));
  assert.ok(enters(a, center, { ...center, action: "teleport" }));
  assert.ok(enters(pos(0, 0, 15), pos(0, 0, -15)));
});

function setup() {
  const hooks = {}, notices = [], documents = new Map(), scene = { id: "s", grid, tokens: [], walls: [] };
  scene.tokens.get = id => scene.tokens.find(token => token.id === id);
  const gm = { id: "gm", active: true, isGM: true, isActiveGM: true, targets: new Set() };
  const users = Object.assign([gm], { activeGM: gm });
  const register = (key, fn) => { hooks[key] = fn; };
  Object.assign(globalThis, {
    Hooks: { on: register, once: register, onError: (_, error) => { throw error; } },
    ui: { notifications: { warn: text => notices.push(text) } },
    CONFIG: { DND5E: { abilities: { int: {}, wis: {}, cha: {} }, activityTypes: {} },
      Dice: { BasicRoll: { getMessageMode: () => "public" } } },
    game: { user: gm, users, settings: { settings: new Set(), get() {} }, i18n: { lang: "en" }, time: { worldTime: 0 },
      scenes: new Map([["s", scene]]), combats: {}, messages: Object.assign([], { get() {} }) },
    fromUuidSync: uuid => documents.get(uuid), ChatMessage: { getSpeaker: () => ({}) },
    foundry: { utils: { randomID: () => "example" } }
  });
  const make = (id, x) => {
    const flags = {};
    const actor = { uuid: "Actor." + id, isOwner: true, isToken: true, effects: [], statuses: new Set(), itemTypes: { feat: [] },
      getFlag: (_, key) => flags[key], setFlag: async (_, key, value) => { flags[key] = value; }, getRollData: () => ({}), system: {} };
    const token = { ...pos(x), actor, id, uuid: "Scene.s.Token." + id, parent: scene,
      getCenterPoint: (p=token) => p, getMovementOrigin: p => p,
      getOccupiedGridSpaceOffsets: (p=token) => [{ i: Math.round(p.y / 100), j: Math.round(p.x / 100) }] };
    actor.token = token;
    scene.tokens.push(token);
    documents.set(token.uuid, token);
    return token;
  };
  return { hooks, notices, documents, source: make("caster", 0), target: make("target", 400) };
}

test("crossing a region triggers once in the original turn even if the initiative advances while queued", async () => {
  const { hooks, documents, source, target } = setup();
  const area = { key: "moonbeam", source: source.uuid, cast: "cast", template: "region", activity: "save" };
  source.actor.effects.push({ getFlag: (_, key) => key === "spellArea" ? area : null });
  documents.set("region", { parent: source.parent, testPoint: p => Math.abs(p.x) < 80 });
  const item = { system: { activities: new Map([["moon", {
    rollDamage: async () => [{}], damage: { onSave: "none" }
  }]]) } };
  documents.set("save", { id: "moon", item, save: { ability: { first: () => "con" }, dc: { value: 15 } } });
  globalThis.dnd5e = { dice: { aggregateDamageRolls: () => [] } };
  let saves = 0;
  target.actor.rollSavingThrow = async () => { saves++; return [{ total: 17 }]; };
  game.combats.active = { started: true, id: "fight", round: 1, turn: 1 };
  registerAreaSpells(() => true);
  hooks.moveToken(target, { origin: pos(-400) });
  target.x = -400;
  hooks.moveToken(target, { origin: pos(400) });
  game.combats.active.turn = 2;
  await tick();
  assert.equal(saves, 1);
  assert.equal(target.actor.getFlag("", "areaTurns.cast"), "fight.1.1");
  target.x = 400;
  hooks.moveToken(target, { origin: pos(-400) });
  await tick();
  assert.equal(saves, 2);
});

function weapon(actor, id, range, properties=[], category="martialM") {
  return { actor, type: "weapon", system: { quantity: 1, identifier: id, range, properties: new Set(properties), type: { value: category } },
    getFlag: (_, key) => key === "legacyWeapon" ? id : undefined };
}

test("strict weapon checks respect reach, long range, Sharpshooter, mode and the selected target", () => {
  const { source, target, notices } = setup();
  const sword = weapon(source.actor, "longsword", { reach: 5 });
  const lance = weapon(source.actor, "lance", {}, ["rch"]);
  const bow = weapon(source.actor, "longbow", { value: 150, long: 600 }, [], "martialR");
  const thrown = weapon(source.actor, "javelin", { value: 30, long: 120 }, ["thr"]);
  const check = (item, feet, attackMode) => {
    target.x = feet * 20;
    const roll = { options: {} };
    const response = configureLegacyWeapon({ subject: { item }, attackMode, rolls: [roll] }, {},
      { data: { speaker: { scene: "s", token: source.id }, system: { targets: [{ token: target.uuid }] } } });
    return response === false ? "blocked" : roll.options.disadvantage ? "disadvantage" : "normal";
  };
  assert.equal(check(sword, 60), "blocked");
  assert.equal(check(sword, 5), "normal");
  assert.equal(check(lance, 5), "disadvantage");
  assert.equal(check(lance, 10), "normal");
  assert.equal(check(thrown, 30, "oneHanded"), "blocked");
  assert.equal(check(thrown, 30, "thrown"), "normal");
  assert.equal(check(bow, 600), "disadvantage");
  source.actor.itemTypes.feat.push({ system: { identifier: "sharpshooter" }, getFlag: (_, key) => key === "featRules" });
  assert.equal(check(bow, 600), "normal");
  assert.equal(check(bow, 605), "blocked");
  assert.equal(notices.length, 3);
  assert.deepEqual(weaponDistance(sword, undefined, source, undefined), {});
  assert.equal(configureLegacyWeapon({ subject: { item: sword } }, {}, { data: {} }), undefined);
});

test("switching from melee to a legal throw needs explicit confirmation", async () => {
  const { source, target, hooks } = setup();
  class Attack {
    item = weapon(source.actor, "javelin", { value: 30, long: 120 }, ["thr"]);
    actor = source.actor;
    async rollAttack(config) { return config.attackMode; }
  }
  CONFIG.DND5E.activityTypes.attack = { documentClass: Attack };
  registerWeaponCombat(() => true);
  hooks.setup();
  const attack = new Attack();
  attack.item.system.attackModes = [{ value: "oneHanded" }, { value: "thrown" }];
  game.user.targets.add(target);
  foundry.applications = { api: { DialogV2: { confirm: async () => false } } };
  assert.deepEqual(await attack.rollAttack(), []);
  foundry.applications.api.DialogV2.confirm = async () => true;
  assert.equal(await attack.rollAttack(), "thrown");
});

test("a strict workflow cannot spend an action or bonus action on someone else's turn", async () => {
  const { source, target } = setup();
  const { actor } = source;
  const state = { item: { actor }, self: { token: source, actor }, services: { evaluate: async () => 1 } };
  const own = { actor, tokenId: source.id }, other = { actor: target.actor, tokenId: target.id };
  game.combats.active = { started: true, combatants: [own, other], combatant: other };
  for (const resource of ["action", "bonus"]) assert.equal(await foundryActions.spend(state, { resource }), false);
  game.combats.active.combatant = own;
  assert.equal(await foundryActions.spend(state, { resource: "action" }), true);
});

test("Spell Sniper never offers a class with no available attack cantrip", async () => {
  setup();
  const item = { system: { identifier: "spell-sniper" }, getFlag: (_, key) => key === "featRules" ? { spells: true } : undefined };
  const spells = [["thunderclap", "save"], ["eldritch-blast", "attack"]].map(([identifier, type]) =>
    ({ name: identifier, type: "spell", system: { identifier, level: 0, activities: new Map([["cast", { type }]]) } }));
  game.packs = { get: () => ({ getDocuments: () => spells }) };
  const choices = [];
  const result = await pickMagic({}, item, {}, async (_item, _label, rows) => {
    choices.push(rows.map(row => row[0]));
    return [rows[0][0]];
  });
  assert.deepEqual(choices, [["warlock"], ["eldritch-blast"]]);
  assert.equal(result.magic.classId, "warlock");
});
