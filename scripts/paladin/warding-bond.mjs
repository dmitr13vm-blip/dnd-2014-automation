import { measureWithin } from "../geometry.mjs";
import { activeToken, confirmRule, enqueue, escape, local, readDocument, runOnce } from "./foundry.mjs";
import { automationEnabled, passesRule, requirementMode, ruleValue } from "../rule-config.mjs";
import { MODULE } from "./rules.mjs";

const KEY = "warding-bond";
const TRANSFER = Symbol("wardingBondTransfer");
const queues = new Map();

function active(effect) {
  return !effect.disabled && !effect.isSuppressed && !effect.duration?.expired;
}

function ward(actor) {
  return actor?.effects?.find(effect => active(effect) && effect.getFlag(MODULE, "spellEffect")?.key === KEY);
}

function link(actor) {
  return actor?.effects?.find(effect => active(effect) && effect.getFlag(MODULE, "bondSource"));
}

function optionsFor(caster, effect) {
  const data = effect?.getFlag?.(MODULE, "spellEffect");
  const document = readDocument(data?.item ?? effect?.origin) ?? caster?.itemTypes?.spell?.find(item => item.system.identifier === KEY)
    ?? caster;
  return { document, value: field => ruleValue(KEY, field, document) };
}

function inRange(source, target, { value, document }) {
  if (!source || !target) return true;
  return source.parent === target.parent && passesRule(measureWithin(source, target, value("distance")), document);
}

async function clear(actor) {
  for (const effect of [ward(actor), link(actor)].filter(Boolean)) {
    if (effect.isOwner) await effect.delete();
  }
}

export async function attachWardingBond(caster, target, sourceToken, apply, spell) {
  if (!target || !caster.isOwner || (sourceToken && sourceToken.parent !== target.parent)) return;
  if (!automationEnabled("spells", spell ?? caster)) return;
  await clear(caster);
  await clear(target.actor);
  const effect = await apply();
  if (!effect) return;
  const duration = effect.toObject().duration;
  await caster.createEmbeddedDocuments("ActiveEffect", [{
    name: effect.name, img: effect.img, type: "base", origin: effect.origin,
    duration, system: { changes: [] },
    flags: { [MODULE]: { bondSource: effect.uuid, bondTokens: { source: sourceToken?.uuid, target: target.uuid } } }
  }]);
}

const PREFIX = `flags.${MODULE}.bondDamage`;

function receipts(changes) {
  const values = { ...(changes.flags?.[MODULE]?.bondDamage ?? {}), ...(changes[PREFIX] ?? {}) };
  for (const [path, value] of Object.entries(changes)) {
    if (!path.startsWith(`${PREFIX}.`)) continue;
    const [id, key] = path.slice(PREFIX.length + 1).split(".");
    if (key) (values[id] ??= {})[key] = value;
    else if (typeof value === "object") values[id] = value;
  }
  return values;
}

function recordWardDamage(actor, amount, changes) {
  if (!(amount > 0) || Object.keys(receipts(changes)).length) return;
  const effect = ward(actor);
  if (!effect) return;
  const data = effect.getFlag(MODULE, "spellEffect");
  const caster = readDocument(data.source);
  const sourceEffect = link(caster);
  const tokens = sourceEffect?.getFlag(MODULE, "bondTokens");
  if (!caster) return;
  const settings = optionsFor(caster, effect);
  if (!automationEnabled("spells", settings.document) || settings.value("breakAtZero") && caster.system.attributes.hp.value <= 0 && requirementMode(settings.document) === "strict") return;
  if (!inRange(readDocument(tokens?.source) ?? activeToken(caster), readDocument(tokens?.target) ?? activeToken(actor), settings)
    && !(requirementMode(settings.document) === "warn" && sourceEffect?.getFlag(MODULE, "bondRangeOverride"))) return;
  const share = Math.trunc(amount * settings.value("transfer") / 100);
  if (share <= 0) return;
  const id = foundry.utils.randomID();
  changes[`${PREFIX}.${id}`] = { ward: effect.id, caster: caster.uuid, amount: share };
}

function damageReceipt(actor, amount, changes, options) {
  if (!options[TRANSFER]) return recordWardDamage(actor, amount, changes);
  const id = options[TRANSFER];
  if (actor.getFlag(MODULE, `bondApplied.${id}`)) return false;
  changes[`flags.${MODULE}.bondApplied.${id}`] = true;
}

function directHPDamage(actor, changes) {
  const effect = ward(actor);
  if (!effect || !optionsFor(readDocument(effect.getFlag(MODULE, "spellEffect").source), effect).value("shareManualHP")) return;
  const hp = actor.system.attributes.hp;
  const updates = foundry.utils.flattenObject(changes);
  const hpFields = Object.keys(updates).filter(key => key !== "_id");
  if (!hpFields.length || hpFields.some(key => !["system.attributes.hp.value", "system.attributes.hp.temp"].includes(key))) return;
  const loss = ["value", "temp"].reduce((total, key) => {
    const next = updates[`system.attributes.hp.${key}`];
    return total + (Number.isFinite(next) ? Math.max(0, hp[key] - next) : 0);
  }, 0);
  recordWardDamage(actor, loss, changes);
}

