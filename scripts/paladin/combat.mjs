import { noteSpent, reactionRecorded } from "./turn-actions.mjs";
import { passesRule, requirementMode, ruleValue } from "../rule-config.mjs";
import {
  MODULE, duelingApplies, equipped, greatWeaponApplies, isMeleeWeapon, paladinLevel, rerollWeaponDice, styleItem
} from "./rules.mjs";
import { activeToken, confirmRule, form, local, noTotalCover, readDocument, select, targetTokens, warn } from "./foundry.mjs";

function actorEffects(actor, key) {
  return actor.effects?.filter(effect => !effect.disabled && !effect.isSuppressed
    && !effect.system?.expired && effect.getFlag(MODULE, "oath")?.key === key) ?? [];
}

function oathEffect(actor, key, predicate) {
  return actorEffects(actor, key).find(effect => {
    const data = effect.getFlag(MODULE, "oath");
    return data.expires > game.time.worldTime && predicate(data);
  });
}

export function updateWeaponDamage(process, roll) {
  const { actor, item } = process.subject ?? {};
  if (!actor || !roll.base || !item || paladinLevel(actor) < 2) return;
  const mode = process.attackMode ?? item.system.attackModes?.[0]?.value;
  const dueling = styleItem(actor, "dueling");
  if (dueling && passesRule(duelingApplies(actor, item, mode), dueling) && isMeleeWeapon(item)) {
    roll.data.dlaDueling = ruleValue("dueling", "bonus", dueling);
    roll.parts.push("@dlaDueling");
  }
  const great = styleItem(actor, "great-weapon-fighting");
  if (great && isMeleeWeapon(item) && passesRule(greatWeaponApplies(item, mode, process.subject.getActionType(mode)), great)) {
    roll.parts[0] = rerollWeaponDice(roll.parts[0], ruleValue("great-weapon-fighting", "threshold", great));
  }
  if (isSacredWeapon(actor, item)) {
    const properties = new Set(roll.options?.properties ?? []);
    properties.add("mgc");
    roll.options ??= {};
    roll.options.properties = [...properties];
  }
}

function isSacredWeapon(actor, item) {
  return item && !actor.statuses?.has("unconscious") && !actor.statuses?.has("dead")
    && oathEffect(actor, "sacred-weapon", data => data.item === item.id);
}

function reactionCycle(token) {
  const combat = game.combats.active;
  if (!combat?.started || (combat.scene && combat.scene !== token.parent)) {
    return `outside.${Math.floor(game.time.worldTime / 6)}`;
  }
  const position = combat.turns.findIndex(combatant => combatant.tokenId === token.id);
  if (position < 0) return `outside.${Math.floor(game.time.worldTime / 6)}`;
  return `${combat.id}.${combat.round - (combat.turn < position ? 1 : 0)}`;
}

function canProtect(token) {
  const actor = token.actor;
  const style = actor && styleItem(actor, "protection");
  return actor && paladinLevel(actor) >= 2 && style && (!ruleValue("protection", "requireShield", style) || equipped(actor, ["shield"]))
    && !["incapacitated", "unconscious", "dead", "stunned", "paralyzed", "petrified", "blinded"]
      .some(status => actor.statuses.has(status))
    && !actorEffects(actor, "turned").length;
}

export function reactionAvailable(source) {
  if (!source?.actor) return false;
  const actor = source.actor;
  const cycle = reactionCycle(source);
  const mark = actor.getFlag(MODULE, "protection");
  return !actor.statuses?.has("noReactions") && !reactionRecorded(source) && actor.getFlag(MODULE, "reactionCycle") !== cycle
    && !(mark?.cycle === cycle && reactionSpent(mark.id));
}

export async function reserveReaction(source, document=source?.actor) {
  if (!source?.actor || !await confirmRule(reactionAvailable(source), "ReactionSpent", undefined, document)) return false;
  await source.actor.setFlag(MODULE, "reactionCycle", reactionCycle(source));
  await noteSpent(source.actor, "reaction", source);
  return true;
}

function reactionSpent(id) {
  return game.messages.some(message => message.getFlag(MODULE, "protectionUsed") === id);
}

