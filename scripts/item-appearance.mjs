import { updatedAppearance } from "./content-language.mjs";
import { MODULE } from "./paladin/rules.mjs";
import { runOnce } from "./paladin/foundry.mjs";
import { isVampireSpawn } from "./vampire-spawn.mjs";

const OLD_ICONS = new Set([
  "icons/svg/sword.svg", "icons/svg/aura.svg", "icons/svg/shield.svg",
  "icons/svg/item-bag.svg", "icons/svg/book.svg"
]);
const appearanceUpdated = new Set();

const VAMPIRE_CLIMB = "@attributes.movement.speeds.walk";
const MISTY_ACTIVITY = "jJNyKYNO9N4a3PZh";

function sameImage(current, previous) {
  return previous !== undefined && (current ?? "") === previous;
}

async function updateAppearance(actor) {
  const updates = new Map();
  const items = actor.items.filter(item => OLD_ICONS.has(item.img));
  if (isVampireSpawn(actor)) {
    const original = await game.packs.get(`${MODULE}.enemies-2014`)?.getDocument("DlaVampSpawn0001");
    if (original) for (const item of items) {
      const source = original.items.find(entry => entry.system.identifier === item.system.identifier);
      if (source?.img && source.img !== item.img) updates.set(item.id, { _id: item.id, img: source.img });
    }
    const movement = actor.system._source.attributes?.movement?.speeds;
    if (movement && (!movement.climb || ["0", "30"].includes(String(movement.climb)))) {
      await actor.update({ "system.attributes.movement.speeds.climb": VAMPIRE_CLIMB });
    }
  } else {
    const indexes = new Map();
    for (const item of items) {
      const uuid = item._stats.compendiumSource ?? item.getFlag("dnd5e", "sourceId");
      if (!uuid?.startsWith(`Compendium.${MODULE}.`)) continue;
      const [, scope, name, type, id] = uuid.split(".");
      if (type !== "Item") continue;
      const key = `${scope}.${name}`;
      const pack = game.packs.get(key);
      if (!pack) continue;
      if (!indexes.has(key)) indexes.set(key, await pack.getIndex());
      const image = indexes.get(key).get(id)?.img;
      if (image && image !== item.img) updates.set(item.id, { _id: item.id, img: image });
    }
  }

  for (const item of actor.items) {
    const data = updatedAppearance(item);
    const change = updates.get(item.id) ?? { _id: item.id };
    if (data?.img && [data.oldImg, ...(data.oldImgs ?? [])].some(previous => sameImage(item._source.img, previous))) change.img = data.img;
    if (item.system.identifier === "revivify" && item.getFlag(MODULE, "contentLocale")
      && item.system.materials.cost === 100 && item.system.materials.value.includes("300")) {
      change["system.materials.cost"] = 300;
    }
    const spell = item.system.identifier === "misty-step" && item.getFlag(MODULE, "contentLocale");
    const teleport = spell && item.system.activities.get(MISTY_ACTIVITY);
    if (teleport?.type === "teleport" && !teleport._source.teleport?.override
      && Number(teleport._source.range.value) === 30 && teleport._source.range.units === "ft") {
      change[`system.activities.${MISTY_ACTIVITY}.teleport`] = { override: true, units: "ft", value: "30" };
    }
    if (Object.keys(change).length > 1) updates.set(item.id, change);
  }
  if (updates.size) await actor.updateEmbeddedDocuments("Item", [...updates.values()]);
  appearanceUpdated.add(actor.uuid);
}

async function migrateCreatureArt() {
  const actors = [];
  for (const actor of game.actors) {
    if (!actor.isOwner) continue;
    const data = updatedAppearance(actor);
    if (!data) continue;
    const changes = { _id: actor.id };
    if (data.img && sameImage(actor._source.img, data.oldImg)) changes.img = data.img;
    if (data.tokenImg && sameImage(actor.prototypeToken?._source.texture?.src, data.oldTokenImg)) {
      changes["prototypeToken.texture.src"] = data.tokenImg;
    }
    if (isVampireSpawn(actor)) {
      const climb = actor.system._source.attributes.movement.speeds.climb;
      if (!climb || ["0", "30"].includes(String(climb))) changes["system.attributes.movement.speeds.climb"] = VAMPIRE_CLIMB;
    }
    if (Object.keys(changes).length > 1) actors.push(changes);
  }
  if (actors.length) await CONFIG.Actor.documentClass.updateDocuments(actors);
  for (const scene of game.scenes) {
    if (!scene.isOwner) continue;
    const changes = [];
    for (const token of scene.tokens) {
      const data = updatedAppearance(token.actor);
      if (data?.tokenImg && sameImage(token._source.texture?.src, data.oldTokenImg)) {
        changes.push({ _id: token.id, "texture.src": data.tokenImg });
      }
    }
    if (changes.length) await scene.updateEmbeddedDocuments("Token", changes);
  }
}

export function registerAppearanceHooks() {
  Hooks.once("ready", () => {
    if (game.user.isActiveGM) void runOnce("dnd-2014-automation.creature-art", migrateCreatureArt);
  });
  for (const hook of ["renderCharacterActorSheet", "renderNPCActorSheet"]) {
    Hooks.on(hook, sheet => {
      const actor = sheet.actor;
      if (!actor?.isOwner || appearanceUpdated.has(actor.uuid)) return;
      void runOnce(`${actor.uuid}.item-appearance`, () => updateAppearance(actor));
    });
  }
}