async function transfer(target, id, receipt) {
  const caster = readDocument(receipt.caster);
  const effect = target.effects.get(receipt.ward);
  const recorded = target.getFlag(MODULE, `bondDamage.${id}`);
  if (!caster?.isOwner || !effect || effect.getFlag(MODULE, "spellEffect")?.source !== caster.uuid
    || recorded?.amount !== receipt.amount || !Number.isSafeInteger(receipt.amount) || receipt.amount <= 0) return;
  if (!caster.getFlag(MODULE, `bondApplied.${id}`)) {
    // The target has already applied its own resistances. Copy the resulting amount once.
    await caster.applyDamage(receipt.amount, { isDelta: true, [TRANSFER]: id });
    if (caster.getFlag(MODULE, `bondApplied.${id}`) && typeof ChatMessage.create === "function") {
      const content = escape(local("WardingBondDamage", { caster: caster.name, target: target.name, amount: receipt.amount }));
      const cast = game.messages.get(effect.getFlag(MODULE, "spellEffect").cast);
      await ChatMessage.create({ content: `<p>${content}</p>`, speaker: ChatMessage.getSpeaker({ actor: caster }),
        whisper: cast?.whisper, blind: cast?.blind });
    }
  }
  if (caster.system.attributes.hp.value === 0) {
    await runOnce(`${caster.uuid}.bond-break`, () => checkZero(caster, effect));
  }
}

async function checkZero(caster, wardEffect) {
  const settings = optionsFor(caster, wardEffect);
  if (!settings.value("breakAtZero") || !automationEnabled("spells", settings.document)) return;
  if (requirementMode(settings.document) === "effects") return;
  const effect = link(caster);
  if (!effect || effect.getFlag(MODULE, "bondZeroOverride")) return;
  if (await confirmRule(false, "WardingBondZero", { caster: caster.name }, settings.document)) {
    if (caster.effects.has(effect.id)) await effect.setFlag(MODULE, "bondZeroOverride", true);
  } else await clear(caster);
}

async function checkDistance(caster, effect, tokens, settings) {
  const source = readDocument(tokens.source) ?? activeToken(caster);
  const target = readDocument(tokens.target);
  const override = effect.getFlag(MODULE, "bondRangeOverride");
  if (inRange(source, target, settings)) {
    if (override) await effect.unsetFlag(MODULE, "bondRangeOverride");
    return;
  }
  if (requirementMode(settings.document) === "warn" && source?.parent === target?.parent) {
    if (override) return;
    if (await confirmRule(false, "WardingBondRange", { distance: settings.value("distance") }, settings.document)) {
      if (caster.effects.has(effect.id)) await effect.setFlag(MODULE, "bondRangeOverride", true);
      return;
    }
  }
  await clear(caster);
}

function authority(userId) {
  return (game.users.activeGM?.id ?? userId) === game.user.id;
}

export function registerWardingBond(supported) {
  Hooks.on("dnd5e.preApplyDamage", (...args) => { if (supported()) return damageReceipt(...args); });
  Hooks.on("preUpdateActor", (actor, changes) => { if (supported()) directHPDamage(actor, changes); });
  Hooks.on("updateActor", (actor, changes, _options, userId) => {
    if (!supported() || !authority(userId)) return;
    for (const [id, data] of Object.entries(receipts(changes))) {
      if (data?.caster) void enqueue(queues, data.caster,
        () => runOnce(`${actor.uuid}.${id}.bond-transfer`, () => transfer(actor, id, data)));
    }
    const source = link(actor);
    const linked = readDocument(source?.getFlag(MODULE, "bondSource"));
    if (actor.isOwner && source && actor.system.attributes.hp.value > 0 && source.getFlag(MODULE, "bondZeroOverride")) {
      void runOnce(`${source.uuid}.bond-reset-zero`, () => source.unsetFlag(MODULE, "bondZeroOverride"));
    }
    if (actor.isOwner && source && actor.system.attributes.hp.value === 0
      && optionsFor(actor, linked).value("breakAtZero") && !Object.keys(receipts(changes)).length) {
      void runOnce(`${actor.uuid}.bond-break`, () => checkZero(actor, linked));
    }
  });
  const partner = effect => {
    const target = readDocument(effect.getFlag(MODULE, "bondSource"));
    if (target) return target;
    const mark = effect.getFlag(MODULE, "spellEffect");
    const caster = mark?.key === KEY ? readDocument(mark.source) : null;
    return caster?.effects.find(entry => entry.getFlag(MODULE, "bondSource") === effect.uuid);
  };
  Hooks.on("deleteActiveEffect", (effect, _options, userId) => {
    if (!supported() || !authority(userId)) return;
    const related = partner(effect);
    if (related?.isOwner) void runOnce(`${related.uuid}.bond-delete`, () => related.delete());
  });
  Hooks.on("updateActiveEffect", (effect, changed, _options, userId) => {
    if (!supported() || !authority(userId) || typeof changed.disabled !== "boolean") return;
    const related = partner(effect);
    if (related?.isOwner && related.disabled !== changed.disabled) {
      void runOnce(`${related.uuid}.bond-toggle`, () => related.update({ disabled: changed.disabled }));
    }
  });
  Hooks.on("updateToken", (token, changed, _options, userId) => {
    if (!supported() || !authority(userId) || !token.actor || !["x", "y", "elevation"].some(key => key in changed)) return;
    const recipient = ward(token.actor);
    const caster = recipient ? readDocument(recipient.getFlag(MODULE, "spellEffect").source) : token.actor;
    const effect = link(caster);
    const tokens = effect?.getFlag(MODULE, "bondTokens");
    const settings = optionsFor(caster, recipient ?? readDocument(effect?.getFlag(MODULE, "bondSource")));
    if (tokens && automationEnabled("spells", settings.document)) {
      void runOnce(`${effect.uuid}.bond-range`, () => checkDistance(caster, effect, tokens, settings));
    }
  });
}
