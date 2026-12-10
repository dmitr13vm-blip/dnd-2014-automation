import { automationEnabled } from "../rule-config.mjs";
import { measureWithin } from "../geometry.mjs";
import { activeToken, availableUses, noTotalCover, readDocument, runOnce, spendUses } from "../paladin/foundry.mjs";
import { MODULE } from "../paladin/rules.mjs";
import { chooseFor } from "../paladin/decisions.mjs";
import { reactionAvailable } from "../paladin/combat.mjs";
import { rollSpellSave } from "../paladin/spell-saves.mjs";
import { inheritedRollMode } from "../chat-mode.mjs";
import { barbarianSave, chooseValue, damageRoll, featRollMark, movedToward, readMessageSource } from "./effects.mjs";
import { chooseWeaponAttack } from "./paths.mjs";
import {
  barbarianLevel, damageBonus, feature, isIncapacitated, isOwnTurn, rageEffect, rageState, rule,
  setting, turnKey
} from "./rules.mjs";
import { rollWildSurge, wildThorns } from "./wild-magic.mjs";

const RAW = Symbol("damageForSpiritShield");
const SHIELD = Symbol("barbarianSpiritShield");
const resolved = new Set();

function used(actor, key, turn) {
  return actor.getFlag(MODULE, `barbarianOnce.${key}`) === turn;
}

function recordUse(actor, keys, turn) {
  if (!keys.length) return;
  return actor.update(Object.fromEntries(keys.map(key => [`flags.${MODULE}.barbarianOnce.${key}`, turn])));
}

function isNatural(activity) {
  return activity.item.getFlag(MODULE, "barbarianWeapon")?.startsWith("beast-");
}

function hasSpikes(actor) {
  return actor.itemTypes.equipment?.some(item => item.system.equipped && item.system.identifier === "spiked-armor");
}

export async function barbarianDamageRiders(attack, activity, targets, untargeted) {
  const { actor, item } = activity;
  if (!actor?.effects || !automationEnabled("barbarian", item)
    || (!rageEffect(actor) && !actor.effects.some(effect => effect.getFlag(MODULE, "barbarianHunt")))) return { rolls: [] };
  const source = attack.getAssociatedToken?.() ?? activeToken(actor);
  const ownTurn = isOwnTurn(actor, source);
  const turn = turnKey(actor, source);
  const state = rageState(actor);
  const keys = [];
  const rolls = [];
  const melee = activity.getActionType(attack.system.mode) === "mwak";
  if (state && ownTurn && item.type === "weapon" && !used(actor, "divineFury", turn)
    && state.divine && feature(actor, "divine-fury") && (targets.length || untargeted)) {
    const flat = Math.floor(barbarianLevel(actor) / 2);
    rolls.push({ parts: ["1d6", String(flat)], data: {}, options: { type: state.divine, types: [state.divine], properties: ["mgc"] } });
    keys.push("divineFury");
  }
  if (state && feature(actor, "giant-havoc") && item.type === "weapon" && !melee && attack.system.ability === "str"
    && (item.system.properties.has("thr") || state.weapon === item.id) && !item.getFlag(MODULE, "barbarianWeapon")) {
    if (await chooseFor(actor, "barbarian-crushing-throw", { amount: damageBonus(actor) })) {
      const type = state.weapon === item.id ? state.element : [...item.system.damage.base.types][0];
      if (type) rolls.push({ parts: [String(damageBonus(actor))], data: {}, options: { type, types: [type] } });
    }
  }
  const hunt = actor.effects.find(effect => {
    const mark = effect.getFlag(MODULE, "barbarianHunt");
    return mark && !effect.disabled && !effect.duration?.expired && rageState(readDocument(mark.origin))?.id === mark.rage;
  });
  const primary = state?.element && state.weapon === item.id ? state.element : [...(item.system.damage?.base?.types ?? [])][0];
  if (hunt && primary && !used(actor, "hunt", turn) && await chooseFor(actor, "barbarian-hunt-damage", { target: targets[0]?.name ?? setting("UnknownTarget") })) {
    rolls.push({ parts: ["1d6"], data: {}, options: { type: primary, types: [primary] } });
    keys.push("hunt");
  }
  return { rolls, commit: () => recordUse(actor, keys, turn) };
}

async function ancestralProtectors(actor, source, target, turn) {
  const item = feature(actor, "ancestral-protectors");
  const state = rageState(actor);
  if (!item || !state || !source || !target?.actor?.isOwner || !isOwnTurn(actor, source)
    || used(actor, "ancestors", turn)) return;
  await featRollMark(item, target, "barbarianAncestors", { sourceActor: actor.uuid, rage: state.id });
  await recordUse(actor, ["ancestors"], turn);
}

