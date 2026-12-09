import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { test } from "node:test";

import { noTotalCover } from "../scripts/paladin/foundry.mjs";
import { MODULE } from "../scripts/paladin/rules.mjs";
import { offerStartingOptions, openNativeOath } from "../scripts/paladin/starting-options.mjs";
import { applyAutomaticDamage, registerWeaponCombat, rollWeaponDamage } from "../scripts/weapon-combat.mjs";

const source = new URL("../packs/_source/", import.meta.url);
const equipment = new URL("equipment-2014/", source);
async function json(url) {
  return JSON.parse(await readFile(url, "utf8"));
}

function scopedGlobals(values, callback) {
  Object.assign(globalThis, values);
  return Promise.resolve().then(callback).finally(() => {
    for (const key of Object.keys(values)) delete globalThis[key];
  });
}

function document(path, data) {
  return {
    ...data, id: data._id, uuid: `Compendium.${MODULE}.${path}.Item.${data._id}`,
    getFlag: (scope, key) => data.flags?.[scope]?.[key],
    toObject: () => structuredClone(data)
  };
}

test("all 37 standard weapons and the unarmed attack are independent native attack documents", async () => {
  const weaponsByType = {
    simpleM: "club dagger greatclub handaxe javelin light-hammer mace quarterstaff sickle spear unarmed-strike",
    simpleR: "dart light-crossbow shortbow sling",
    martialM: "battleaxe flail glaive greataxe greatsword halberd lance longsword maul morningstar pike rapier scimitar shortsword trident war-pick warhammer whip",
    martialR: "blowgun hand-crossbow heavy-crossbow longbow net"
  };
  const files = await readdir(equipment);
  const allItems = await Promise.all(files.map(file => json(new URL(file, equipment))));
  const weapons = allItems.filter((item, index) => item.type === "weapon" && !files[index].startsWith("background-"));
  assert.equal(weapons.length, 38);
  for (const [type, identifiers] of Object.entries(weaponsByType)) {
    assert.deepEqual(weapons.filter(weapon => weapon.system.type.value === type)
      .map(weapon => weapon.system.identifier).sort(), identifiers.split(" ").sort());
  }
  for (const weapon of weapons) {
    assert.equal(weapon._id.length, 16);
    assert.equal(weapon.system.source.rules, "2014");
    const attack = Object.values(weapon.system.activities).find(activity => activity.type === "attack");
    assert.equal(attack.target.affects.count, "1");
    assert.equal(attack.consumption.spellSlot, false);
    if (weapon.system.properties.includes("ver")) assert.ok(weapon.system.damage.versatile.denomination > 0);
    if (weapon.system.ammunition.type) {
      assert.ok(allItems.some(item => item.type === "consumable"
        && item.system.type.subtype === weapon.system.ammunition.type));
    }
  }
  assert.ok(!JSON.stringify(allItems).includes("Compendium.dnd5e."));
});

