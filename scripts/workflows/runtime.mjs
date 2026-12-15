import { obsoleteEffect } from "../passives.mjs";
import { sourceAllowed } from "../sources.mjs";
import { queueDamage, reduceParts, rememberDamage } from "../damage.mjs";
import { attackModeOf } from "../paladin/smite.mjs";
import { activeToken, enqueue, readDocument } from "../paladin/foundry.mjs";
import { MODULE, ownRules } from "../rule-config.mjs";
import { asSubject, executeWorkflow } from "./engine.mjs";
import { foundryActions, NATIVE_ACTIVITY, WORKFLOW_DAMAGE } from "./foundry-actions.mjs";
import { abilityProgram, hasReplacement, registerWorkflowSetting, rulesFor, workflowLibrary } from "./store.mjs";
import { forwardWorkflow, registerWorkflowRelay, relayAvailable } from "./relay.mjs";
import { MAX_TARGETS, validUuid } from "./schema.mjs";
import { attackHits, untargetedHit } from "../weapon-combat.mjs";
import { uiText } from "./text.mjs";

const REDUCTIONS = Symbol("workflow damage reductions");
const PROCESSED = Symbol("workflow processed damage");
const MAX_CHAIN = 8;
const queues = new Map();
const attackReceipts = new WeakMap();
let supported = () => false;

const noResults = () => ({ damage: [], reductions: [] });

function canUse(item) {
  return item?.actor?.isOwner && sourceAllowed(item) && sourceAllowed(item.actor) && ownRules(item).enabled !== false && ownRules(item.actor).enabled !== false;
}

function sourceOf(message) {
  return asSubject(message?.getAssociatedToken?.() ?? message?.getAssociatedActor?.());
}

export function selectedSubjects() {
  return Array.from(game.user.targets ?? [], target => asSubject(target.document ?? target)).filter(subject => subject?.actor);
}

function contextFor(actor, event, data) {
  const { self=activeToken(actor), origin, source, targets=[], selected=selectedSubjects() } = data;
  return { ...data, self, origin, selected, targets, source: source ?? sourceOf(origin), event: { type: event, ...data.event } };
}

async function runRules(actor, context, entries) {
  if (!supported() || !actor?.isOwner || !entries.length) return noResults();
  const chain = context.chain ?? [];
  if (chain.length >= MAX_CHAIN) return noResults();
  const run = async () => {
    const result = noResults();
    let remaining = context.event.remaining;
    const damageParts = context.event.damageParts?.map(part => ({ ...part }));
    for (const { item, rule } of entries) {
      const key = `${item.uuid}:${rule.id}`;
      if (!canUse(item) || chain.includes(key)) continue;
      try {
        const outcome = await executeWorkflow(item, rule, {
          ...context, chain: [...chain,key], event: { ...context.event, remaining, damageParts }
        }, foundryActions);
        result.damage.push(...outcome.damage);
        result.reductions.push(...outcome.reductions);
        for (const reduction of outcome.reductions) {
          if (damageParts) reduceParts(damageParts, reduction.amount, reduction.type);
          remaining = Math.max(0, remaining - reduction.amount);
        }
      } catch (error) {
        console.error("D&D 2014 Automation | Ability workflow", item.uuid, rule.id, error);
        ui.notifications.error(uiText("executionError", { name: rule.name || item.name }));
      }
    }
    return result;
  };
  // Continuations may return to a source actor whose outer rule is still awaiting damage.
  return chain.length ? run() : enqueue(queues, actor.uuid, run);
}

function byItem(item, event, activity) {
  return (abilityProgram(item)?.workflows ?? []).filter(rule => rule.enabled && rule.event === event
    && (!rule.activity || rule.activity === activity?.id || rule.activity === activity?.uuid)).map(rule => ({ item, rule }));
}

function bundle(event, actor, data={}) {
  const self = activeToken(actor);
  return { event, self: self?.uuid, selected: selectedSubjects().flatMap(subject => subject.token?.uuid ?? []).slice(0, MAX_TARGETS), ...data };
}

export async function activateManual(item, id) {
  if (!canUse(item)) return;
  const entries = byItem(item, "manual").filter(({ rule }) => !id || rule.id === id);
  if (!entries.length) return;
  if (relayAvailable()) return forwardWorkflow(bundle("manual", item.actor, { item: item.uuid, id }));
  const selected = selectedSubjects();
  return runRules(item.actor, contextFor(item.actor, "manual", { selected, targets: selected }), entries);
}

