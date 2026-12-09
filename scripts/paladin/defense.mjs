import { ruleValue } from "../rule-config.mjs";
import { enqueue, local, runOnce } from "./foundry.mjs";
import { MODULE, styleItem } from "./rules.mjs";

const FORMULAS = "system.attributes.ac.formulas";
const TRACKING = "defenseFormula";
const FLAG = `flags.${MODULE}.${TRACKING}`;
const formulaFor = item => {
  const bonus = ruleValue("defense", "bonus", item);
  return `@attributes.ac.armor + @attributes.ac.clamped.dex ${bonus < 0 ? "-" : "+"} ${Math.abs(bonus)}`;
};
const queues = new Map();

function sourceFormulas(actor) {
  return actor.system._source.attributes.ac.formulas ?? [];
}

function nativeMatch(formula, item) {
  return formula.armored === true && formula.shielded == null
    && formula.formula?.replace(/\s/g, "") === formulaFor(item).replace(/\s/g, "");
}

function oldBonus(item) {
  return item.effects.find(effect => effect.id === "DlaDefenseAC0001" || effect.getFlag(MODULE, "defenseAC"));
}

function canReplace(effect) {
  const changes = effect.system.changes;
  return changes.length === 1 && changes[0].key === "system.attributes.ac.bonus"
    && changes[0].type === "add" && ["1", "+1"].includes(String(changes[0].value).trim());
}

export async function syncDefense(actor) {
  if (!actor.isOwner) return;
  const item = styleItem(actor, "defense");
  const marker = actor.getFlag(MODULE, TRACKING);
  const existing = sourceFormulas(actor);
  if (!item) {
    if (!marker) return;
    const changes = { [`flags.${MODULE}.-=${TRACKING}`]: null };
    if (Number.isInteger(marker.index)) changes[FORMULAS] = existing.filter((_entry, i) => i !== marker.index);
    await actor.update(changes, { dlaDefenseSync: true });
    return;
  }
  const legacy = oldBonus(item);
  if (legacy && !canReplace(legacy)) return;
  if (!marker) {
    // Older copies whose bonus was removed stay manually configured.
    if (!legacy && !item.getFlag(MODULE, "nativeDefense")) return;
    // An equivalent formula already added by the GM belongs to that actor independently of the feat.
    const manual = existing.some(formula => nativeMatch(formula, item));
    const entry = { label: local("DefenseFormula"), formula: formulaFor(item), armored: true, shielded: null };
    await actor.update({
      ...(manual ? {} : { [FORMULAS]: [...existing, entry] }),
      [FLAG]: { index: manual ? null : existing.length }
    }, { dlaDefenseSync: true });
  }
  if (legacy) await legacy.delete();
}

function trackDefenseEdit(actor, changes, options) {
  if (options?.dlaDefenseSync) return;
  const marker = actor.getFlag(MODULE, TRACKING);
  if (!Number.isInteger(marker?.index)) return;
  const next = changes[FORMULAS] ?? foundry.utils.getProperty(changes, FORMULAS);
  if (!Array.isArray(next)) return;
  const previous = sourceFormulas(actor);
  const tracked = previous[marker.index];
  if (!tracked) return;

  // Native formula entries have a label and a position, with no persistent document ID.
  const sameEntry = (a, b) => a.label === b?.label && a.formula === b.formula
    && a.armored === b.armored && a.shielded === b.shielded;
  let index = next.findIndex(entry => sameEntry(tracked, entry));
  if (index < 0 && next.length >= previous.length) {
    index = next.findIndex(entry => entry.label === tracked.label && !!tracked.label);
    if (index < 0 && next.length === previous.length
      && previous.every((entry, i) => i === marker.index || sameEntry(entry, next[i]))) index = marker.index;
  }
  const updated = index < 0 ? null : index;
  if (updated !== marker.index) foundry.utils.setProperty(changes, FLAG, { index: updated });
}

export function registerDefense(supported) {
  const sync = actor => void enqueue(queues, actor.uuid,
    () => runOnce(`${actor.uuid}.defense-formula`, () => syncDefense(actor)));
  Hooks.on("renderCharacterActorSheet", ({ actor }) => {
    if (supported() && actor?.isOwner && (styleItem(actor, "defense") || actor.getFlag(MODULE, TRACKING))) sync(actor);
  });
  for (const hook of ["createItem", "deleteItem"]) {
    Hooks.on(hook, (item, _options, userId) => {
      if (supported() && userId === game.user.id && item.actor?.isOwner && item.getFlag(MODULE, "paladinStyle") === "defense") {
        sync(item.actor);
      }
    });
  }
  Hooks.on("preUpdateActor", (actor, changes, options) => {
    if (supported()) trackDefenseEdit(actor, changes, options);
  });
}