async function infectiousFury(item, target, attack) {
  const actor = item.actor;
  const choice = await chooseFor(actor, "barbarian-infectious-fury", { target: target.name });
  if (!choice || !await spendUses(item, 1)) return;
  const { ability, dc } = barbarianSave(item, "wis");
  const save = await rollSpellSave(target, { ability, dc, origin: attack, ruleDocument: item });
  if (!save || save.total >= dc) return;
  const mode = await chooseValue(item.name, [["damage", setting("FuryPsychic")], ["attack", setting("FuryAttack")]]);
  if (mode === "damage" && target.actor.isOwner) return damageRoll(item, target, "2d12", "psychic", { origin: attack });
  if (mode === "attack" && reactionAvailable(target)) {
    const source = activeToken(actor);
    const candidates = [...target.parent.tokens].filter(token => token !== target && token.actor && !token.hidden
      && source && noTotalCover(source, token) && measureWithin(target, token, 5));
    const pick = await chooseValue(item.name, candidates.map(t => [t.uuid, t.name]));
    const victim = candidates.find(token => token.uuid === pick);
    const attacks = target.actor.itemTypes.weapon.filter(weapon => weapon.system.equipped)
      .flatMap(weapon => weapon.system.activities.filter(a => a.type === "attack" && a.getActionType() === "mwak"));
    if (victim && attacks.length) await chooseFor(target.actor, "barbarian-forced-attack", { token: victim.uuid, target: victim.name },
      { reaction: true, choices: attacks.map(activity => ({ id: activity.uuid, name: activity.item.name })) });
  }
}

async function processTargetedAttack(attack, activity, source, targets, recordedTurn) {
  const actor = activity.actor;
  const target = targets[0];
  if (!source || !target || !game.user.isActiveGM) return;
  await ancestralProtectors(actor, source, target, recordedTurn);
  const melee = activity.getActionType(attack.system.mode) === "mwak";
  const fury = feature(actor, "infectious-fury");
  if (fury && rageEffect(actor) && isNatural(activity) && availableUses(fury)) {
    await infectiousFury(fury, target, attack);
  }
  for (const victim of targets) {
    await wildThorns(victim, source, attack);
    const storm = feature(victim.actor, "raging-storm");
    if (storm && rageState(victim.actor)?.environment === "desert" && measureWithin(source, victim, 10)
      && await chooseFor(victim.actor, "barbarian-desert-retort", { target: source.name }, { reaction: true })) {
      await damageRoll(storm, source, String(Math.floor(barbarianLevel(victim.actor) / 2)), "fire", { save: "dex", origin: attack, group: "storm-retaliation" });
    }
    const retaliation = melee && feature(victim.actor, "spiked-retribution");
    if (retaliation && hasSpikes(victim.actor) && rageEffect(victim.actor) && !isIncapacitated(victim.actor)
      && source.actor.isOwner && measureWithin(victim, source, 5)) {
      await damageRoll(retaliation, source, String(rule(retaliation, "barbarian-paths", "spikedDamage", 3)), "piercing", { origin: attack });
    }
  }
  const storm = feature(actor, "raging-storm");
  if (storm && rageState(actor)?.environment === "sea" && measureWithin(source, target, 10)
    && await chooseFor(actor, "barbarian-sea-retort", { target: target.name }, { reaction: true })) {
    const { ability, dc } = barbarianSave(storm, "str", { group: "storm-sea-retaliation" });
    const save = await rollSpellSave(target, { ability, dc, origin: attack, ruleDocument: storm });
    if (save && save.total < dc && target.actor.isOwner) await target.actor.toggleStatusEffect("prone", { active: true });
  }
}