export async function activateUse(item, activity, origin) {
  if (!canUse(item)) return;
  const entries = byItem(item, "use", activity);
  if (!entries.length) return;
  if (relayAvailable()) return forwardWorkflow(bundle("use", item.actor, { item: item.uuid, activity: activity.id, origin: origin?.id }));
  const selected = selectedSubjects();
  const targets = origin?.system?.targets ? origin.system.targets.map(target => asSubject(readDocument(target.token))).filter(Boolean) : selected;
  return runRules(item.actor, contextFor(item.actor, "use", { origin, selected, targets }), entries);
}

function attackData(attack, activity, rows, { untargeted=false, miss=false }={}) {
  const mode = attackModeOf(attack);
  const targets = rows.map(row => asSubject(readDocument(row.token) ?? readDocument(row.actor))).filter(Boolean);
  return { origin: attack, targets, event: {
    attackType: activity.getActionType(mode), attackMode: mode ?? "", critical: Boolean(attack.rolls[0]?.isCritical),
    weapon: activity.item.type === "weapon", untargeted, natural: attack.rolls[0]?.d20?.total,
    total: attack.rolls[0]?.total, hit: !miss
  } };
}

export function hasAttackWorkflows(actor, activity) {
  return supported() && ["attackHit", "attackMiss"].some(event => rulesFor(actor, event, activity).length > 0);
}

export async function attackWorkflows(attack, activity, hits, { untargeted=false, miss=false }={}) {
  const event = miss ? "attackMiss" : "attackHit";
  const actor = activity?.actor;
  if (!supported() || !actor?.isOwner) return noResults();
  const entries = rulesFor(actor, event, activity);
  if (!entries.length) return noResults();
  if (relayAvailable()) return await forwardWorkflow(bundle(event, actor, { item: activity.item.uuid, origin: attack.id })) ?? noResults();
  return runRules(actor, contextFor(actor, event, attackData(attack, activity, hits, { untargeted, miss })), entries);
}

function controlledSubjects(uuids, scene) {
  if (!scene || !Array.isArray(uuids) || uuids.length > MAX_TARGETS) return [];
  return [...new Set(uuids)].filter(validUuid).flatMap(uuid => {
    const token = readDocument(uuid);
    return token?.actor && token.parent === scene && !token.hidden ? [asSubject(token)] : [];
  });
}

async function handleCall(call, sender, dialogs) {
  const { event } = call;
  if (!supported() || !validUuid(call.item) || !["manual","use","attackHit","attackMiss"].includes(event)) return;
  const item = readDocument(call.item);
  const actor = item?.actor;
  if (!canUse(item) || !actor.testUserPermission(sender, "OWNER")) return;
  const origin = call.origin && game.messages.get(call.origin);
  if (call.origin && (!origin || origin.author?.id !== sender.id || origin.getAssociatedActor?.()?.uuid !== actor.uuid)) return;
  const token = validUuid(call.self) ? readDocument(call.self) : undefined;
  const self = origin?.getAssociatedToken?.() ?? (token?.actor?.uuid === actor.uuid ? token : undefined);
  const selected = controlledSubjects(call.selected, self?.parent);
  const metadata = { origin, self, selected, initiator: sender.id, confirm: prompt => dialogs.confirm(item.name, prompt),
    number: (prompt, bounds) => dialogs.number(item.name, prompt, bounds),
    choice: (prompt, choices) => dialogs.choice(item.name, prompt, choices) };
  if (event === "manual") {
    const entries = byItem(item, event).filter(({ rule }) => !call.id || rule.id === call.id);
    return runRules(actor, contextFor(actor, event, { ...metadata, targets: selected }), entries);
  }
  if (event === "use") {
    const activity = item.system.activities?.get(call.activity);
    if (!activity || (origin && origin.getAssociatedActivity?.()?.uuid !== activity.uuid)
      || (!origin && !hasReplacement(item))) return;
    const targets = origin ? controlledSubjects(origin.system.targets?.map(target => target.token) ?? [], self?.parent) : selected;
    return runRules(actor, contextFor(actor, event, { ...metadata, targets }), byItem(item, event, activity));
  }
  const activity = origin?.getAssociatedActivity?.();
  if (origin?.type !== "attack" || activity?.item?.uuid !== item.uuid) return;
  const hits = attackHits(origin);
  const hitTokens = new Set(hits.map(row => row.token));
  const miss = event === "attackMiss";
  const rows = miss ? (origin.system.evaluatedTargets ?? []).filter(row => !hitTokens.has(row.token)) : hits;
  const untargeted = !miss && untargetedHit(origin);
  if (!rows.length && !untargeted) return;
  const receipts = attackReceipts.get(origin) ?? new Set();
  if (receipts.has(event)) return;
  receipts.add(event);
  attackReceipts.set(origin, receipts);
  return runRules(actor, contextFor(actor, event, { ...attackData(origin, activity, rows, { untargeted, miss }), ...metadata }),
    rulesFor(actor, event, activity));
}

