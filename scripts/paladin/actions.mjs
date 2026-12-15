import { optionAllowed, sourceAllowed } from "../sources.mjs";
import { noteSpent } from "./turn-actions.mjs";
import { passesRule, requirementMode, ruleValue } from "../rule-config.mjs";
import { activePower, lateRule } from "./progression.mjs";
import { waitForAttack } from "../weapon-combat.mjs";
import {
  MODULE, STYLES, healingCost, isHolySenseKind, isLayOnHandsTarget, paladinLevel
} from "./rules.mjs";
import {
  activeToken, confirmRule, availableUses, escape, form, local, noTotalCover, paladinDocuments,
  readDocument, runOnce, select, sendNotice, spendUses, targetDescriptor, targetTokens, warn
} from "./foundry.mjs";

import { blessedWarrior, paladinOptions } from "./optional.mjs";

const senseReports = new Map();

function field(label, value, max) {
  return `<label class="form-group"><span>${escape(label)}</span>
    <input name="healing" type="number" step="1" min="0" max="${max}" value="${value}"></label>`;
}

function statusEffects(actor) {
  return actor.effects.filter(effect => !effect.disabled && !effect.isSuppressed
    && (effect.statuses.has("diseased") || effect.statuses.has("poisoned")));
}

function knowsTarget(token) {
  return game.user.isGM || token.object?.isVisible || token.actor?.isOwner;
}

function rangeFor(item, group, fallback) {
  const values = [...(item.system.activities ?? [])];
  const activity = values.find(candidate => candidate.range?.units === "ft" || candidate.range?.units === "touch");
  const native = activity?.range.units === "touch" ? 5 : Number(activity?.range.value);
  return ruleValue(group, "distance", item, native || fallback);
}

function layOnHandsEligible(item, source, target) {
  const creature = target?.actor;
  return !!creature?.system.attributes?.hp
    && (isLayOnHandsTarget(creature) || ruleValue("lay-on-hands", "healUndead", item))
    && targetTokens(source, rangeFor(item, "lay-on-hands", 5)).includes(target) && noTotalCover(source, target);
}

function treatment(target, request) {
  const hp = target?.actor.system.attributes?.hp;
  if (!hp) return null;
  const effects = statusEffects(target.actor).filter(effect => request.effectIds.includes(effect.id));
  return { healing: Math.min(request.healing, Math.max(0, (hp.effectiveMax ?? hp.max) - hp.value)), effects };
}

async function applyTreatment(item, source, target, request) {
  if (!target || source?.parent !== target.parent) return warn("InvalidTarget");
  if (!(request.override && requirementMode(item) === "warn")
    && !await confirmRule(layOnHandsEligible(item, source, target), "InvalidTarget", undefined, item)) return;
  const values = treatment(target, request);
  if (!values || values.effects.length !== request.effectIds.length) return warn("InvalidTarget");
  const { healing, effects } = values;
  const remedy = Math.trunc(ruleValue("lay-on-hands", "remedyCost", item));
  const cost = healingCost(healing, effects.length, Infinity, remedy);
  if (cost === null) return warn("InvalidHealing");
  const consumed = Math.min(cost, availableUses(item));
  if (!(await spendUses(item, cost))) return;
  try {
    if (healing) await target.actor.applyDamage([{ type: "healing", value: healing }], { only: "healing" });
    if (effects.length) await target.actor.deleteEmbeddedDocuments("ActiveEffect", effects.map(effect => effect.id));
  } catch (error) {
    if (consumed) await item.update({ "system.uses.spent": Math.max(0, item.system.uses.spent - consumed) });
    throw error;
  }

  const summary = local("HealingApplied", { target: target.name, healing, remedies: effects.length, cost: consumed });
  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor: item.actor, token: source }),
    content: `<p>${escape(summary)}</p>`,
    flags: { [MODULE]: { activityVisual: { kind: "healing", target: target.uuid } } }
  });
  return true;
}

