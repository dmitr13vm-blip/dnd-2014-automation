import { isOwnTurn } from "../barbarian/rules.mjs";
import { inheritedRollMode } from "../chat-mode.mjs";
import { measureWithin, toSceneDistance } from "../geometry.mjs";
import { reactionAvailable, reserveReaction } from "../paladin/combat.mjs";
import { activeToken, availableUses, enqueue, escape, form, noTotalCover, readDocument, select, targetDescriptor } from "../paladin/foundry.mjs";
import { rollSpellSave } from "../paladin/spell-saves.mjs";
import { noteSpent } from "../paladin/turn-actions.mjs";
import { MODULE, requirementMode } from "../rule-config.mjs";
import { amount, asSubject, interpolate, subjectFor } from "./engine.mjs";
import { uiText } from "./text.mjs";

export const WORKFLOW_DAMAGE = "dlaWorkflowDamage";
export const NATIVE_ACTIVITY = "dlaWorkflowNativeActivity";
const resourceQueues = new Map();

function targetCanUpdate(state, target) {
  if (!target?.actor) return false;
  if (target.actor.isOwner) return true;
  ui.notifications.warn(uiText("permission", { name: target.actor.name }));
  return false;
}

function relativeSide(self, target, relation) {
  if (relation === "any") return true;
  const ally = self?.disposition === target.disposition;
  return relation === "ally" ? ally : !ally;
}

function align(center, target, heading, limit, width, angle, shape) {
  if (shape === "circle" || target === center) return true;
  const a = center.getCenterPoint();
  const b = target.getCenterPoint();
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const forward = dx * heading.x + dy * heading.y;
  const lateral = Math.abs(dx * heading.y - dy * heading.x);
  return forward >= 0 && forward <= limit && (shape === "line" ? lateral <= width / 2
    : lateral <= forward * Math.tan(angle * Math.PI / 360));
}

