import { revisedDocument, sourceAllowed } from "./sources.mjs";
import { local, warn } from "./paladin/foundry.mjs";

const MODULE = "dnd-2014-automation";
const queues = new WeakMap();

// The manager only works on its actor clone. Read its choices, then cancel its
// bulk commit: the regular grant code owns quantities, contents and receipts.
async function choose(actor, name, groups) {
  const Manager = globalThis.dnd5e?.applications?.advancement?.AdvancementManager;
  if (!Manager?.forNewItem) return warn("GearUnavailable");
  const level = actor.system.details.level > 0 ? 1 : 0;
  const advancement = {};
  const index = new Map();
  for (const [key, title, choices] of groups) {
    const id = foundry.utils.randomID();
    const byUuid = new Map();
    for (const [value, doc] of choices) {
      if (doc?.uuid && !revisedDocument(doc) && sourceAllowed(doc) && !byUuid.has(doc.uuid)) byUuid.set(doc.uuid, value);
    }
    if (!byUuid.size) return warn("GearUnavailable");
    index.set(id, { key, byUuid });
    advancement[id] = {
      _id: id, type: "ItemChoice", title, value: {},
      configuration: { allowDrops: false, choices: { [level]: { count: 1, replacement: false } },
        pool: [...byUuid.keys()].map((uuid, sort) => ({ uuid, sort })), sorting: "m", type: null, spell: null }
    };
  }
  const manager = Manager.forNewItem(actor, { type: "feat", name, flags: { [MODULE]: { startingPicker: true } },
    system: { type: { value: "class" }, advancement } });
  if (!manager.steps.some(step => step.flow)) return warn("GearUnavailable");
  return new Promise((resolve, reject) => {
    const finish = result => {
      Hooks.off("dnd5e.preAdvancementManagerComplete", complete);
      Hooks.off("closeAdvancementManager", close);
      resolve(result);
    };
    const close = app => { if (app === manager) finish(); };
    const complete = (app, _updates, create) => {
      if (app !== manager) return;
      const picker = create.find(item => item.flags?.[MODULE]?.startingPicker);
      const result = new Map();
      for (const step of Object.values(picker?.system.advancement ?? {})) {
        const entry = index.get(step._id);
        const [uuid] = Object.values(step.value?.added?.[level] ?? {});
        if (entry?.byUuid.has(uuid)) result.set(entry.key, entry.byUuid.get(uuid));
      }
      finish(result.size === groups.length ? result : warn("GearUnavailable"));
      return false;
    };
    Hooks.on("closeAdvancementManager", close);
    Hooks.on("dnd5e.preAdvancementManagerComplete", complete);
    Promise.resolve().then(() => manager.render(true)).catch(error => { reject(error); finish(); });
  });
}

export function pickEquipment(actor, groups, name=local("StartingEquipment")) {
  const previous = queues.get(actor) ?? Promise.resolve();
  const operation = previous.then(() => choose(actor, name, groups));
  queues.set(actor, operation.catch(() => undefined));
  return operation;
}
