import { runOnce, warn } from "./paladin/foundry.mjs";
import { MODULE } from "./paladin/rules.mjs";

const PACK = `${MODULE}.equipment-2014`;
const FLAG = `flags.${MODULE}.gearDetails`;
const OLD_POUCH_ICON = "icons/containers/bags/pouch-leather-brown.webp";
const OLD_GENERIC_IMAGE = "icons/commodities/treasure/medal-ribbon-blue.webp";
const oldIcons = new Set([OLD_POUCH_ICON, OLD_GENERIC_IMAGE, "icons/svg/item-bag.svg"]);
const prepared = new Set();

function sourceId(item) {
  const uuid = item._stats.compendiumSource ?? item.getFlag("dnd5e", "sourceId");
  return uuid?.startsWith(`Compendium.${PACK}.`) ? uuid.split(".").at(-1) : null;
}

function metadataUpdates(item, source) {
  const changes = { _id: item.id, [FLAG]: true };
  const model = source.system.toObject();
  for (const key of ["weight", "price"]) {
    if (!item.system[key]?.value) changes[`system.${key}`] = model[key];
  }
  if (source.type === "container") {
    const capacity = item.system.capacity;
    if (!capacity?.weight.value && !capacity?.count) {
      changes["system.capacity"] = model.capacity;
      changes[`flags.${MODULE}.limitedGearContainer`] = true;
    }
  }
  if (oldIcons.has(item.img)) changes.img = source.img;
  return changes;
}

async function migrateGear(actor) {
  const pack = game.packs.get(PACK);
  if (!pack) return;
  const items = actor.items.filter(item => !item.getFlag(MODULE, "gearDetails") && sourceId(item));
  const updates = [];
  const copies = [];
  const retired = [];
  for (const item of items) {
    const source = await pack.getDocument(sourceId(item));
    if (!source?.getFlag(MODULE, "gearDetails")) continue;
    const changes = metadataUpdates(item, source);
    if (source.type !== "container" || item.type === "container") {
      updates.push(changes);
      continue;
    }

    // Foundry item types are immutable. Recreate the legacy stack as individual native containers.
    Object.assign(changes, { type: "container", "system.quantity": 1 });
    const data = foundry.utils.mergeObject(item.toObject(), foundry.utils.expandObject(changes));
    data.flags[MODULE].convertedGear = item.id;
    delete data.system.type;
    const ids = Array.from({ length: item.system.quantity },
      (_, i) => item.id.slice(0, 10) + "Cv" + i.toString(36).padStart(4, "0"));
    if (ids.some(id => actor.items.has(id) && actor.items.get(id).getFlag(MODULE, "convertedGear") !== item.id)) continue;
    for (const [i, id] of ids.entries()) {
      if (actor.items.has(id)) continue;
      const copy = foundry.utils.deepClone(data);
      if (i) delete copy.flags[MODULE].backgroundGift;
      copies.push({ ...copy, _id: id });
    }
    retired.push(item.id);
  }
  if (copies.length) await actor.createEmbeddedDocuments("Item", copies, { keepId: true, dlaGearMigration: true });
  const verified = retired.filter(id => [...actor.items].filter(item => item.getFlag(MODULE, "convertedGear") === id)
    .length === actor.items.get(id)?.system.quantity);
  if (verified.length || updates.length) await actor.performBulkUpdate({ delete: verified, item: updates },
    { dlaGearMigration: true });
  if (verified.length < retired.length) return;
  prepared.add(actor.uuid);
}

function itemField(changes, key) {
  return changes[`system.${key}`] ?? foundry.utils.getProperty(changes, `system.${key}`);
}

export function limitGearWeight(item, changes, options, adding=false) {
  if (options?.dlaGearMigration) return;
  const destination = itemField(changes, "container");
  const quantity = itemField(changes, "quantity");
  const weight = itemField(changes, "weight.value");
  if (!adding && destination === undefined && quantity === undefined && weight === undefined) return;
  const containerId = destination === undefined ? item.system.container : destination;
  const container = item.actor?.items.get(containerId);
  if (!container?.getFlag(MODULE, "limitedGearContainer") || container === item) return;
  const capacity = container.system.capacity.weight;
  if (!capacity.value) return;
  const existing = dnd5e.utils.convertWeight(container.system.contentsWeight, container.system.weight.units,
    { to: capacity.units, legacy: false }).value;
  const previous = item.system.totalWeightIn?.(capacity.units) ?? 0;
  let incoming = previous + dnd5e.utils.convertWeight(
    (quantity ?? item.system.quantity) * (weight ?? item.system.weight.value) - item.system.quantity * item.system.weight.value,
    itemField(changes, "weight.units") ?? item.system.weight.units, { to: capacity.units, legacy: false }
  ).value;
  if (!adding && container.id === item.system.container) incoming -= previous;
  if (incoming > 0 && existing + incoming > capacity.value + 0.000001) {
    return warn("GearContainerFull", { container: container.name });
  }
}

export function registerGearDetails() {
  const ready = () => game.system.id === "dnd5e";
  for (const hook of ["renderCharacterActorSheet", "renderNPCActorSheet"]) {
    Hooks.on(hook, ({ actor }) => {
      if (ready() && actor?.isOwner && !prepared.has(actor.uuid)) {
        void runOnce(`${actor.uuid}.gear-details`, () => migrateGear(actor));
      }
    });
  }
  Hooks.on("preCreateItem", (...args) => { if (ready()) return limitGearWeight(...args.slice(0, 3), true); });
  Hooks.on("preUpdateItem", (...args) => { if (ready()) return limitGearWeight(...args.slice(0, 3)); });
}