function direction(center, anchor) {
  if (anchor && anchor !== center) {
    const a = center.getCenterPoint(), b = anchor.getCenterPoint();
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (length) return { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
  }
  const theta = ((center.rotation ?? 0) + 90) * Math.PI / 180;
  return { x: Math.cos(theta), y: Math.sin(theta) };
}

async function targets(state, step) {
  const { context, self, source } = state;
  if (step.selection === "self") return [self];
  if (step.selection === "source") return source ? [source] : [];
  const center = subjectFor(state, step.center)?.token;
  if (!center) return [];
  const { grid } = center.parent;
  const reach = Math.max(0, await amount(state, step.range, { deterministic: true, rounding: false }));
  const maxTargets = Math.max(0, await amount(state, step.limit, { deterministic: true }));
  const scale = grid.size / grid.distance;
  const width = Math.max(0, await amount(state, step.width, { deterministic: true, rounding: false }));
  const angle = Math.min(179, Math.max(1, await amount(state, step.angle, { deterministic: true })));
  const heading = direction(center, context.selected?.[0]?.token ?? context.targets?.[0]?.token);
  const candidates = step.selection === "nearby" ? [...center.parent.tokens].map(asSubject)
    : (step.selection === "event" ? context.targets : context.selected) ?? [];
  const seen = new Set();
  return candidates.filter(candidate => {
    const { token } = candidate ?? {};
    if (!token?.actor || token.parent !== center.parent || seen.has(token.uuid)
      || (!step.includeSelf && token === self.token) || (token.hidden && !game.user.isGM)
      || !relativeSide(self.token, token, step.relation) || !measureWithin(center, token, reach)
      || (step.cover && center !== token && !noTotalCover(center, token))
      || !align(center, token, heading, toSceneDistance(grid, reach) * scale, toSceneDistance(grid, width) * scale, angle, step.shape)) return false;
    seen.add(token.uuid);
    return true;
  }).slice(0, maxTargets);
}

const rollMode = state => state.context.origin ? inheritedRollMode(state.context.origin) : CONFIG.Dice.BasicRoll.getMessageMode();

async function evaluate(formula, data, { state, show, deterministic }) {
  const roll = new Roll(formula, data);
  if (deterministic && !roll.isDeterministic) throw new Error(uiText("requiresNumber"));
  await roll.evaluate();
  if (show) await roll.toMessage({ flavor: state.rule.name || state.item.name,
    speaker: ChatMessage.getSpeaker({ actor: state.item.actor, token: state.self.token }) }, { messageMode: rollMode(state) });
  return roll.total;
}

async function confirm(state, prompt) {
  if (state.context.confirm) return state.context.confirm(prompt || state.item.name);
  return Boolean(await form(state.rule.name || state.item.name, `<p>${escape(prompt || state.item.name)}</p>`, { modal: true }));
}

async function number(state, prompt, [min, max]) {
  if (state.context.number) return state.context.number(prompt, [min,max]);
  const response = await form(state.rule.name || state.item.name,
    `<label class="form-group"><span>${escape(prompt || uiText("amount"))}</span>
    <input type="number" name="amount" required min="${min}" max="${max}" step="1" value="${min}"></label>`, { modal: true });
  const result = response?.get("amount");
  return result == null || result === "" ? undefined : Number(result);
}

async function choice(state, prompt, choices) {
  if (state.context.choice) return state.context.choice(prompt, choices);
  const response = await form(state.rule.name || state.item.name, select("option", prompt || uiText("pick"),
    choices.map(row => [row.value, row.label])), { modal: true });
  return response?.get("option");
}

async function save(state, subject, step, dc) {
  const { actor, token } = subject ?? {};
  if (!actor) return;
  const advantage = step.advantage === "advantage";
  const disadvantage = step.advantage === "disadvantage";
  const result = token ? await rollSpellSave(token, { ability: step.ability, dc, origin: state.context.origin,
    ruleDocument: state.item, advantage, disadvantage, workflow: true, phase: `workflow.${state.rule.id}.${state.result.steps}` })
    : actor.isOwner ? (await actor.rollSavingThrow({ ability: step.ability, target: dc,
      rolls: [{ options: { advantage, disadvantage } }] }, { configure: true },
    { data: { flags: { [MODULE]: { workflowSave: true } } } }))?.[0] : null;
  return result?.total;
}

function applicationOptions(state) {
  return { isDelta: true, originatingMessage: state.context.origin, [WORKFLOW_DAMAGE]: {
    chain: state.context.chain, source: state.self.token?.uuid ?? state.item.actor.uuid
  } };
}

async function damage(state, subject, step) {
  if (!targetCanUpdate(state, subject)) return;
  const value = Math.max(0, await amount(state, step.formula, { show: true }));
  if (value) await subject.actor.applyDamage([{ type: step.damageType, value, properties: new Set(step.magical ? ["mgc"] : []) }],
    applicationOptions(state));
}

async function heal(state, subject, step) {
  if (!targetCanUpdate(state, subject)) return;
  const value = Math.max(0, await amount(state, step.formula, { show: true }));
  if (value) await subject.actor.applyDamage([{ type: "healing", value }], { ...applicationOptions(state), only: "healing" });
}

async function tempHP(state, subject, step) {
  if (!targetCanUpdate(state, subject)) return;
  const value = await amount(state, step.formula, { show: true });
  if (value > subject.actor.system.attributes.hp.temp) await subject.actor.update({ "system.attributes.hp.temp": value });
}

function spend(state, step) {
  return enqueue(resourceQueues, state.item.actor.uuid, () => spendUnlocked(state, step));
}

async function spendUnlocked(state, step) {
  const actor = state.item.actor;
  const cost = await amount(state, step.formula, { deterministic: true });
  if (cost === 0) return true;
  if (cost < 0 || !actor.isOwner) return false;
  if (step.resource === "reaction") {
    const token = state.self.token;
    return Boolean(token && (reactionAvailable(token) || requirementMode(state.item) !== "strict")
      && await reserveReaction(token, state.item));
  }
  if (step.resource === "action" || step.resource === "bonus") {
    const status = step.resource === "action" ? "dlaActionSpent" : "dlaBonusSpent";
    if ((actor.statuses.has(status) || !isOwnTurn(actor, state.self.token)) && requirementMode(state.item) === "strict") {
      ui.notifications.warn(uiText("resourceUnavailable"));
      return false;
    }
    await noteSpent(actor, step.resource, state.self.token);
    return true;
  }
  const pool = step.resource === "item" ? state.item : actor.items.find(item => item.id === step.pool || item.system.identifier === step.pool);
  const value = step.resource === "slot" ? (actor.system.spells?.[step.slot]?.value ?? 0) : availableUses(pool);
  if (cost > value) {
    ui.notifications.warn(uiText("resourceUnavailable"));
    return false;
  }
  if (step.resource === "slot") await actor.update({ [`system.spells.${step.slot}.value`]: value - cost });
  else if (pool?.isOwner) await pool.update({ "system.uses.spent": (pool.system.uses.spent ?? 0) + cost });
  else return false;
  return true;
}

function sameEffect(state, effect, key) {
  const mark = effect.getFlag(MODULE, "workflowEffect");
  return mark?.item === state.item.uuid && mark.key === key;
}

async function effect(state, subject, step) {
  if (!targetCanUpdate(state, subject)) return;
  const { actor } = subject;
  const statuses = step.statuses.filter(id => id in CONFIG.statusEffects && !actor.system.traits?.ci?.value?.has(id));
  const changes = step.changes.map(change => ({ key: change.key, type: change.mode, value: interpolate(state, change.value) }));
  if (!statuses.length && !changes.length && step.statuses.length) return;
  const value = await amount(state, step.duration, { deterministic: true });
  const duration = value > 0 ? { value, units: step.unit, expiry: step.expiry }
    : ["shortRest", "longRest", "sourceStart", "targetStart", "sourceEnd", "targetEnd"].includes(step.expiry)
      ? { expiry: step.expiry } : {};
  const data = { type: "base", name: interpolate(state, step.name) || state.item.name, img: step.img || state.item.img,
    transfer: false, origin: state.item.uuid, duration, statuses,
    system: { changes, origin: { actor: state.item.actor.uuid, item: state.item.uuid } },
    flags: { [MODULE]: { workflowEffect: { item: state.item.uuid, key: step.key } } } };
  const existing = actor.effects.find(current => sameEffect(state, current, step.key));
  if (existing) await existing.delete();
  await actor.createEmbeddedDocuments("ActiveEffect", [data]);
}

async function removeEffect(state, subject, step) {
  if (!targetCanUpdate(state, subject)) return;
  const { actor } = subject;
  if (step.status) {
    if (actor.statuses.has(step.status)) await actor.toggleStatusEffect(step.status, { active: false });
    return;
  }
  const ids = actor.effects.filter(current => sameEffect(state, current, step.key)).map(effect => effect.id);
  if (ids.length) await actor.deleteEmbeddedDocuments("ActiveEffect", ids);
}

async function activity(state, step) {
  const actor = state.item.actor;
  const ref = readDocument(step.activity);
  const targetActivity = state.item.system.activities?.get(step.activity)
    ?? Array.from(actor.items).flatMap(item => [...(item.system.activities ?? [])])
      .find(activity => activity.uuid === step.activity || (ref?.item && ref.id === activity.id
        && ref.item.system.identifier === activity.item.system.identifier));
  if (!targetActivity || targetActivity.actor !== actor || !actor.isOwner) return false;
  const targets = step.targeting === "self" ? [state.self] : step.targeting === "selected"
    ? state.context.selected : [state.target];
  const descriptors = (targets ?? []).filter(subject => subject?.token).map(subject => targetDescriptor(subject.token));
  const options = { [NATIVE_ACTIVITY]: true, consume: step.use ? undefined : false };
  return Boolean(await targetActivity.use(options, {}, { data: { system: { targets: descriptors },
    flags: { [MODULE]: { workflowNativeActivity: true } } } }));
}

async function move(state, subject, step) {
  if (!targetCanUpdate(state, subject)) return;
  const token = subject.token ?? activeToken(subject.actor);
  if (!token?.object?.planMovement) return;
  const distance = Math.max(0, await amount(state, step.distance, { deterministic: true, rounding: false }));
  const plan = await token.object.planMovement({ allowedActions: [step.movement], maxDistance: toSceneDistance(token.parent.grid, distance),
    showRuler: true });
  if (plan) await token.startMovement(plan.id);
}

async function message(state, text, privateMessage) {
  const whisper = privateMessage ? [state.context.initiator ?? game.user.id] : undefined;
  await ChatMessage.create({ content: `<p>${escape(text)}</p>`, whisper,
    speaker: ChatMessage.getSpeaker({ actor: state.item.actor, token: state.self.token }) });
}

export const foundryActions = { evaluate, confirm, number, choice, targets, save, damage, heal, tempHP, spend, effect, removeEffect, activity, move, message };
