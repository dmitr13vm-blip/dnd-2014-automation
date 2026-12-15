import { prepareClasses } from "./classes/passives.mjs";
import { automationEnabled, MODULE } from "./rule-config.mjs";

const alertIds = new Set(["DlaF8f1dba76b561", "DlaBgFdf905058dd"]);
const aasimarIds = new Set(["DlaRd8e589a92904", "DlaR98e082f2bc22", "DlaR82e40d930bb4"]);
const sourceId = item => (item?._stats?.compendiumSource ?? item?.flags?.dnd5e?.sourceId ?? item?.flags?.core?.sourceId)?.split(".").at(-1) ?? item?.id;
const legacy = item => item.system?.source?.rules !== "2024";
const alert = item => legacy(item) && item.type === "feat" &&
  (alertIds.has(sourceId(item)) || item.system.identifier === "alert" && item.system.source?.rules === "2014");
const aasimar = item => legacy(item) && item.type === "race" &&
  (aasimarIds.has(sourceId(item)) || item.flags?.[MODULE]?.speciesEdition?.family === "aasimar"
    || /^aasimar(?:-|$)/.test(item.system.identifier) && item.system.source?.rules === "2014");

// Called once per preparation after Active Effects and before dnd5e computes totals.
// Never write back the aggregate: other sources can grant the very same resistance.
export function preparePassives(system) {
  prepareClasses(system);
  const actor = system.parent;
  const feats = actor.itemTypes.feat ?? [];
  const roll = system.attributes.init?.roll;
  if (roll && !actor.flags?.dnd5e?.initiativeAlert
    && feats.some(item => alert(item) && automationEnabled("feats", item))) {
    roll.bonus = roll.bonus ? `(${roll.bonus}) + 5` : "5";
  }
  if (actor.itemTypes.race?.some(item => aasimar(item) && automationEnabled("origins", item))) {
    system.traits.dr.value.add("radiant");
    system.traits.dr.value.add("necrotic");
  }
  if (feats.some(item => item.flags?.[MODULE]?.barbarianFeature === "primal-knowledge" && automationEnabled("barbarian", item))) {
    for (const [tier, key] of Object.entries(actor.flags?.[MODULE]?.barbarianSkills ?? {})) {
      if (key && actor.classes?.barbarian?.system.levels >= Number(tier) && system.skills[key]?.value < 1) system.skills[key].value = 1;
    }
  }
}

const oldAlert = new Set(["DlaF70f5d02a0551", "DlaBgEdf905058dd"]);
const oldResistance = new Set(["DlaR49212dd37a2d", "DlaRe6604abbe9dd", "DlaR071a68eab14b", "DlaR50632c26320e",
  "DlaR890c3bcd7ee7", "DlaR2a0198153a94", "DlaR782c8e2b5499"]);

export function obsoleteEffect(effect) {
  const item = effect.parent;
  if (!effect.transfer || !item?.flags?.[MODULE]?.contentLocale) return false;
  const changes = effect.system?.changes ?? [];
  if (oldAlert.has(effect.id) && alert(item)) return changes.length === 1 && changes[0].type === "add"
    && ["system.attributes.init.bonus", "system.attributes.init.roll.bonus"].includes(changes[0].key)
    && String(changes[0].value) === "5";
  return oldResistance.has(effect.id) && aasimar(item) && changes.length === 2
    && ["radiant", "necrotic"].every(value => changes.some(change =>
      change.type === "add" && change.key === "system.traits.dr.value" && change.value === value));
}

export function registerPassiveCleanup(supported) {
  async function clean(actor) {
    if (!supported() || !game.user.isActiveGM || actor?.type !== "character" || actor.pack) return;
    for (const item of [...actor.itemTypes.feat, ...actor.itemTypes.race]) {
      const ids = item.effects.filter(obsoleteEffect).map(effect => effect.id);
      if (ids.length) await item.deleteEmbeddedDocuments("ActiveEffect", ids);
    }
  }
  const migrate = actor => clean(actor).catch(error => console.warn(MODULE, "Passive migration", error));
  Hooks.once("ready", async () => {
    if (game.user.isActiveGM && supported()) for (const actor of game.actors) await migrate(actor);
  });
  Hooks.on("canvasReady", async canvas => {
    for (const token of canvas.tokens?.placeables ?? []) if (token.actor?.isToken) await migrate(token.actor);
  });
  Hooks.on("createItem", item => {
    if (item.actor && item.effects?.some(obsoleteEffect)) void migrate(item.actor);
  });
}