export async function layOnHands(item) {
  const mode = requirementMode(item);
  const remaining = availableUses(item);
  const remedy = Math.trunc(ruleValue("lay-on-hands", "remedyCost", item));
  if (!remaining && remedy > 0 && mode === "strict") return warn("NoUses");
  const source = activeToken(item.actor);
  const candidates = [...(source?.parent.tokens ?? [])].filter(token => token.actor?.system.attributes?.hp && knowsTarget(token)
    && (mode !== "strict" || layOnHandsEligible(item, source, token)));
  if (!candidates.length) return warn("InvalidTarget");
  const targets = [...game.user.targets];
  let target = candidates.find(token => token === targets[0]?.document && targets.length === 1);
  if (!target) {
    const choice = await form(local("LayOnHands"), select("token", local("Target"),
      candidates.map(token => [token.id, token.name])));
    if (!choice) return;
    target = candidates.find(token => token.id === choice.get("token"));
  }
  if (!target) return warn("InvalidTarget");
  const eligible = layOnHandsEligible(item, source, target);
  if (!await confirmRule(eligible, "InvalidTarget", undefined, item)) return;

  const effects = statusEffects(target.actor);
  const hp = target.actor.system.attributes.hp;
  const max = Math.min(mode === "strict" ? remaining : Infinity, Math.max(0, (hp.effectiveMax ?? hp.max) - hp.value));
  const input = effects.map(effect => `<label class="form-group"><input type="checkbox" name="effect"
    value="${escape(effect.id)}"> ${escape(effect.name)} · ${remedy}</label>`).join("");
  const choice = await form(local("LayOnHands"), `<p>${escape(local("HealingPool", { remaining }))}</p>
    ${field(local("Healing"), effects.length ? 0 : max, max)}${input}`);
  if (!choice) return;
  const request = { healing: Number(choice.get("healing")), effectIds: [...new Set(choice.getAll("effect"))],
    override: !eligible && mode === "warn" };
  if (healingCost(request.healing, request.effectIds.length, mode === "strict" ? remaining : Infinity, remedy) === null) {
    return warn("InvalidHealing");
  }
  if (target.actor.isOwner) {
    if (await applyTreatment(item, source, target, request)) await noteSpent(item.actor, "action", source);
    return;
  }
  const message = await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor: item.actor }),
    content: `<p>${escape(local("HealingRequested", { target: target.name }))}</p>`,
    whisper: ChatMessage.getWhisperRecipients("GM").map(user => user.id),
    flags: { [MODULE]: { healingRequest: { ...request, item: item.uuid, source: source.uuid, target: target.uuid } } }
  });
  if (message) ui.notifications.info(local("RequestSent"));
}

export async function approveHealing(message) {
  if (!game.user.isGM || message.getFlag(MODULE, "healingApplied")) return;
  const request = message.getFlag(MODULE, "healingRequest");
  const item = readDocument(request?.item);
  const source = readDocument(request?.source);
  const target = readDocument(request?.target);
  if (item?.system.identifier !== "lay-on-hands" || source?.actor !== item.actor || paladinLevel(item.actor) < 1
    || !item.actor.testUserPermission(message.author, CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER)) return warn("InvalidTarget");
  if (await applyTreatment(item, source, target, request)) {
    await message.setFlag(MODULE, "healingApplied", true);
    await noteSpent(item.actor, "action", source);
  }
}

export function relativePosition(source, target) {
  const a = source.getCenterPoint();
  const b = target.getCenterPoint();
  const grid = source.parent.grid;
  const distance = (pixels) => Math.round(Math.abs(pixels) / grid.size * grid.distance * 10) / 10;
  return local("SenseLocation", {
    horizontal: distance(b.x - a.x), eastWest: local(b.x >= a.x ? "East" : "West"),
    vertical: distance(b.y - a.y), northSouth: local(b.y >= a.y ? "South" : "North"),
    elevation: target.elevation, units: grid.units
  });
}