function calcDamageEvent(actor, options, value, parts) {
  const origin = options.originatingMessage ?? options.origin;
  const workflow = options[WORKFLOW_DAMAGE];
  const attack = workflow ? undefined : origin?.getOriginatingMessage?.();
  const source = workflow ? asSubject(readDocument(workflow.source)) : sourceOf(attack ?? origin);
  const activity = attack?.getAssociatedActivity?.();
  return {
    origin: origin?.documentName === "ChatMessage" ? origin : undefined, source, chain: workflow?.chain,
    targets: [asSubject(activeToken(actor) ?? actor)], event: {
      amount: value, remaining: value, damageTypes: [...new Set(parts.map(part => part.type).filter(Boolean))],
      attackType: activity?.getActionType(attackModeOf(attack)) ?? "", weapon: activity?.item?.type === "weapon",
      critical: Boolean(attack?.rolls?.[0]?.isCritical)
    }
  };
}

function installDamage(Actor) {
  const original = Actor?.prototype.applyDamage;
  if (!original) return;
  Actor.prototype.applyDamage = function (damage, options={}) {
    if (!supported() || !this.isOwner) return original.call(this, damage, options);
    // Workflow continuations may return to an actor awaiting this very rule.
    const nested = options[WORKFLOW_DAMAGE]?.chain?.length;
    return queueDamage(this, options, current => apply.call(this, damage, current), nested);
  };

  async function apply(damage, options) {
    const skip = options[PROCESSED];
    const before = !skip && rulesFor(this, "beforeDamage");
    const after = !skip && rulesFor(this, "damageTaken");
    if (!before?.length && !after?.length) return original.call(this, damage, options);
    const raw = typeof damage === "number" ? [{ value: damage }] : damage;
    if (!Array.isArray(raw) || !raw.some(part => part.value > 0) || options.only === "healing") {
      return original.call(this, damage, options);
    }
    const hp = this.system.attributes?.hp;
    const starting = (hp?.value ?? 0) + (hp?.temp ?? 0);
    const calculated = this.calculateDamage(raw, { ...options, ...(typeof damage === "number" ? { ignore: true } : {}) });
    const data = calcDamageEvent(this, options, Math.max(0, calculated?.amount ?? 0), raw);
    if (Array.isArray(calculated)) data.event.damageParts = calculated.map(({ type, value }) => ({ type, value }));
    const result = data.event.amount && before.length ? await runRules(this, contextFor(this, "beforeDamage", data), before)
      : noResults();
    const out = await queueDamage(this, { ...options, [PROCESSED]: true, [REDUCTIONS]: result.reductions },
      current => original.call(this, damage, current));
    const current = this.system.attributes?.hp;
    const lost = starting - (current?.value ?? 0) - (current?.temp ?? 0);
    if (lost > 0 && after.length) {
      delete data.event.damageParts;
      data.event.amount = data.event.remaining = lost;
      await runRules(this, contextFor(this, "damageTaken", data), after);
    }
    return out;
  }
  Hooks.on("dnd5e.calculateDamage", (_actor, damages, options) => {
    rememberDamage(damages, options);
    for (const { amount, type } of options[REDUCTIONS] ?? []) {
      damages.amount -= reduceParts(damages, Math.min(amount, Math.max(0, damages.amount)), type);
    }
  });
}