export async function handleBarbarianHit(attack, activity, targets, untargeted) {
  if (!automationEnabled("barbarian", activity.item)) return;
  const actor = activity.actor;
  if (!rageEffect(actor) && !targets.some(row => {
    const victim = readDocument(row.token)?.actor;
    return rageEffect(victim);
  })) return;
  const source = attack.getAssociatedToken?.() ?? activeToken(actor);
  const hit = targets[0];
  const target = readDocument(hit?.token);
  const turn = turnKey(actor, source);
  if (target && rageEffect(actor) && activity.getActionType(attack.system.mode) === "mwak") {
    const tiger = source && feature(actor, "totem-14-tiger") && source.getFlag?.(MODULE, "barbarianMovementTurn") === turn
      && movedToward(source, target, 20) && ["tiny", "sm", "med", "lg"].includes(target.actor.system.traits.size);
    await actor.setFlag(MODULE, "barbarianLastHit", { turn, token: target.uuid, message: attack.id, tiger: !!tiger });
  }
  const beast = activity.item.getFlag(MODULE, "barbarianWeapon");
  const state = rageState(actor);
  const hp = actor.system.attributes.hp;
  if (state && beast === "beast-bite" && (hit || untargeted) && hp.value < hp.max / 2 && !used(actor, "beastBite", turn)) {
    await actor.applyDamage([{ type: "healing", value: actor.system.attributes.prof }], { only: "healing" });
    await recordUse(actor, ["beastBite"], turn);
  }
  if (target && source && (feature(actor, "ancestral-protectors") || feature(actor, "infectious-fury")
    || feature(actor, "raging-storm") || targets.some(row => {
      const victim = readDocument(row.token)?.actor;
      return feature(victim, "wild-surge") || feature(victim, "raging-storm") || feature(victim, "spiked-retribution");
    }))) {
    await attack.setFlag(MODULE, "barbarianHits", { turn, tokens: targets.map(row => row.token) });
  }
}

export async function followUpClaws(item) {
  const actor = item.actor;
  const trigger = actor.getFlag(MODULE, "barbarianClawTrigger");
  const turn = turnKey(actor);
  if (rageState(actor)?.form !== "claws" || trigger?.turn !== turn || used(actor, "beastClaw", turn)) return;
  const roll = await chooseWeaponAttack(item, readDocument(trigger.token), "beast-claws", { dlaActivation: "special" });
  if (roll?.length) await recordUse(actor, ["beastClaw"], turn);
}

export async function tryBeastTail(attack, victim, source, record) {
  const actor = victim.actor;
  if (!feature(actor, "form-of-the-beast") || rageState(actor)?.form !== "tail" || !measureWithin(victim, source, 10)
    || !noTotalCover(victim, source) || actor.statuses.has("blinded") || source.actor.statuses.has("invisible")
    || !Number.isFinite(record.ac) || !await chooseFor(actor, "barbarian-tail-defense", { target: actor.name }, { reaction: true })) return false;
  const roll = await new Roll("1d8").evaluate();
  await roll.toMessage({ flavor: setting("TailDefense"), speaker: ChatMessage.getSpeaker({ actor }) },
    { messageMode: inheritedRollMode(attack) });
  return attack.rolls[0].total < record.ac + roll.total;
}

function damageMessage(options) {
  return options.originatingMessage ?? options.origin;
}

function spiritGuards(actor) {
  const target = activeToken(actor);
  if (!target) return [];
  return [...target.parent.tokens].filter(source => source !== target && source.actor && rageEffect(source.actor)
    && feature(source.actor, "spirit-shield") && !isIncapacitated(source.actor) && reactionAvailable(source)
    && !source.actor.statuses.has("blinded") && !target.actor.statuses.has("invisible")
    && measureWithin(source, target, 30) && noTotalCover(source, target));
}

function secondaryResistance(actor, damages, options) {
  if (options.ignore === true || options.multiplier === 0 || options.dlaBarbarianSecondary) return;
  const attacker = readMessageSource(damageMessage(options), options);
  const attack = damageMessage(options)?.getOriginatingMessage?.();
  const ancestors = attack?.type === "attack" && attacker?.actor.effects.some(effect => {
    const mark = effect.getFlag(MODULE, "barbarianAncestors");
    return mark && !effect.disabled && !effect.duration?.expired && mark.sourceActor !== actor.uuid
      && rageState(readDocument(mark.sourceActor))?.id === mark.rage;
  });
  const target = activeToken(actor);
  const guards = target && [...target.parent.tokens].map(source => {
    const state = rageState(source.actor);
    if (!state?.stormGuards?.includes(target.uuid) || !measureWithin(source, target, 10) || !noTotalCover(source, target)) return;
    return { desert: "fire", sea: "lightning", tundra: "cold" }[state.environment];
  }).filter(Boolean);
  if (!ancestors && !guards?.length) return;
  for (const part of damages) {
    if (!(part.type in CONFIG.DND5E.damageTypes) || part.active?.resistance || part.value <= 0) continue;
    if (ancestors || guards.includes(part.type)) {
      const half = Math.floor(part.value / 2);
      damages.amount -= part.value - half;
      part.value = half;
    }
  }
}

