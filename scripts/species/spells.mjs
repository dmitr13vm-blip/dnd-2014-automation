import { automationEnabled, MODULE, requirementMode } from "../rule-config.mjs";
import { readDocument, runOnce } from "../paladin/foundry.mjs";
import { edition, PACK, tr } from "./choices.mjs";

const utilityPackets = [PACK, `${MODULE}.origins-2014`, `${MODULE}.feats-2014`, `${MODULE}.monk-2014`, `${MODULE}.barbarian-2014`];
let knownSpells;

export function extraRacialSpells() {
  knownSpells ??= Promise.all(utilityPackets.map(p => game.packs.get(p)?.getDocuments({ type: "spell" }) ?? []))
    .then(results => results.flat().filter(item => item.type === "spell"))
    .catch(error => { knownSpells = undefined; throw error; });
  return knownSpells;
}

const noMaterial = new Set(["faerie-fire", "mage-hand", "nondetection", "jump", "misty-step", "shield", "detect-thoughts",
  "magic-mouth", "snare", "alarm", "arcane-lock"]);
const innate = spell => spell.type === "spell" && spell.getFlag(MODULE, "speciesInnate");

function grantSpell(advancement, item) {
  const race = advancement.item;
  const data = edition(race);
  if (!data || item.type !== "spell") return;
  const key = item.system.identifier;
  const props = new Set(item.system.properties);
  const mark = data.spells?.[key] ?? {};
  const changes = {
    [`flags.${MODULE}.originSpell`]: true, [`flags.${MODULE}.speciesInnate`]: {
      source: race.id, withSlots: Boolean(mark.slots), key, bonusUses: mark.bonusUses, targetType: mark.targetType,
      level: mark.level
    }
  };
  if (mark.removeMaterial || ["mark-of-warding", "mark-of-scribing"].includes(data.option) && noMaterial.has(key)
    || ["duergar", "deep-gnome"].includes(data.family) && key === "nondetection") {
    props.delete("material");
  }
  if (mark.self) {
    changes["system.target.affects.type"] = "self";
    changes["system.target.affects.count"] = "";
    changes["system.range.units"] = "self";
    for (const a of item.system.activities) {
      if (a._source.target?.override) changes[`system.activities.${a.id}.target.affects.type`] = "self";
    }
  }
  if (data.option === "mark-of-making" && key === "magic-weapon") props.delete("concentration");
  if (mark.level) changes["flags.dnd5e.spellLevel"] = { base: item.system.level, value: mark.level };
  if (mark.enlargeOnly) changes[`flags.${MODULE}.speciesEnlargeOnly`] = true;
  changes["system.properties"] = [...props];
  item.updateSource(changes);
}

async function syncSlots(actor) {
  if (!actor?.isOwner || !actor.itemTypes.spell) return;
  const grants = actor.itemTypes.spell.filter(innate).filter(item => item.getFlag(MODULE, "speciesInnate")?.withSlots);
  const existing = actor.itemTypes.spell.filter(item => item.getFlag(MODULE, "speciesSlot"));
  const extras = [];
  for (const spell of actor.itemTypes.spell.filter(innate)) {
    const data = spell.getFlag(MODULE, "speciesInnate");
    if (!data.bonusUses || spell.system.activities.some(a => a.activation.type === "bonus")) continue;
    const activity = spell.system.activities.find(a => a.type === "utility");
    if (!activity) continue;
    const clone = activity.toObject();
    clone._id = dnd5e.utils.staticID("dlaRacialBonusWard");
    clone.name = tr("Quick ward", "Быстрая защита");
    clone.activation = { type: "bonus", value: 1, override: true };
    clone.consumption = { spellSlot: false, targets: [{ type: "itemUses", target: "", value: "1" }] };
    extras.push({ _id: spell.id, [`system.activities.${clone._id}`]: clone, "system.uses.max": data.bonusUses,
      "system.uses.recovery": [{ period: "lr", type: "recoverAll" }] });
  }
  if (extras.length) await actor.updateEmbeddedDocuments("Item", extras);
  const retained = new Set(grants.map(item => item.id));
  const drops = existing.filter(item => !retained.has(item.getFlag(MODULE, "speciesSlot"))).map(item => item.id);
  if (drops.length) await actor.deleteEmbeddedDocuments("Item", drops);
  const additions = grants.filter(item => !existing.some(other => other.getFlag(MODULE, "speciesSlot") === item.id));
  if (!additions.length) return;
  const slots = additions.map(item => {
    const data = item.toObject();
    delete data._id;
    delete data.folder;
    data.flags ??= {};
    data.flags.dnd5e ??= {};
    delete data.flags.dnd5e.advancementOrigin;
    delete data.flags.dnd5e.advancementRoot;
    delete data.flags.dnd5e.spellLevel;
    delete data.flags[MODULE].speciesInnate;
    data.flags[MODULE].speciesSlot = item.id;
    data.system.method = "spell";
    data.system.uses = { max: "", spent: 0, recovery: [] };
    const source = actor.items.get(item.getFlag(MODULE, "speciesInnate").source);
    data.system.sourceItem = `race:${source?.system.identifier ?? "ancestry"}`;
    for (const a of Object.values(data.system.activities)) {
      a.consumption ??= {};
      a.consumption.spellSlot = true;
      a.consumption.targets = (a.consumption.targets ?? []).filter(row => row.type !== "itemUses");
    }
    return data;
  });
  await actor.createEmbeddedDocuments("Item", slots);
}

function checkSnake(activity, message) {
  if (activity.item.getFlag(MODULE, "speciesInnate")?.targetType !== "snake" || requirementMode(activity.item) === "effects") return;
  const records = message?.data?.system?.targets ?? [];
  if (!records.length) return;
  const invalid = records.some(entry => {
    const actor = readDocument(entry.token)?.actor ?? readDocument(entry.actor);
    const type = actor?.system.details.type;
    const hint = `${actor?.name ?? ""} ${type?.subtype ?? ""}`;
    return type?.value !== "beast" || !/snake|serpent|зме|удав|гадюк/i.test(hint);
  });
  if (invalid && requirementMode(activity.item) === "strict") {
    ui.notifications.warn(tr("This innate spell targets snakes.", "Это врождённое заклинание действует на змей."));
    return false;
  }
}

function spellBonuses(activity, usage, message) {
  const spell = activity.item;
  const data = spell.getFlag(MODULE, "speciesInnate");
  if (!data || !automationEnabled("origins", spell)) return;
  if (checkSnake(activity, message) === false) return false;
  if (spell.getFlag(MODULE, "speciesEnlargeOnly")) usage.dlaSpellChoice = "enlarge";
}

export function registerSpeciesSpells(supported) {
  Hooks.on("dnd5e.advancementCreateItemData", (advancement, item) => { if (supported()) grantSpell(advancement, item); });
  Hooks.on("dnd5e.advancementManagerComplete", ({ actor }) => {
    if (supported()) void runOnce(`${actor.uuid}.species-spells`, () => syncSlots(actor));
  });
  Hooks.on("deleteItem", (item, _options, userId) => {
    if (supported() && game.user.id === userId && innate(item) && item.actor?.isOwner) {
      void runOnce(`${item.actor.uuid}.species-spells`, () => syncSlots(item.actor));
    }
  });
  Hooks.on("dnd5e.preUseActivity", (activity, usage, _dialog, message) => {
    if (supported()) return spellBonuses(activity, usage, message);
  });
}
