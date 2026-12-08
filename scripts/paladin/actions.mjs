import { activePower } from "./progression.mjs";
import { waitForAttack } from "../weapon-combat.mjs";
import {
  MODULE, STYLES, healingCost, isHolySenseKind, isLayOnHandsTarget, paladinLevel
} from "./rules.mjs";
import {
  activeToken, availableUses, escape, form, local, noTotalCover, paladinDocuments,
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

function treatment(source, target, request) {
  if (!target || !isLayOnHandsTarget(target.actor) || !targetTokens(source, 5).includes(target)
    || !noTotalCover(source, target)) return null;
  const effects = statusEffects(target.actor).filter(effect => request.effectIds.includes(effect.id));
  const hp = target.actor.system.attributes.hp;
  return { healing: Math.min(request.healing, Math.max(0, hp.max - hp.value)), effects };
}

async function applyTreatment(item, source, target, request) {
  const values = treatment(source, target, request);
  if (!values || values.effects.length !== request.effectIds.length) return warn("InvalidTarget");
  const { healing, effects } = values;
  const cost = healingCost(healing, effects.length, availableUses(item));
  if (!cost) return warn("InvalidHealing");
  if (!(await spendUses(item, cost))) return;
  try {
    if (healing) await target.actor.applyDamage([{ type: "healing", value: healing }], { only: "healing" });
    if (effects.length) await target.actor.deleteEmbeddedDocuments("ActiveEffect", effects.map(effect => effect.id));
  } catch (error) {
    await item.update({ "system.uses.spent": Math.max(0, item.system.uses.spent - cost) });
    throw error;
  }

  const summary = local("HealingApplied", { target: target.name, healing, remedies: effects.length, cost });
  await sendNotice(item.actor, `<p>${escape(summary)}</p>`);
  return true;
}

export async function layOnHands(item) {
  if (!availableUses(item)) return warn("NoUses");
  const source = activeToken(item.actor);
  const candidates = targetTokens(source, 5, token => isLayOnHandsTarget(token.actor) && knowsTarget(token))
    .filter(token => noTotalCover(source, token));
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

  const effects = statusEffects(target.actor);
  const remaining = availableUses(item);
  const hp = target.actor.system.attributes.hp;
  const max = Math.min(remaining, Math.max(0, hp.max - hp.value));
  const input = effects.map(effect => `<label class="form-group"><input type="checkbox" name="effect"
    value="${escape(effect.id)}"> ${escape(effect.name)} · 5</label>`).join("");
  const choice = await form(local("LayOnHands"), `<p>${escape(local("HealingPool", { remaining }))}</p>
    ${field(local("Healing"), effects.length ? 0 : max, max)}${input}`);
  if (!choice) return;
  const request = { healing: Number(choice.get("healing")), effectIds: [...new Set(choice.getAll("effect"))] };
  if (!healingCost(request.healing, request.effectIds.length, remaining)) return warn("InvalidHealing");

  if (target.actor.isOwner) return applyTreatment(item, source, target, request);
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
  if (await applyTreatment(item, source, target, request)) await message.setFlag(MODULE, "healingApplied", true);
}

function relativePosition(source, target) {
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

function collectSense(source) {
  return targetTokens(source, 60, target => target !== source).flatMap(target => {
    const kind = target.actor.system.details?.type?.value;
    const site = target.getFlag(MODULE, "divinePresence");
    if ((!isHolySenseKind(kind) && !["consecrated", "desecrated"].includes(site)) || !noTotalCover(source, target)) return [];
    return [{
      id: target.id,
      text: `${local(`Presence.${isHolySenseKind(kind) ? kind : site}`)} · ${relativePosition(source, target)}`
    }];
  });
}

async function reportSense(actor, source, force=false) {
  const info = senseReports.get(actor.uuid);
  if (!info) return;
  const presences = collectSense(source);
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
  const combat = game.combats.active;
  const combatant = combat?.started ? combat.combatants.find(entry => entry.tokenId === source.id) : null;
  senseReports.set(actor.uuid, {
    source, combatId: combatant ? combat.id : null, combatantId: combatant?.id,
    beganRound: combat?.round, nextTurn: false, expires: game.time.worldTime + 12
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
  if (oldStyle && (!optional || ![4, 8, 12, 16, 19].includes(level) || replacements.includes(level))) {
    return warn("StyleAlreadyChosen");
  }
  const owned = new Set(actor.itemTypes.feat.map(item => item.system.identifier));
  const documents = (await paladinDocuments({ type: "feat" })).filter(item => {
    const style = item.getFlag(MODULE, "paladinStyle");
    return style && (STYLES.includes(style) || optional) && !owned.has(item.system.identifier);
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

export async function chooseOathDocument() {
  const documents = (await paladinDocuments({ type: "subclass" })).filter(item =>
    item.getFlag(MODULE, "paladinOath") && (item.system.identifier !== "oathbreaker" || game.user.isGM));
  if (!documents.length) return warn("NoOaths");
  const choice = await form(local("SacredOath"), select("oath", local("SacredOath"),
    documents.map(item => [item.id, local(`Oath.${item.system.identifier}`)])));
  return documents.find(item => item.id === choice?.get("oath"));
}

export async function chooseOath(actor) {
  if (hasOath(actor)) return warn("OathAlreadyChosen");
  const selected = await chooseOathDocument();
  if (!selected || hasOath(actor)) return;

  // Grant our package's level 3 features to an existing actor as well as native advancement on a fresh actor.
  await copyFromCompendium(actor, selected);
  const pack = game.packs.get(`${MODULE}.paladin-2014`);
  const grants = [...selected.system.advancement.values()].filter(advance =>
    advance.type === "ItemGrant" && advance.level <= paladinLevel(actor));
  const ids = grants.flatMap(grant => grant.configuration.items.map(row => row.uuid.split(".").at(-1)));
  for (const id of ids) {
    const feature = await pack.getDocument(id);
    if (feature && !actor.items.some(item => item.system.identifier === feature.system.identifier)) {
      await copyFromCompendium(actor, feature);
    }
  }
}

export async function extraAttack(actor) {
  if (!activeToken(actor)) return warn("SelectPaladin");
  let activities = [...actor.items].flatMap(item => {
    if (item.type !== "weapon" || !item.system.equipped || !item.system.quantity) return [];
    return [...item.system.activities].filter(activity => activity.type === "attack");
  });
  if (!activities.length) return warn("NoWeapon");

  const count = activePower(actor, "invincible-conqueror") ? 3 : 2;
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
