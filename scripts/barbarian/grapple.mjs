import { measureWithin } from "../geometry.mjs";
import { activeToken, readDocument, runOnce, sendNotice, escape, registerMovementRule, teleportMovement } from "../paladin/foundry.mjs";
import { MODULE } from "../paladin/rules.mjs";
import { chooseTarget, damageRoll, featRollMark } from "./effects.mjs";
import { feature, rule, setting } from "./rules.mjs";
import { chooseFor } from "../paladin/decisions.mjs";
import { rollSkillCheck } from "../paladin/spell-saves.mjs";
import { noteSpent } from "../paladin/turn-actions.mjs";

const GRAPPLE = "barbarianGrapple";

function spikes(actor) {
  return actor.itemTypes.equipment?.some(item => item.system.equipped && item.system.identifier === "spiked-armor");
}

async function contest(attacker, target, origin, escaping=false) {
  const chooser = escaping ? attacker : target;
  const skill = await chooseFor(chooser.actor, "barbarian-grapple-defense", { target: chooser.name },
    { choices: ["ath", "acr"].map(key => ({ id: key, name: CONFIG.DND5E.skills[key].label })) });
  if (!skill) return;
  const initiator = await rollSkillCheck(attacker, { skill: escaping ? skill : "ath", origin, phase: "grapple-initiator" });
  if (!initiator) return;
  const defender = await rollSkillCheck(target, { skill: escaping ? "ath" : skill, origin, phase: "grapple-defender" });
  if (defender) return { wins: initiator.total > defender.total, initiator, defender };
}

async function applyGrapple(item, source, target, origin) {
  if (!target.actor.isOwner || !measureWithin(source, target, 5) || target.actor.system.traits.ci?.value.has("grappled")) return;
  if (grappleEffects(target.actor).some(effect => effect.getFlag(MODULE, GRAPPLE).origin === item.actor.uuid)) return;
  await featRollMark(item, target, GRAPPLE, { source: source.uuid }, [], ["grappled"], null);
  await damageRoll(item, target, String(rule(item, "barbarian-paths", "spikedDamage", 3)), "piercing", { origin });
}

export async function trySpikedGrapple(item, origin) {
  const actor = item.actor;
  const source = activeToken(actor);
  if (!source || !spikes(actor)) return;
  const order = ["tiny", "sm", "med", "lg", "huge", "grg"];
  const limit = order.indexOf(actor.system.traits.size) + 1;
  const target = await chooseTarget(item, 5, token => token !== source
    && order.indexOf(token.actor.system.traits.size) <= limit);
  if (!target || target.actor.system.traits.ci?.value.has("grappled")) return;
  const result = await contest(source, target, origin);
  if (!result?.wins) return;
  if (target.actor.isOwner) return applyGrapple(item, source, target, origin);
  if (origin && result.initiator.parent && result.defender.parent) {
    await origin.setFlag(MODULE, "barbarianGrappleReceipt", { source: source.uuid, target: target.uuid,
      initiator: result.initiator.parent.id, defender: result.defender.parent.id });
  }
}

function grappleEffects(actor) {
  return actor?.effects?.filter(effect => !effect.disabled && !effect.duration?.expired && effect.getFlag(MODULE, GRAPPLE)) ?? [];
}

function attached(effect, victim) {
  const id = effect.getFlag(MODULE, GRAPPLE).source;
  const holder = readDocument(id);
  if (!holder?.actor || !victim || holder.parent !== victim.parent || !measureWithin(holder, victim, 5)
    || ["dead", "unconscious", "incapacitated", "stunned", "paralyzed"].some(key => holder.actor.statuses.has(key))) return;
  return holder;
}

export function registerSpikedGrapple(supported) {
  Hooks.on("updateChatMessage", (origin, changes) => {
    const data = changes.flags?.[MODULE]?.barbarianGrappleReceipt ?? changes[`flags.${MODULE}.barbarianGrappleReceipt`];
    if (!supported() || !data || !game.user.isActiveGM) return;
    const source = readDocument(data.source);
    const target = readDocument(data.target);
    const item = origin.getAssociatedItem();
    const actor = source?.actor;
    if (!actor || !item || origin.getAssociatedActor()?.uuid !== actor.uuid || !actor.testUserPermission(origin.author, "OWNER")
      || item.getFlag(MODULE, "barbarianFeature") !== "battlerager-armor" || source.parent !== target?.parent || !spikes(actor)) return;
    const first = game.messages.get(data.initiator);
    const second = game.messages.get(data.defender);
    const check = (card, token) => card?.type === "check" && card.system?.origin === origin.id
      && card.getAssociatedActor()?.uuid === token.actor.uuid && token.actor.testUserPermission(card.author, "OWNER");
    if (check(first, source) && check(second, target) && first.system.skill === "ath" && ["ath", "acr"].includes(second.system.skill)
      && first.rolls[0]?.total > second.rolls[0]?.total) {
      void runOnce(`${origin.id}.barbarian-grapple`, () => applyGrapple(item, source, target, origin));
    }
  });
  const clean = (scene, changed, teleported=false) => {
    if (!supported() || !game.user.isActiveGM || !scene) return;
    for (const token of scene.tokens) for (const effect of grappleEffects(token.actor)) {
      const holder = attached(effect, token);
      if (!holder || teleported && (token === changed || holder === changed)) {
        void runOnce(`${effect.uuid}.spiked-grapple`, () => effect.delete());
      }
    }
  };
  Hooks.on("moveToken", (token, data) => clean(token.parent, token, teleportMovement(data)));
  Hooks.on("deleteToken", token => clean(token.parent, token, true));
  Hooks.on("updateActor", actor => clean(activeToken(actor)?.parent));
  registerMovementRule(supported, (token, move) => {
    if (!["dragging", "keyboard"].includes(move.method) || teleportMovement(move) || !move.pending?.distance
      || move.pending.waypoints.every(waypoint => ["displace", "fall"].includes(waypoint.action))) return;
    const effect = grappleEffects(token.actor).find(effect => attached(effect, token));
    if (effect) return { key: "GrappleMoveBlocked", document: feature(readDocument(effect.getFlag(MODULE, GRAPPLE).origin), "battlerager-armor") };
  });
  for (const hook of ["renderCharacterActorSheet", "renderNPCActorSheet"]) Hooks.on(hook, (sheet, html) => {
    const actor = sheet.actor;
    const effect = actor?.isOwner && grappleEffects(actor)[0];
    const root = html.querySelector?.(".sheet-header") ?? html;
    if (!effect || !root.append || root.querySelector("[data-dla-escape-grapple]")) return;
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.dlaEscapeGrapple = "true";
    button.textContent = setting("EscapeGrapple");
    button.addEventListener("click", event => {
      event.preventDefault();
      void runOnce(`${actor.uuid}.escape-grapple`, async () => {
        const token = activeToken(actor);
        const holder = attached(effect, token);
        if (!holder) return effect.delete();
        const origin = await sendNotice(actor, `<p>${escape(setting("EscapeGrapple"))}</p>`);
        const result = await contest(token, holder, origin, true);
        if (result) await noteSpent(actor, "action", token);
        if (result?.wins) {
          await effect.delete();
          await sendNotice(actor, `<p>${escape(setting("GrappleEscaped"))}</p>`);
        }
      });
    });
    root.append(button);
  });
}