function collectSense(source, item) {
  return targetTokens(source, rangeFor(item, "divine-sense", 60), target => target !== source).flatMap(target => {
    const kind = target.actor.system.details?.type?.value;
    const site = target.getFlag(MODULE, "divinePresence");
    if ((!isHolySenseKind(kind) && !["consecrated", "desecrated"].includes(site)) || (ruleValue("divine-sense", "blockCover", item) && !passesRule(noTotalCover(source, target), item))) return [];
    return [{
      id: target.id,
      text: `${local(`Presence.${isHolySenseKind(kind) ? kind : site}`)} · ${relativePosition(source, target)}`
    }];
  });
}

async function reportSense(actor, source, force=false) {
  const info = senseReports.get(actor.uuid);
  if (!info) return;
  const presences = collectSense(source, info.item);
  const fingerprint = JSON.stringify(presences);
  if (!force && fingerprint === info.fingerprint) return;
  info.fingerprint = fingerprint;
  const content = presences.length
    ? `<ul>${presences.map(entry => `<li>${escape(entry.text)}</li>`).join("")}</ul>`
    : `<p>${escape(local("SenseNone"))}</p>`;
  const whisper = new Set([game.user.id, ...ChatMessage.getWhisperRecipients("GM").map(user => user.id)]);
  await sendNotice(actor, content, [...whisper]);
}

export async function divineSense(item) {
  const actor = item.actor;
  const source = activeToken(actor);
  if (!source) return warn("SelectPaladin");
  if (!(await spendUses(item, 1))) return;
  await noteSpent(actor, "action", source);
  const combat = game.combats.active;
  const combatant = combat?.started ? combat.combatants.find(entry => entry.tokenId === source.id) : null;
  senseReports.set(actor.uuid, {
    source, item, combatId: combatant ? combat.id : null, combatantId: combatant?.id,
    beganRound: combat?.round, nextTurn: false, expires: game.time.worldTime + ruleValue("divine-sense", "duration", item)
  });
  await reportSense(actor, source, true);
}

export function updateSenses() {
  for (const [id, info] of senseReports) {
    const { source } = info;
    if (!source.actor || source.parent.tokens.get(source.id) !== source) {
      senseReports.delete(id);
      continue;
    }
    const combat = info.combatId ? game.combats.get(info.combatId) : null;
    if (combat?.started && combat.combatants.has(info.combatantId)) {
      if (combat.round > info.beganRound && combat.combatant?.id === info.combatantId) info.nextTurn = true;
      if (info.nextTurn && combat.combatant?.id !== info.combatantId) {
        senseReports.delete(id);
        continue;
      }
    } else if (game.time.worldTime >= info.expires) {
      senseReports.delete(id);
      continue;
    }
    void runOnce(`${id}.sense-report`, () => reportSense(source.actor, source));
  }
}

async function copyFromCompendium(actor, document) {
  const data = document.toObject();
  delete data._id;
  data._stats = { compendiumSource: document.uuid };
  await actor.createEmbeddedDocuments("Item", [data]);
}