test("paladin equipment is offered once, owned, equipped and packed without using system UUIDs", async () => {
  const gear = await Promise.all((await readdir(equipment)).map(async file =>
    document("equipment-2014", await json(new URL(file, equipment)))));
  const paladin = await json(new URL("paladin-2014/paladin.json", source));
  assert.equal(paladin.system.advancement.find(entry => entry.type === "Subclass").level, 3);
  assert.ok(paladin.system.startingEquipment.filter(item => item.type === "linked")
    .every(item => gear.some(doc => doc.uuid === item.key)));
  const item = { id: "paladin", system: { levels: 1 } };
  const flags = new Map();
  const added = [];
  const actor = {
    uuid: "Actor.paladin-1", isOwner: true, classes: { paladin: item },
    system: { details: { originalClass: item.id } }, itemTypes: { class: [item], weapon: [] },
    getFlag: (_scope, key) => flags.get(key), setFlag: async (_scope, key, value) => flags.set(key, value),
    async createEmbeddedDocuments(type, entries, options) {
      assert.equal(type, "Item");
      assert.deepEqual(options, { keepId: true });
      added.push(...entries);
    }
  };
  let opens = 0;
  let id = 0;
  await scopedGlobals({
    foundry: {
      utils: { randomID: () => String(++id).padStart(16, "0") },
      applications: { instances: new Map(), api: { DialogV2: { wait: async () => {
        opens++;
        return new Map([["first", "longbow"], ["second", "shield"], ["simple", "javelins"],
          ["pack", "priests-pack"]]);
      } } } }
    },
    game: { i18n: { lang: "en", localize: key => key },
      packs: new Map([[`${MODULE}.equipment-2014`, { getDocuments: async () => gear }]]) }
  }, async () => {
    await offerStartingOptions(actor);
    await offerStartingOptions(actor);
    assert.equal(opens, 1);
    const get = key => added.find(item => (item.flags[MODULE]?.gearKey ?? item.flags[MODULE]?.legacyWeapon) === key);
    assert.equal(get("longbow").system.equipped, true);
    assert.equal(get("shield").system.equipped, true);
    assert.equal(get("chain-mail").system.equipped, true);
    assert.equal(get("javelin").system.quantity, 5);
    assert.equal(get("arrow").system.quantity, 20);
    assert.equal(get("unarmed-strike").system.equipped, true);
    const priestPack = get("priests-pack");
    assert.ok(priestPack.flags[MODULE].gearChildren.length > 0);
    assert.equal(added.filter(item => item.system.container === priestPack._id).length,
      priestPack.flags[MODULE].gearChildren.length);
  });
});

test("oath modal hands the module subclass to the native advancement once", async () => {
  const oath = document("paladin-2014", await json(new URL("paladin-2014/oath-of-devotion.json", source)));
  const advancement = {
    id: "DlaPalOathAdv003", value: {},
    async apply(level, { uuid }) {
      assert.equal(level, 3);
      assert.equal(uuid, oath.uuid);
      this.value.uuid = uuid;
    }
  };
  let renders = 0;
  const flow = { manager: { actor: { uuid: "Actor.paladin-3", isOwner: true } }, advancement, level: 3,
    rendered: true, render: () => renders++ };
  await scopedGlobals({
    foundry: { applications: { api: { DialogV2: { wait: async () => new Map([["oath", oath.id]]) } } } },
    game: { user: { isGM: false }, i18n: { localize: key => key },
      packs: new Map([[`${MODULE}.paladin-2014`, { getDocuments: async () => [oath] }]]) }
  }, async () => {
    await openNativeOath(flow);
    await openNativeOath(flow);
    assert.equal(advancement.value.uuid, oath.uuid);
    assert.equal(renders, 1);
  });
});

test("total cover blocks sense through a closed wall but allows open doors and exposed large tokens", async () => {
  const wall = { c: [5, -4, 5, 4], door: 1, ds: 0, move: 20, sight: 20 };
  const scene = { walls: [wall], grid: { getCenterPoint: cell => cell } };
  const unit = (x, y) => ({
    parent: scene, actor: { statuses: new Set() }, getCenterPoint: () => ({ x, y })
  });
  const a = unit(0, 0);
  const b = unit(10, 0);
  await scopedGlobals({ CONST: { WALL_DOOR_STATES: { OPEN: 1 }, WALL_SENSE_TYPES: { NORMAL: 20 } } }, () => {
    assert.equal(noTotalCover(a, b), false);
    wall.ds = 1;
    assert.equal(noTotalCover(a, b), true);
    wall.ds = 0;
    b.getOccupiedGridSpaceOffsets = () => [{ x: 10, y: 0 }, { x: 10, y: 10 }];
    assert.equal(noTotalCover(a, b), true);
    b.actor.statuses.add("coverTotal");
    assert.equal(noTotalCover(a, b), false);
  });
});

