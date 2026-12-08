import assert from "node:assert/strict";
import { test } from "node:test";

import { canSmite, configureAttack, divineSmite } from "../scripts/paladin/combat.mjs";
import { MODULE } from "../scripts/paladin/rules.mjs";

function scopedGlobals(values, callback) {
  Object.assign(globalThis, values);
  return Promise.resolve().then(callback).finally(() => {
    for (const key of Object.keys(values)) delete globalThis[key];
  });
}

function setProperty(object, path, value) {
  const keys = path.split(".");
  let target = object;
  for (const key of keys.slice(0, -1)) target = target[key] ??= {};
  target[keys.at(-1)] = value;
}

test("Protection disadvantages one matching attack and ignores a spent reaction", async () => {
  const grid = {
    isGridless: true, distance: 5, size: 100,
    measurePath: ([a, b]) => ({ distance: Math.hypot(a.x - b.x, a.y - b.y) / 20 })
  };
  const scene = { id: "scene", grid, tokens: new Map() };
  scene.tokens[Symbol.iterator] = scene.tokens.values;
  function token(id, x) {
    const actor = { uuid: `Actor.${id}`, statuses: new Set(), itemTypes: {}, flags: {},
      getFlag(namespace, key) { return this.flags[namespace]?.[key]; } };
    const doc = { id, uuid: `Scene.scene.Token.${id}`, x, y: 0, parent: scene, actor, actorLink: true,
      getSize: () => ({ width: 100, height: 100 }),
      getCenterPoint: () => ({ x: x + 50, y: 50 }) };
    scene.tokens.set(id, doc);
    return doc;
  }
  const attacker = token("attacker", 100);
  const target = token("victim", 200);
  const protector = token("paladin", 300);
  protector.actor.classes = { paladin: { system: { levels: 2 } } };
  protector.actor.itemTypes.feat = [{ flags: { [MODULE]: { paladinStyle: "protection" } } }];
  protector.actor.itemTypes.equipment = [{ system: { equipped: true, type: { value: "shield" } } }];
  protector.actor.flags[MODULE] = { protection: {
    id: "one", cycle: "outside.0", source: protector.uuid,
    attacker: attacker.uuid, target: target.uuid
  } };
  const messages = [];
  await scopedGlobals({
    foundry: { utils: { setProperty } }, CONFIG: { Canvas: {} }, canvas: { scene },
    game: { scenes: new Map([[scene.id, scene]]), combats: {}, time: { worldTime: 0 }, messages },
    ChatMessage: { getSpeaker: () => ({ scene: scene.id, token: attacker.id }) },
    fromUuidSync: uuid => [...scene.tokens].find(doc => doc.uuid === uuid) ?? null
  }, () => {
    const run = victim => {
      const config = { subject: { actor: attacker.actor }, rolls: [{ options: {} }] };
      const message = { data: { system: { targets: [{ token: victim.uuid }] } } };
      configureAttack(config, {}, message);
      return { options: config.rolls[0].options, data: message.data };
    };
    assert.deepEqual(run(protector).options, {});
    assert.equal(run(target).options.disadvantage, true);
    assert.equal(run(target).data.flags[MODULE].protectionUsed, "one");
    messages.push({ getFlag: (_namespace, key) => key === "protectionUsed" ? "one" : undefined });
    assert.deepEqual(run(target).options, {});
  });
});

test("Divine Smite on a critical hit spends the chosen slot once and posts radiant damage", async () => {
  const actor = {
    isOwner: true, uuid: "Actor.paladin", classes: { paladin: { system: { levels: 5 } } },
    itemTypes: { feat: [{ system: { identifier: "divine-smite", source: { rules: "2014" } } }] },
    system: { spells: { spell2: { value: 1 } } },
    async update(changes) {
      for (const [path, value] of Object.entries(changes)) setProperty(this, path, value);
    }
  };
  const target = { token: "Scene.scene.Token.target", actor: "Actor.fiend", isMiss: false, name: "Fiend" };
  const flags = {};
  const message = {
    id: "attack", type: "attack", isContentVisible: true, speaker: {}, author: { id: "player" },
    system: { evaluatedTargets: [target], mode: "oneHanded" }, rolls: [{ isCritical: true }],
    getAssociatedActor: () => actor,
    getAssociatedActivity: () => ({ item: { type: "weapon", system: { attackType: "melee" } },
      getActionType: () => "mwak" }),
    getFlag: (_namespace, key) => flags[key],
    async setFlag(_namespace, key, value) { flags[key] = value; }
  };
  const posted = [];
  const prepared = [];
  await scopedGlobals({
    game: { user: { id: "player" }, i18n: { localize: key => key, format: key => key },
      time: { worldTime: 0 }, combats: {} },
    foundry: { applications: { api: { DialogV2: { wait: async () => ({
      get: key => ({ slot: "spell2", target: target.token })[key]
    }) } } } },
    CONFIG: { Dice: { DamageRoll: { async build(config) { prepared.push(config.rolls[0]); return [{ total: 34 }]; } } } },
    ChatMessage: { async create(data) { posted.push(data); } },
    fromUuidSync: () => ({ actor: { system: { details: { type: { value: "fiend" } } } } }),
    ui: { notifications: { warn() {} } }
  }, async () => {
    assert.equal(canSmite(message), true);
    await divineSmite(message);
    await divineSmite(message);
    assert.equal(actor.system.spells.spell2.value, 0);
    assert.equal(posted.length, 1);
    assert.deepEqual(prepared[0].parts, ["4d8"]);
    assert.equal(prepared[0].options.isCritical, true);
    assert.equal(prepared[0].options.type, "radiant");
    assert.equal(canSmite(message), false);
  });
});