export async function chooseStyle(actor) {
  const level = paladinLevel(actor);
  const optional = paladinOptions();
  const oldStyle = actor.itemTypes.feat.find(item => item.flags?.[MODULE]?.paladinStyle);
  const replacements = actor.getFlag(MODULE, "martialVersatility") ?? [];
  if (oldStyle && (!optionAllowed("paladin", "martial-versatility") || ![4, 8, 12, 16, 19].includes(level) || replacements.includes(level))) {
    return warn("StyleAlreadyChosen");
  }
  const owned = new Set(actor.itemTypes.feat.map(item => item.system.identifier));
  const documents = (await paladinDocuments({ type: "feat" })).filter(item => {
    const style = item.getFlag(MODULE, "paladinStyle");
    return sourceAllowed(item) && style && (STYLES.includes(style) || optional) && !owned.has(item.system.identifier);
  });
  if (!documents.length) return warn("StyleAlreadyChosen");
  const choice = await form(local("FightingStyle"), select("style", local("FightingStyle"),
    documents.map(item => [item.id, local(`Style.${item.system.identifier}`)])));
  const selected = documents.find(item => item.id === choice?.get("style"));
  if (!selected) return;
  await copyFromCompendium(actor, selected);
  if (oldStyle) {
    await actor.deleteEmbeddedDocuments("Item", [oldStyle.id]);
    await actor.setFlag(MODULE, "martialVersatility", [...replacements, level]);
    if (oldStyle.system.identifier === "blessed-warrior") {
      const spells = actor.itemTypes.spell.filter(item => item.getFlag(MODULE, "blessedWarriorPrepared"));
      if (spells.length) await actor.deleteEmbeddedDocuments("Item", spells.map(item => item.id));
    }
  }
  if (selected.system.identifier === "blessed-warrior") await blessedWarrior(actor);
}

export function hasOath(actor) {
  return actor.itemTypes.subclass?.some(item => item.system.classIdentifier === "paladin");
}

export const OATH_ADVANCEMENT = "DlaPalOathAdv003";

export async function oathDocuments() {
  return (await paladinDocuments({ type: "subclass" })).filter(item =>
    item.getFlag(MODULE, "paladinOath") && (item.system.identifier !== "oathbreaker" || game.user.isGM));
}

export function chooseOath(actor) {
  if (!actor.isOwner) return;
  if (hasOath(actor)) return warn("OathAlreadyChosen");
  const item = actor.classes?.paladin;
  const Manager = dnd5e.applications.advancement.AdvancementManager;
  const manager = new Manager(actor);
  const clone = manager.clone.items.get(item?.id);
  const advancement = clone?.advancement.byType.Subclass?.find(entry => entry.id === OATH_ADVANCEMENT);
  if (!advancement || paladinLevel(actor) < advancement.level) return warn("NoOaths");
  const flow = Manager.flowsForLevel(clone, advancement.level).find(entry => entry.advancement.id === advancement.id);
  if (!flow) return warn("NoOaths");
  manager.steps.push({ type: "forward", flow });
  return manager.render(true);
}

export async function extraAttack(actor) {
  if (!activeToken(actor)) return warn("SelectPaladin");
  let activities = [...actor.items].flatMap(item => {
    if (item.type !== "weapon" || !item.system.equipped || !item.system.quantity) return [];
    return [...item.system.activities].filter(activity => activity.type === "attack");
  });
  if (!activities.length) return warn("NoWeapon");

  const item = actor.itemTypes.feat.find(feature => feature.system.identifier === "extra-attack") ?? actor;
  const bonus = activePower(actor, "invincible-conqueror") ? lateRule(actor, "invincible-conqueror", "attacks") : 0;
  const count = Math.trunc(ruleValue("extra-attack", "attacks", item) + bonus);
  for (let index = 1; index <= count; index++) {
    const choice = await form(local("AttackNumber", { index, count }), select("activity", local("Weapon"),
      activities.map((attack, i) => [i, `${attack.item.name} · ${attack.name}`])));
    if (!choice) return;
    const attack = activities[Number(choice.get("activity"))];
    const rolls = await attack?.rollAttack();
    if (!rolls?.length) return;
    await waitForAttack(rolls[0].parent);
    const weapon = attack.item;
    if (weapon.getFlag(MODULE, "legacyWeapon") === "net") return;
    activities = activities.filter(next => next.item.getFlag(MODULE, "legacyWeapon") !== "net"
      && next.item.system.quantity > 0
      && (next.item !== weapon || !weapon.system.properties?.has("lod")));
    if (!activities.length) return;
  }
}
