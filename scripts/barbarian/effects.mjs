import { activeToken, escape, form, noTotalCover, readDocument, select, sendNotice, targetDescriptor } from "../paladin/foundry.mjs";
import { MODULE } from "../paladin/rules.mjs";
import { rollSpellSave } from "../paladin/spell-saves.mjs";
import { measureWithin, toSceneDistance } from "../geometry.mjs";
import { inheritedRollMode } from "../chat-mode.mjs";
import { resolveWorkflowSave } from "../workflow-rules.mjs";
import { ruleValue } from "../rule-config.mjs";
import { saveDC, setting, statusEffect } from "./rules.mjs";

export function targetsFor(actor, radius, predicate=()=>true) {
  const token = activeToken(actor);
  if (!token) return [];
  return [...token.parent.tokens].filter(target => target.actor && (!target.hidden || game.user.isGM)
    && noTotalCover(token, target) && predicate(target) && measureWithin(token, target, radius));
}

export async function chooseValue(title, entries, key="option") {
  if (!entries.length) return;
  const response = await form(title, select(key, setting("Choose"), entries), { modal: true });
  const result = response?.get(key);
  return entries.some(([value]) => value === result) ? result : undefined;
}

export async function chooseTarget(item, radius, predicate=()=>true) {
  const options = targetsFor(item.actor, radius, predicate);
  const selected = options.filter(token => [...game.user.targets].some(row => (row.document ?? row).uuid === token.uuid));
  if (selected.length === 1) return selected[0];
  const value = await chooseValue(item.name, options.map(token => [token.uuid, token.name]));
  return options.find(token => token.uuid === value);
}

export async function chooseTargets(item, options, maximum) {
  if (!options.length) return [];
  const selected = new Set([...game.user.targets].map(token => (token.document ?? token).uuid));
  const content = options.map(token => `<label class="form-group">
    <span>${escape(token.name)}</span><input type="checkbox" name="target" value="${escape(token.uuid)}" ${selected.has(token.uuid) ? "checked" : ""}></label>`).join("");
  const choice = await form(item.name, content, { modal: true });
  if (!choice) return [];
  const ids = new Set(choice.getAll("target"));
  if (ids.size > maximum) {
    ui.notifications.warn(setting("SelectionLimit", { count: maximum }));
    return [];
  }
  return options.filter(token => ids.has(token.uuid));
}

export async function temporaryHP(actor, value, rage) {
  if (!actor.isOwner || value <= actor.system.attributes.hp.temp) return;
  const temporary = rage?.getFlag(MODULE, "barbarianRage");
  await actor.update({ "system.attributes.hp.temp": value, [`flags.${MODULE}.barbarianTemp`]: temporary?.id ?? null },
    { dlaBarbarianTemp: true });
}

export async function featRollMark(item, token, key, value, changes=[], statuses=[], expires=12) {
  const data = statusEffect(item.name, item.img, key, { origin: item.actor.uuid, token: token.uuid, ...value },
    { changes, statuses, duration: expires == null ? undefined : { value: expires, units: "seconds" } });
  data.origin = item.uuid;
  const duplicate = token.actor.effects.find(effect => effect.getFlag(MODULE, key)?.origin === item.actor.uuid);
  if (duplicate) await duplicate.delete();
  return (await token.actor.createEmbeddedDocuments("ActiveEffect", [data]))[0];
}

export function barbarianSave(item, ability, { dcAbility="con", half, group=item.system.identifier }={}) {
  return resolveWorkflowSave(group, item, { ability, dc: saveDC(item.actor, dcAbility), half });
}

export async function damageRoll(item, token, formula, type, { save, ability="con", half=false, origin, group=item.system.identifier }={}) {
  const actor = item.actor;
  const roll = await new Roll(ruleValue(group, "damage", item, formula), actor.getRollData()).evaluate();
  type = ruleValue(group, "damageType", item, type);
  const mode = origin ? inheritedRollMode(origin) : CONFIG.Dice.BasicRoll.getMessageMode();
  await roll.toMessage({ flavor: item.name, speaker: ChatMessage.getSpeaker({ actor }) }, { messageMode: mode });
  const checkConfig = save && barbarianSave(item, save, { dcAbility: ability, half, group });
  const check = save && await rollSpellSave(token, { ability: checkConfig.ability, dc: checkConfig.dc, origin, ruleDocument: item });
  if (save && !check) return 0;
  const saved = save && check.total >= checkConfig.dc;
  const damage = Math.floor(roll.total * (saved ? checkConfig.half ? 0.5 : 0 : 1));
  if (damage > 0) await token.actor.applyDamage([{ type, value: damage }], { isDelta: true, originatingMessage: origin, dlaBarbarianSecondary: true });
  return damage;
}

export async function rollMelee(item, activity, token, extra={}) {
  const activation = extra.dlaActivation;
  const data = {
    ...(token ? { system: { targets: [targetDescriptor(token)] } } : {}),
    ...(activation ? { flags: { [MODULE]: { barbarianAttackActivation: activation } } } : {})
  };
  return activity.rollAttack(extra, {}, { data });
}

export async function planMovement(token, distance, { allowedActions, reference, name=setting("Movement") }={}) {
  if (!token?.isOwner || typeof token.object?.planMovement !== "function" || !token.object.visible) {
    if (token) await sendNotice(token.actor, `<p>${escape(setting("MoveManual", { name, distance }))}</p>`);
    return false;
  }
  const plan = await token.object.planMovement({
    maxDistance: toSceneDistance(token.parent.grid, distance),
    showRuler: true,
    ...(allowedActions ? { allowedActions } : {})
  });
  if (!plan) return false;
  if (reference) {
    const measure = reference.parent.grid.measurePath([reference.getCenterPoint(), plan.destination]);
    if (measure.distance > toSceneDistance(reference.parent.grid, distance)) return false;
  }
  await token.startMovement(plan.id);
  if (reference) {
    await token.updateFalling?.();
    if (token.actor.statuses.has("falling")) await token.plummet?.();
  }
  return true;
}

export function movedToward(token, target, distance, movement=token?.movement) {
  const path = movement?.passed?.waypoints;
  if (!path?.length || movement.passed.distance < toSceneDistance(token.parent.grid, distance)
    || path.some(point => ["blink", "fall"].includes(point.action))) return false;
  const start = token.getCenterPoint(movement.origin);
  const end = token.getCenterPoint();
  const goal = target.getCenterPoint();
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const length = Math.hypot(dx, dy);
  if (!length || dx * (goal.x - end.x) + dy * (goal.y - end.y) < 0) return false;
  const lateral = point => Math.abs(dx * (point.y - start.y) - dy * (point.x - start.x)) / length;
  const tolerance = (token.parent.grid.size ?? 0) / 2 + 1;
  return lateral(goal) <= tolerance && path.every(point => lateral(token.getCenterPoint(point)) <= 1);
}

export function readMessageSource(message, options) {
  const attack = message?.getOriginatingMessage?.() ?? message;
  return attack?.getAssociatedToken?.() ?? readDocument(options?.dlaBarbarianAttacker);
}
