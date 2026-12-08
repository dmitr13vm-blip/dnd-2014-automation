import {
  MODULE, duelingApplies, equipped, greatWeaponApplies, paladinLevel, rerollWeaponDice, styleItem
} from "./rules.mjs";
import { activeToken, form, local, noTotalCover, readDocument, select, targetTokens, warn } from "./foundry.mjs";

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

export function syncDefense(actor) {
  const item = styleItem(actor, "defense");
  const effect = item?.effects.find(effect => effect.getFlag(MODULE, "defenseAC") || effect.id === "DlaDefenseAC0001");
  if (!effect || !actor.isOwner) return;
  const disable = !equipped(actor, ["light", "medium", "heavy"]);
  if (effect.disabled !== disable) return effect.update({ disabled: disable });
}

export function updateWeaponDamage(process, roll) {
  const { actor, item } = process.subject ?? {};
  if (!actor || !roll.base || !item || paladinLevel(actor) < 2) return;
  const mode = process.attackMode ?? item.system.attackModes?.[0]?.value;
  if (styleItem(actor, "dueling") && duelingApplies(actor, item, mode)) {
    roll.data.dlaDueling = 2;
    roll.parts.push("@dlaDueling");
  }
  if (styleItem(actor, "great-weapon-fighting") && greatWeaponApplies(item, mode, process.subject.getActionType(mode))) {
    roll.parts[0] = rerollWeaponDice(roll.parts[0]);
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
  return actor && paladinLevel(actor) >= 2 && styleItem(actor, "protection") && equipped(actor, ["shield"])
    && !["incapacitated", "unconscious", "dead", "stunned", "paralyzed", "petrified", "blinded"]
      .some(status => actor.statuses.has(status))
    && !actorEffects(actor, "turned").length;
}

export function reactionAvailable(source) {
  if (!source?.actor) return false;
  const actor = source.actor;
  const cycle = reactionCycle(source);
  const mark = actor.getFlag(MODULE, "protection");
  return actor.getFlag(MODULE, "reactionCycle") !== cycle
    && !(mark?.cycle === cycle && reactionSpent(mark.id));
}

export async function reserveReaction(source) {
  if (!reactionAvailable(source)) return warn("ReactionSpent");
  await source.actor.setFlag(MODULE, "reactionCycle", reactionCycle(source));
  return true;
}

function reactionSpent(id) {
  return game.messages.some(message => message.getFlag(MODULE, "protectionUsed") === id);
}

export async function activateProtection(actor) {
  const source = activeToken(actor);
  if (!source || !canProtect(source)) return warn("NeedShield");
  const cycle = reactionCycle(source);
  const old = actor.getFlag(MODULE, "protection");
  if (actor.getFlag(MODULE, "reactionCycle") === cycle
    || (old?.cycle === cycle && reactionSpent(old.id))) return warn("ReactionSpent");
  const defenders = targetTokens(source, 5, token => token !== source);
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
  if (!target || !attacker || target === attacker || !canProtect(source)) return warn("InvalidTarget");

  await actor.setFlag(MODULE, "protection", {
    id: foundry.utils.randomID(), cycle: reactionCycle(source), source: source.uuid,
    target: target.uuid, attacker: attacker.uuid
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

  for (const protector of targetTokens(victim, 5, token => token !== victim && token !== source)) {
    const mark = protector.actor.getFlag(MODULE, "protection");
    if (mark?.source !== protector.uuid || mark.attacker !== source.uuid || mark.target !== victim.uuid
      || mark.cycle !== reactionCycle(protector) || reactionSpent(mark.id) || !canProtect(protector)
      || protector.actor.getFlag(MODULE, "reactionCycle") === mark.cycle
      || !noTotalCover(protector, source)) continue;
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
