import { MODULE } from "./paladin/rules.mjs";
import { runOnce } from "./paladin/foundry.mjs";
import { isVampireSpawn } from "./vampire-spawn.mjs";

const OLD_ICONS = new Set([
  "icons/svg/sword.svg", "icons/svg/aura.svg", "icons/svg/shield.svg",
  "icons/svg/item-bag.svg", "icons/svg/book.svg"
]);
const appearanceUpdated = new Set();

async function updateAppearance(actor) {
  const items = actor.items.filter(item => OLD_ICONS.has(item.img));
  const updates = [];
  if (isVampireSpawn(actor)) {
    const pack = game.packs.get(`${MODULE}.enemies-2014`);
    const original = await pack?.getDocument("DlaVampSpawn0001");
    if (original) {
      for (const item of items) {
        const source = original.items.find(entry => entry.system.identifier === item.system.identifier);
        if (source?.img && source.img !== item.img) updates.push({ _id: item.id, img: source.img });
      }
      const movement = actor.system._source.attributes?.movement?.speeds;
      if (movement?.walk && (!movement.climb || movement.climb === "0")) {
        await actor.update({ "system.attributes.movement.speeds.climb": movement.walk });
      }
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
      if (image && image !== item.img) updates.push({ _id: item.id, img: image });
    }
  }
  if (updates.length) await actor.updateEmbeddedDocuments("Item", updates);
  appearanceUpdated.add(actor.uuid);
}

export function registerAppearanceHooks() {
  for (const hook of ["renderCharacterActorSheet", "renderNPCActorSheet"]) {
    Hooks.on(hook, sheet => {
      const actor = sheet.actor;
      if (!actor?.isOwner || appearanceUpdated.has(actor.uuid)) return;
      void runOnce(`${actor.uuid}.item-appearance`, () => updateAppearance(actor));
    });
  }
}
