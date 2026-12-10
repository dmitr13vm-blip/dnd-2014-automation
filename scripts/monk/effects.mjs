import { measureWithin, toSceneDistance } from "../geometry.mjs";
import { activeToken, escape, noTotalCover, readDocument, targetDescriptor } from "../paladin/foundry.mjs";
import { inheritedRollMode } from "../chat-mode.mjs";
import { rollSpellSave } from "../paladin/spell-saves.mjs";
import { chooseValue, planMovement, targetsFor } from "../barbarian/effects.mjs";
import { monkEffects, flag, feature, MODULE, monkRollData, monkRule, monkSave, monkText } from "./rules.mjs";

export const creatureOptions = (actor, range, predicate) => targetsFor(actor, range, predicate);

export async function rollEffects(item, target, formula, type, origin, data) {
  const roll = await new Roll(formula, monkRollData(item.actor, data)).evaluate();
  await roll.toMessage({ flavor: item.name, speaker: ChatMessage.getSpeaker({ actor: item.actor }) },
    { messageMode: origin ? inheritedRollMode(origin) : CONFIG.Dice.BasicRoll.getMessageMode() });
  return roll.total;
}

export async function deal(item, token, formula, type, {
  save, half=false, origin, damageProperties=[], data
}={}) {
  if (!token?.actor?.isOwner) return;
  const config = save ? monkSave(item, save, { half, data }) : {};
  const { ability, dc, half: halfDamage } = config;
  const outcome = save ? await rollSpellSave(token, { ability, dc, origin, ruleDocument: item }) : null;
  if (save && !outcome) return;
  const success = !!save && outcome.total >= dc;
  const evasion = ability === "dex" && halfDamage && feature(token.actor, "monk-evasion");
  if (success && (!halfDamage || evasion)) return { success, amount: 0 };
  type = monkRule(item, "damageType", type);
  const total = await rollEffects(item, token, monkRule(item, "damage", formula), type, origin, data);
  const amount = Math.max(0, Math.floor(total * (success || evasion ? .5 : 1)));
  if (amount) await token.actor.applyDamage([{ type, value: amount, properties: new Set(damageProperties) }],
    { isDelta: true, originatingMessage: origin, dlaMonkOrigin: activeToken(item.actor)?.uuid });
  return { success, amount };
}

export async function healing(item, target, formula) {
  if (!target?.isOwner) return;
  const amount = Math.max(0, await rollEffects(item, activeToken(target), monkRule(item, "healing", formula), "healing"));
  if (amount) await target.applyDamage([{ type: "healing", value: amount }], { only: "healing" });
  return amount;
}

export async function clearCondition(actor, allowed, title) {
  const effects = actor.effects.filter(effect => !effect.disabled && !effect.isSuppressed);
  const choices = allowed.filter(status => effects.some(effect => effect.statuses.has(status)));
  const choice = await chooseValue(title, choices.map(id => [id, CONFIG.statusEffects[id]?.name ?? id]));
  if (!choice) return false;
  for (const effect of effects) {
    if (!effect.statuses.has(choice)) continue;
    const rest = [...effect.statuses].filter(id => id !== choice);
    if (rest.length) await effect.update({ statuses: rest });
    else await effect.delete();
  }
  return true;
}

export async function shove(source, target, distance, toward=false, title=monkText("Movement")) {
  if (!source || !target?.isOwner) return false;
  const adjacent = toward ? Math.min(distance, Math.max(0, source.parent.grid.measurePath([source.getCenterPoint(), target.getCenterPoint()]).distance - 5)) : distance;
  if (!adjacent) return false;
  return planMovement(target, adjacent, { allowedActions: ["displace"], name: title });
}

export function shadowAt(scene, point, token) {
  const covering = [...(scene?.regions ?? [])].filter(region => region.testPoint?.(point));
  if (covering.some(region => /\[bright-light\]/i.test(region.name))) return false;
  if (covering.some(region => /\[(dim-light|darkness|silence-dim)\]/i.test(region.name))) return true;
  const lights = scene?.lights?.filter(light => !light.hidden && light.config.bright > 0) ?? [];
  const bright = lights.some(light => scene.grid.measurePath([{ x: light.x, y: light.y }, point]).distance <= light.config.bright);
  if (bright) return false;
  const darkness = scene?.environment?.darknessLevel ?? scene?.darkness ?? 0;
  return darkness >= .5;
}

export async function shadowTeleport(token, item, approveLight) {
  if (!token?.isOwner || typeof token.object?.planMovement !== "function") return false;
  const grid = token.parent.grid;
  if (!await approveLight(shadowAt(token.parent, token.getCenterPoint(), token))) return false;
  const plan = await token.object.planMovement({ allowedActions: ["blink"], direct: true,
    maxDistance: toSceneDistance(grid, monkRule(item, "range")), preventDrop: true });
  if (!plan) return false;
  const destination = token.getCenterPoint(plan.destination);
  if (!await approveLight(shadowAt(token.parent, destination, token))) return false;
  await token.startMovement(plan.id);
  return true;
}

export function visibleAdjacent(source, target, range) {
  return !!source && !!target && source.parent === target.parent && measureWithin(source, target, range) && noTotalCover(source, target);
}

export function actorMarks(scene, owner, turn, phase) {
  const actors = new Set([owner, ...[...(scene?.tokens ?? [])].map(token => token.actor)]);
  return [...actors].filter(actor => actor?.isOwner).flatMap(actor => monkEffects(actor)
    .filter(effect => flag(effect).source === owner.uuid && flag(effect).phase === phase
      && (phase === "end" || flag(effect).turn !== turn)));
}

export function selectedToken() {
  const selected = [...game.user.targets];
  return selected.length === 1 ? selected[0].document ?? selected[0] : undefined;
}

export async function nativeMonkAttack(activity, target, context={}) {
  const data = { flags: { [MODULE]: { monkAttack: context } } };
  if (target) data.system = { targets: [targetDescriptor(target)] };
  return activity.rollAttack({}, {}, { data });
}