test("a native weapon hit rolls critical damage once and the GM applies it via the native damage API", async () => {
  const attacker = { id: "player", isGM: false };
  const gm = { id: "gm", isGM: true };
  const handlers = new Map();
  const messages = new Map();
  messages.some = fn => [...messages.values()].some(fn);
  const sourceActor = { testUserPermission: user => user === attacker };
  const hit = { token: "Token.hit", isMiss: false, actor: "Actor.hit" };
  const miss = { token: "Token.miss", isMiss: true };
  const flags = new Map();
  let hp = 30;
  let calls = 0;
  const target = {
    uuid: hit.actor, isOwner: true, getFlag: (_scope, key) => flags.get(key),
    async applyDamage(damages, options) {
      calls++;
      assert.deepEqual(damages, [{ value: 12, type: "slashing", properties: new Set(["mgc"]) }]);
      assert.equal(options.multiplier, 1);
      const changes = {};
      handlers.get("dnd5e.preApplyDamage")(this, 6, changes, options);
      hp -= 6;
      for (const [key, value] of Object.entries(changes)) flags.set(key.replace(`flags.${MODULE}.`, ""), value);
    }
  };
  const activity = {
    type: "attack", item: { type: "weapon", getFlag: () => "longsword" }, uuid: "Activity.weapon",
    async rollDamage(config, dialog, message) {
      assert.deepEqual(config, { ability: "str", attackMode: "oneHanded", ammunition: undefined, isCritical: true });
      assert.deepEqual(dialog, { configure: true, options: { defaultButton: "critical" } });
      assert.equal(message.rollMode, "gm");
      assert.deepEqual(message.data.system.targets, [hit]);
      messages.set("damage", {
        id: "damage", type: "damage", author: attacker, isOwner: true, system: message.data.system,
        getAssociatedActivity: () => activity,
        rolls: [{ total: 12, options: { type: "slashing", properties: ["mgc"] } }],
        getFlag: (_scope, key) => message.data.flags[MODULE][key],
        setFlag: async (_scope, key, value) => { message.data.flags[MODULE][key] = value; }
      });
    }
  };
  const attack = { id: "attack", type: "attack", author: attacker, whisper: [gm.id],
    rolls: [{ isCritical: true }], system: { ability: "str", mode: "oneHanded", evaluatedTargets: [hit, miss] },
    getAssociatedActivity: () => activity, getAssociatedActor: () => sourceActor, getFlag: () => undefined };
  messages.set("attack", attack);
  await scopedGlobals({
    CONFIG: { DND5E: { healingTypes: {} } }, dnd5e: { dice: { aggregateDamageRolls: rolls => rolls } },
    game: { user: attacker, users: { activeGM: gm }, settings: { get: () => true }, messages },
    Hooks: { on: (hook, fn) => handlers.set(hook, fn) },
    fromUuidSync: uuid => uuid === hit.token ? { actor: target } : null
  }, async () => {
    registerWeaponCombat(() => true);
    await rollWeaponDamage(attack, activity);
    const damage = messages.get("damage");
    await rollWeaponDamage(attack, activity);
    assert.equal(messages.get("damage"), damage);
    await applyAutomaticDamage(damage);
    assert.equal(hp, 30);
    game.user = gm;
    await Promise.all([applyAutomaticDamage(damage), applyAutomaticDamage(damage)]);
    assert.equal(hp, 24);
    assert.equal(calls, 1);
    assert.equal(damage.getFlag(MODULE, "damageApplied"), true);
  });
});

test("the original vampire spawn portrait and usable encounter actor are packaged", async () => {
  const vampire = await json(new URL("enemies-2014/vampire-spawn.json", source));
  const image = await readFile(new URL("../assets/vampire-spawn.png", import.meta.url));
  assert.equal(vampire.img, `modules/${MODULE}/assets/vampire-spawn.png`);
  assert.equal(vampire.prototypeToken.texture.src, vampire.img);
  assert.equal(image.readUInt32BE(0), 0x89504e47);
  assert.equal(vampire.prototypeToken.disposition, -1);
  assert.equal(vampire.system.attributes.hp.max, 82);
  assert.equal(vampire.system.attributes.ac.flat, 15);
  assert.equal(vampire.system.details.type.value, "undead");
  assert.ok(["Bite", "Claws"].every(name => vampire.items.some(item => item.name === name
    && Object.values(item.system.activities).some(activity => activity.type === "attack"))));
  assert.ok(!JSON.stringify(vampire).includes("Compendium.dnd5e."));
});