async function resolveSpiritShield(actor, amount, options, guards) {
  let reduction = 0;
  let guard;
  for (const source of guards) {
    const item = feature(source.actor, "spirit-shield");
    if (!item || !await chooseFor(source.actor, "barbarian-spirit-shield", { target: actor.name, amount }, { reaction: true })) continue;
    const level = barbarianLevel(source.actor);
    const formula = rule(item, "barbarian-paths", "spiritShield", `${level >= 14 ? 4 : level >= 10 ? 3 : 2}d6`);
    const roll = await new Roll(formula).evaluate();
    await roll.toMessage({ flavor: item.name, speaker: ChatMessage.getSpeaker({ actor: source.actor }) },
      { messageMode: damageMessage(options) ? inheritedRollMode(damageMessage(options)) : CONFIG.Dice.BasicRoll.getMessageMode() });
    reduction = Math.min(roll.total, amount);
    guard = source;
    break;
  }
  await actor.applyDamage(options[RAW], { ...options, [SHIELD]: reduction });
  if (guard && reduction && feature(guard.actor, "vengeful-ancestors")) {
    const message = damageMessage(options);
    const attacker = readMessageSource(message, options);
    if (message?.getOriginatingMessage?.()?.type === "attack" && attacker?.actor.isOwner) {
      await attacker.actor.applyDamage([{ type: "force", value: reduction }], { isDelta: true, dlaBarbarianSecondary: true });
    }
  }
}

export function registerPathCombat(supported) {
  Hooks.on("updateChatMessage", (attack, changes) => {
    const hit = changes.flags?.[MODULE]?.barbarianHits ?? changes[`flags.${MODULE}.barbarianHits`];
    if (!hit || !supported() || !game.user.isActiveGM || attack.type !== "attack" || resolved.has(attack.id)) return;
    const activity = attack.getAssociatedActivity();
    if (!activity?.actor?.testUserPermission(attack.author, "OWNER")) return;
    const origin = attack.getAssociatedToken() ?? activeToken(activity.actor);
    const descriptors = attack.system.evaluatedTargets ?? [];
    const resolution = attack.getFlag(MODULE, "paladinAttackResolution");
    const targets = hit.tokens.flatMap(uuid => {
      const record = descriptors.find(target => target.token === uuid);
      const token = readDocument(uuid);
      return record && !resolution?.misses.includes(uuid) && (!record.isMiss || resolution?.hits.includes(uuid))
        && token?.actor?.isOwner ? [token] : [];
    });
    if (!origin || !targets.length) return;
    if (resolved.size >= 300) resolved.delete(resolved.values().next().value);
    resolved.add(attack.id);
    void runOnce(`${attack.id}.barbarian-hit`, () => processTargetedAttack(attack, activity, origin, targets, hit.turn));
  });
  Hooks.on("dnd5e.preCalculateDamage", (actor, parts, options) => {
    if (supported() && !options[RAW] && actor.isOwner && !options.dlaBarbarianSecondary && spiritGuards(actor).length) {
      options[RAW] = parts.map(part => ({ ...part }));
    }
  });
  Hooks.on("dnd5e.calculateDamage", (actor, damages, options) => {
    if (!supported()) return;
    secondaryResistance(actor, damages, options);
    if (options[SHIELD] > 0) damages.amount = Math.max(0, damages.amount - options[SHIELD]);
  });
  Hooks.on("dnd5e.preApplyDamage", (actor, amount, changes, options) => {
    if (!supported() || amount <= 0 || options[SHIELD] !== undefined || !options[RAW]) return;
    const guards = spiritGuards(actor);
    if (!guards.length) return;
    void runOnce(`${actor.uuid}.spirit-shield`, () => resolveSpiritShield(actor, amount, options, guards));
    return false;
  });
}

export async function pathDamageTaken(actor, amount, options) {
  const victim = activeToken(actor);
  const attack = damageMessage(options);
  const source = readMessageSource(attack, options);
  const item = feature(actor, "retaliation");
  if (victim && source && item && !options.dlaBarbarianSecondary && measureWithin(victim, source, 5)) {
    await actor.setFlag(MODULE, "barbarianLastDamage", { turn: turnKey(actor, victim), source: source.uuid });
    const choices = actor.itemTypes.weapon.filter(weapon => weapon.system.equipped)
      .flatMap(weapon => weapon.system.activities.filter(a => a.type === "attack" && a.getActionType() === "mwak"));
    if (choices.length) await chooseFor(actor, "barbarian-retaliation", { token: source.uuid, target: source.name },
      { reaction: true, choices: choices.map(a => ({ id: a.uuid, name: a.item.name })) });
  }

  if (amount > 0 && rageEffect(actor) && feature(actor, "unstable-backlash") && reactionAvailable(victim)
    && await chooseFor(actor, "barbarian-unstable-backlash", {}, { reaction: true })) await rollWildSurge(actor);
}