export async function activateProtection(actor) {
  const source = activeToken(actor);
  const style = styleItem(actor, "protection");
  if (!source || !style) return warn("NeedShield");
  if (!await confirmRule(canProtect(source), "NeedShield", undefined, style)) return;
  const cycle = reactionCycle(source);
  const canReact = reactionAvailable(source);
  if (!await confirmRule(canReact, "ReactionSpent", undefined, style)) return;
  const range = ruleValue("protection", "range", style, 5);
  const candidates = [...source.parent.tokens].filter(token => token !== source && token.actor && (!token.hidden || game.user.isGM));
  const defenders = requirementMode(style) === "strict" ? targetTokens(source, range, token => candidates.includes(token)) : candidates;
  const attackers = [...source.parent.tokens].filter(token => token !== source && token.actor
    && (token.object?.isVisible || game.user.isGM)
    && !token.actor.statuses.has("invisible") && noTotalCover(source, token));
  if (!defenders.length || !attackers.length) return warn("InvalidTarget");
  const choice = await form(local("Style.protection"),
    `<p>${local("ProtectionPrompt")}</p>`
    + select("protected", local("Target"), defenders.map(token => [token.id, token.name]))
    + select("attacker", local("Attacker"), attackers.map(token => [token.id, token.name])));
  if (!choice) return;
  const target = defenders.find(token => token.id === choice.get("protected"));
  const attacker = attackers.find(token => token.id === choice.get("attacker"));
  if (!target || !attacker || target === attacker) return warn("InvalidTarget");
  const inRange = targetTokens(source, range).includes(target);
  if (!await confirmRule(inRange, "InvalidTarget", undefined, style)) return;

  await actor.setFlag(MODULE, "protection", {
    id: foundry.utils.randomID(), cycle: reactionCycle(source), source: source.uuid,
    target: target.uuid, attacker: attacker.uuid, override: !inRange || !canReact || !canProtect(source)
  });
  ui.notifications.info(local("ProtectionReady", { target: target.name, attacker: attacker.name }));
}

export function configureAttack(config, _dialog, message) {
  const actor = config.subject?.actor;
  if (!actor) return;
  const targets = message.data?.system?.targets ?? [];
  if (targets.length !== 1) return;
  const [target] = targets;
  if (oathEffect(actor, "vow-of-enmity", data => data.target === target.token)) {
    for (const roll of config.rolls) roll.options.advantage = true;
  }
  const source = activeToken(actor);
  const victim = readDocument(target.token);
  if (!source || !victim || victim.parent !== source.parent || source.actor.statuses.has("invisible")) return;

  for (const protector of victim.parent.tokens) {
    if (protector === victim || protector === source || !protector.actor) continue;
    const mark = protector.actor.getFlag(MODULE, "protection");
    const style = styleItem(protector.actor, "protection");
    if (!style || mark?.source !== protector.uuid || mark.attacker !== source.uuid || mark.target !== victim.uuid
      || mark.cycle !== reactionCycle(protector) || reactionSpent(mark.id)) continue;
    const valid = canProtect(protector) && targetTokens(victim, ruleValue("protection", "range", style, 5)).includes(protector)
      && reactionAvailable(protector) && noTotalCover(protector, source);
    if (!passesRule(valid, style) && !(mark.override && requirementMode(style) === "warn")) continue;
    for (const roll of config.rolls) roll.options.disadvantage = true;
    foundry.utils.setProperty(message.data, `flags.${MODULE}.protectionUsed`, mark.id);
    break;
  }
}

export function addSacredWeaponAttack(process, roll) {
  const { actor, item } = process.subject ?? {};
  if (!actor || !isSacredWeapon(actor, item)) return;
  roll.data.dlaSacredWeapon = Math.max(1, actor.system.abilities.cha.mod);
  roll.parts.push("@dlaSacredWeapon");
}

export function smiteReceipt(actor) {
  const combat = game.combats.active;
  return game.messages.contents.findLast(message => {
    const receipt = message.getFlag(MODULE, "smiteReceipt");
    return receipt?.actor === actor.uuid && receipt.combat === (combat?.id ?? null)
      && receipt.round === combat?.round && receipt.turn === combat?.turn
      && game.time.worldTime - receipt.time <= 6;
  });
}