function installNativePassives(Effect) {
  const original = Effect && Object.getOwnPropertyDescriptor(Effect.prototype, "isSuppressed");
  if (!original?.get) return;
  Object.defineProperty(Effect.prototype, "isSuppressed", { ...original, get() {
    return original.get.call(this) || (supported() && this.transfer
      && (obsoleteEffect(this) || !sourceAllowed(this.parent) || hasReplacement(this.parent)));
  } });
}

function turnOwner(actor) {
  if (game.users.activeGM) return game.user.isActiveGM;
  const player = game.users.find(user => user.active && actor.testUserPermission(user, "OWNER"));
  return player?.id === game.user.id;
}

function subscribeToPrograms() {
  let previous;
  registerWorkflowSetting(next => {
    const keys = new Set([...Object.keys(previous ?? {}), ...Object.keys(next ?? {})]);
    const changed = new Set([...keys].filter(key => JSON.stringify(previous?.[key]) !== JSON.stringify(next?.[key])));
    previous = next;
    if (!changed.size || !game.ready) return;
    const actors = new Set([...game.actors, ...Array.from(globalThis.canvas?.scene?.tokens ?? [], token => token.actor)]);
    for (const actor of actors) {
      if (!actor?.items.some(item => changed.has(item.uuid) || changed.has(item._stats?.compendiumSource))) continue;
      actor.reset();
      if (actor.sheet?.rendered) actor.sheet.render();
      for (const item of actor.items) if (item.sheet?.rendered) item.sheet.render();
    }
  });
  Hooks.once("ready", () => { previous = workflowLibrary(); });
}

export function registerWorkflowRuntime(legacy) {
  supported = legacy;
  subscribeToPrograms();
  registerWorkflowRelay(handleCall);
  installNativePassives(CONFIG.ActiveEffect?.documentClass);
  Hooks.once("setup", () => installDamage(CONFIG.Actor?.documentClass));
  Hooks.on("dnd5e.preUseActivity", (activity, config) => {
    const { item } = activity;
    if (!supported() || !item?.actor?.isOwner || config?.[NATIVE_ACTIVITY] || !hasReplacement(item)) return;
    if (byItem(item, "use", activity).length) void activateUse(item, activity);
    else if (byItem(item, "manual").length) void activateManual(item);
    else ui.notifications.info(uiText("eventOnly"));
    return false;
  });
  Hooks.on("dnd5e.postUseActivity", (activity, config, results) => {
    const { item } = activity;
    if (supported() && item?.actor?.isOwner && !config?.[NATIVE_ACTIVITY] && byItem(item, "use", activity).length) {
      void activateUse(item, activity, results?.message);
    }
  });
  Hooks.on("dnd5e.restCompleted", (actor, result) => {
    const event = result.longRest ? "longRest" : "shortRest";
    if (supported() && actor?.isOwner) void runRules(actor, contextFor(actor, event, { origin: result.message,
      targets: [asSubject(activeToken(actor) ?? actor)] }), rulesFor(actor, event));
  });
  Hooks.on("combatTurnChange", (combat, before, after) => {
    if (!supported() || !after?.round || (before.combatantId === after.combatantId && before.round === after.round)) return;
    for (const [phase, turn] of [["turnEnd", before], ["turnStart", after]]) {
      const row = turn?.round && combat.combatants.get(turn.combatantId);
      const actor = row?.actor;
      if (actor?.isOwner && turnOwner(actor)) {
        const context = contextFor(actor, phase, { self: row.token, targets: [asSubject(row.token ?? actor)],
          event: { round: turn.round, turn: turn.turn } });
        void runRules(actor, context, rulesFor(actor, phase));
      }
    }
  });
  Hooks.on("createChatMessage", (message, _options, userId) => {
    if (!supported() || userId !== game.user.id || message.type !== "save" || message.getFlag(MODULE, "workflowSave")) return;
    const actor = message.getAssociatedActor?.();
    const roll = message.rolls?.[0];
    if (!actor?.isOwner || !roll) return;
    const info = { ability: message.system?.ability, total: roll.total, dc: roll.options?.target,
      passed: roll.isSuccess, failed: roll.isFailure };
    void runRules(actor, contextFor(actor, "save", { origin: message,
      targets: [asSubject(message.getAssociatedToken?.() ?? actor)], event: info }), rulesFor(actor, "save"));
  });
}
