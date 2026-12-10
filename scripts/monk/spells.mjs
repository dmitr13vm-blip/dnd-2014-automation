import { automationEnabled } from "../rule-config.mjs";
import { runOnce } from "../paladin/foundry.mjs";
import { chooseValue } from "../barbarian/effects.mjs";
import { addItem, monkDocument } from "./progression.mjs";
import { classItem, feature, ki, kiAvailable, kiCost, monkLevel, monkRule, monkText, MODULE, optionalKiCap, turnKey, isOwnTurn } from "./rules.mjs";

const SHADOW = new Set(["darkness", "darkvision", "pass-without-trace", "silence"]);

export function monkSpell(item) {
  return item?.type === "spell" && item.getFlag(MODULE, "monkSpell") && automationEnabled("monk", item);
}

export async function castMonkSpell(actor, key, { cost, scaling=0, bonus=false, target, recordAction=true }={}) {
  const item = actor.itemTypes.spell.find(item => item.system.identifier === key && item.getFlag(MODULE, "monkSpell"))
    ?? await addItem(actor, key);
  if (!item) return;
  const activity = item.system.activities.contents[0];
  if (!activity) return;
  const config = { dlaMonkCast: { cost, bonus, recordAction }, scaling, consume: { spellSlot: false } };
  await activity.use(config, {}, target ? { data: { system: { targets: [target] } } } : {});
}

export async function castDiscipline(item) {
  const { spell, cost: base } = item.getFlag(MODULE, "monkDiscipline");
  const cost = kiCost(item, base, "monk-discipline");
  const pool = kiAvailable(item.actor);
  if (pool < cost) {
    ui.notifications.warn(monkText("NotEnoughKi", { amount: cost }));
    return;
  }
  const spellItem = await monkDocument(spell);
  if (!spellItem) return;
  const max = Math.max(cost, Math.min(pool, monkRule(item, "maxKi", optionalKiCap(monkLevel(item.actor)), "monk-discipline")));
  const eligible = spellItem.system.properties.has("scaling") || spellItem.system.activities.some(a =>
    a.type === "save" && (a.damage.parts.some(d => d.scaling?.mode) || String(a.target.affects.count).includes("@")));
  const selection = eligible && max > cost ? await chooseValue(item.name, Array.from({ length: max - cost + 1 }, (_, i) =>
    [String(cost + i), monkText("CastAt", { level: spellItem.system.level + i, cost: cost + i })])) : String(cost);
  if (!selection) return;
  await castMonkSpell(item.actor, spell, { cost: Number(selection), scaling: Number(selection) - cost });
}

export function registerMonkSpells(supported) {
  Hooks.on("dnd5e.preUseActivity", (activity, usage) => {
    const { item, actor } = activity;
    if (!supported() || !monkSpell(item) || !classItem(actor)) return;
    const source = item.system.identifier;
    if (SHADOW.has(source)) usage.dlaMonkCast = { cost: kiCost(feature(actor, "shadow-arts"), 2), recordAction: true };
    if (source !== "minor-illusion" && !usage.dlaMonkCast) {
      ui.notifications.warn(monkText("UseDiscipline"));
      return false;
    }
    if (kiAvailable(actor) < (usage.dlaMonkCast?.cost ?? 0)) {
      ui.notifications.warn(monkText("NotEnoughKi", { amount: usage.dlaMonkCast.cost }));
      return false;
    }
    if (usage.consume !== false) (usage.consume ??= {}).spellSlot = false;
  });
  Hooks.on("dnd5e.activityConsumption", (activity, usage, _message, updates) => {
    if (!supported() || !monkSpell(activity.item) || usage.consume === false || !usage.dlaMonkCast?.cost) return;
    const pool = ki(activity.actor);
    const cost = usage.dlaMonkCast.cost;
    if (!pool || kiAvailable(activity.actor) < cost) {
      ui.notifications.warn(monkText("NotEnoughKi", { amount: cost }));
      return false;
    }
    updates.item.push({ _id: pool.id, "system.uses.spent": pool.system.uses.spent + cost });
  });
  Hooks.on("dnd5e.postUseActivity", (activity, usage) => {
    if (!supported() || !monkSpell(activity.item) || !usage.dlaMonkCast?.cost
      || usage.consume === false || !isOwnTurn(activity.actor) || usage.dlaMonkCast.bonus) return;
    void runOnce(`${activity.actor.uuid}.ki-spell`, () => activity.actor.setFlag(MODULE, "monkKiAction", turnKey(activity.actor)));
  });
}
