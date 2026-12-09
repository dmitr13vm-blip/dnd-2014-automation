import assert from "node:assert/strict";
import { test } from "node:test";

import { MODULE } from "../scripts/paladin/rules.mjs";
import { registerSpellSaves, rollSpellSave } from "../scripts/paladin/spell-saves.mjs";
import { registerWardingBond } from "../scripts/paladin/warding-bond.mjs";

class Collection extends Map {
  [Symbol.iterator]() { return this.values(); }
  some(predicate) { return [...this].some(predicate); }
  find(predicate) { return [...this].find(predicate); }
}
const tick = () => new Promise(resolve => setImmediate(resolve));

function setup() {
  const gm = { id: "gm", isGM: true, isActiveGM: true, active: true };
  const player = { id: "player", active: true };
  const users = Object.assign(new Collection([[gm.id, gm], [player.id, player]]), { activeGM: gm });
  const messages = new Collection();
  const documents = new Map();
  const callbacks = new Map();
  const get = (object, path) => path.split(".").reduce((row, key) => row?.[key], object);
  function set(object, path, value) {
    const keys = path.split(".");
    const key = keys.pop();
    const leaf = keys.reduce((row, part) => row[part] ??= {}, object);
    leaf[key] = value;
  }
  function fire(name, ...args) {
    for (const fn of callbacks.get(name) ?? []) if (fn(...args) === false) return false;
  }
  function card(data, fields={}) {
    return { ...data, ...fields, id: fields.id ?? String(messages.size),
      getFlag(namespace, path) { return get(data.flags?.[namespace], path); } };
  }
  const game = { user: gm, users, messages, scenes: new Collection(), i18n: { lang: "en" } };
  Object.assign(globalThis, {
    game, CONFIG: { DND5E: { abilities: { wis: { label: "Wisdom" } } } },
    Hooks: { on(name, fn) { callbacks.set(name, [...(callbacks.get(name) ?? []), fn]); }, onError(_key, error) { throw error; } },
    ChatMessage: {
      getSpeaker: () => ({}),
      async create(data) {
        const message = card(data, { author: game.user });
        messages.set(message.id, message);
        fire("createChatMessage", message);
        return message;
      }
    },
    foundry: { utils: { randomID: (() => { let n = 0; return () => String(++n); })() } },
    fromUuidSync: uuid => documents.get(uuid)
  });
  return { gm, player, game, fire, documents, card, set, get, cleanup() {
    for (const key of ["game", "CONFIG", "Hooks", "ChatMessage", "foundry", "fromUuidSync"]) delete globalThis[key];
  } };
}

test("a player-owned target rolls its own spell save and the GM receives the result", async () => {
  const { gm, player, game, fire, documents, card, cleanup } = setup();
  try {
    let rolls = 0;
    const target = { uuid: "Actor.target", testUserPermission: user => [gm.id, player.id].includes(user.id),
      rollSavingThrow: async () => { rolls++; return [{ total: 99 }]; } };
    const token = { uuid: "Token.target", name: "Target", actor: target };
    documents.set(token.uuid, token);
    const origin = card({}, { id: "cast", type: "usage", author: gm, getAssociatedItem: () => ({ name: "Command" }) });
    game.messages.set(origin.id, origin);
    registerSpellSaves(() => true, () => {});
    const result = rollSpellSave(token, { ability: "wis", dc: 15, origin });
    await tick();
    const request = game.messages.find(message => message.getFlag(MODULE, "spellSaveRequest"));
    assert.deepEqual(request.whisper, [player.id]);
    assert.equal(request.getFlag(MODULE, "spellSaveRequest.ability"), "wis");
    assert.equal(rolls, 0);
    const saved = card({ flags: { [MODULE]: { spellSaveReceipt: request.getFlag(MODULE, "spellSaveRequest.key") } } },
      { type: "save", author: player, getAssociatedActor: () => target, rolls: [{ total: 11 }] });
    fire("createChatMessage", saved);
    assert.deepEqual(await result, { total: 11 });
  } finally { cleanup(); }
});

test("Warding Bond copies the target's final damage once when the target's owner starts the update", async () => {
  const { gm, player, game, fire, documents, set, get, cleanup } = setup();
  try {
    registerWardingBond(() => true);
    function makeActor(id, hp) {
      const flags = {};
      const actor = {
        uuid: `Actor.${id}`, isOwner: true, effects: new Collection(), system: { attributes: { hp: { value: hp } } },
        getFlag: (scope, key) => get(flags[scope], key),
        async applyDamage(amount, options={}) {
          const user = game.user;
          const changes = { "system.attributes.hp.value": Math.max(0, this.system.attributes.hp.value - amount) };
          if (fire("dnd5e.preApplyDamage", this, amount, changes, options) === false) return;
          const nested = {};
          for (const [key, value] of Object.entries(changes)) {
            if (key.startsWith("flags.")) set(flags, key.slice(6), value);
            if (key === "system.attributes.hp.value") this.system.attributes.hp.value = value;
            set(nested, key, value);
          }
          game.user = gm;
          fire("updateActor", this, nested, {}, user.id);
          game.user = user;
          return nested;
        }
      };
      documents.set(actor.uuid, actor);
      return actor;
    }
    const caster = makeActor("caster", 50);
    const target = makeActor("target", 40);
    target.effects.set("ward", { id: "ward", getFlag: (_scope, key) =>
      key === "spellEffect" ? { key: "warding-bond", source: caster.uuid } : undefined });
    game.user = player;
    const hit = await target.applyDamage(10);
    // Simulate that Foundry's remote actor update was delivered to the active GM.
    game.user = gm;
    fire("updateActor", target, hit, {}, player.id);
    await tick();
    assert.equal(target.system.attributes.hp.value, 30);
    assert.equal(caster.system.attributes.hp.value, 40);
    fire("updateActor", target, hit, {}, player.id);
    await tick();
    assert.equal(caster.system.attributes.hp.value, 40);
    await target.applyDamage(5);
    await tick();
    assert.equal(caster.system.attributes.hp.value, 35);
  } finally { cleanup(); }
});
