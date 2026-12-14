import { enqueue } from "./paladin/foundry.mjs";
import { MODULE } from "./paladin/rules.mjs";

const queues = new Map();
const followups = new Map();
const transfers = new WeakMap();
const FRAME = Symbol("damage application");

// Separate post-hit effects must not suppress a later hit while awaiting a
// dialog. Keep these out of the HP queue: they can themselves cause damage.
export function afterDamage(actor, effect, action) {
  void enqueue(followups, actor.uuid + "." + effect, action).catch(error =>
    Hooks.onError(MODULE, error, { log: "error", notify: "error" }));
}

// A pair of guardians can accept each other's hits concurrently. Break only
// the circular wait, retaining normal per-actor ordering for unrelated hits.
export async function transferDamage(options, target, damage, targetOptions) {
  const parent = options[FRAME];
  if (!parent?.active) return target.applyDamage(damage, targetOptions);
  for (let cursor = target; cursor; cursor = transfers.get(cursor)) {
    if (cursor === parent.actor) {
      return target.applyDamage(damage, { ...targetOptions, [FRAME]: { actor: target, active: true } });
    }
  }
  transfers.set(parent.actor, target);
  try {
    return await target.applyDamage(damage, targetOptions);
  } finally {
    transfers.delete(parent.actor);
  }
}

// Foundry preApplyDamage is synchronous. A cancelled call must not resolve until
// our replacement (including any subsequent defence) has finished.
export function queueDamage(actor, options, apply, nested=false) {
  const parent = options[FRAME];
  const run = async () => {
    const frame = { actor, active: true };
    try {
      const result = await apply({ ...options, [FRAME]: frame });
      if (frame.resume) await frame.resume();
      return result;
    } finally {
      frame.active = false;
    }
  };
  if (nested || (parent?.active && parent.actor === actor)) return run();
  return enqueue(queues, actor.uuid, run);
}

export function deferDamage(actor, options, resume) {
  const frame = options[FRAME];
  if (frame?.active && frame.actor === actor) frame.resume ??= resume;
  else {
    // Support callers that invoke the hook outside the normal Actor wrapper.
    void enqueue(queues, actor.uuid, resume).catch(error =>
      Hooks.onError(MODULE, error, { log: "error", notify: "error" }));
  }
  return false;
}

const eligible = part => part.value > 0 && !["healing", "temphp", "maximum"].includes(part.type);

// dnd5e 6.1.2 records type-based and special traits in separate branches.
function activeChange(part, category) {
  const active = part?.active;
  return active?.[category] || active?.type?.[category] || active?.all?.[category]
    || Object.values(active?.special ?? {}).some(change => change?.[category]);
}

export function resistPart(damages, part) {
  if (!eligible(part) || activeChange(part, "resistance")) return;
  const vulnerability = activeChange(part, "vulnerability") ? 2 : 1;
  const half = Math.floor(part.value / vulnerability / 2) * vulnerability;
  damages.amount -= part.value - half;
  part.value = half;
  const active = part.active ??= {};
  (active.type ??= {}).resistance = true;
  active.multiplier = (active.multiplier ?? 1) / 2;
}

// Flat defences consume damage after the save multiplier, before native
// resistance and vulnerability. Replay raw parts so dnd5e handles its own rounding.
export function reduceIncoming(parts, options, amount, types) {
  const multiplier = options.multiplier ?? 1;
  let left = Math.max(0, amount);
  const reduced = parts.map((part, index) => {
    if (!left || multiplier <= 0 || !eligible(part) || (types && !types.includes(part.type))
      || activeChange(options[FRAME]?.calculated?.[index], "immunity")) return part;
    const cut = Math.min(left, part.value * multiplier);
    left -= cut;
    return { ...part, value: Math.max(0, part.value - cut / multiplier) };
  });
  return { parts: reduced, used: Math.max(0, amount) - left };
}

export function rememberDamage(parts, options) {
  if (options[FRAME]?.active) options[FRAME].calculated = parts;
}

// Workflow reductions operate on calculated damage, in order, and share the
// remaining amounts of each damage type across all matching rules.
export function reduceParts(parts, amount, type) {
  let left = amount;
  for (const part of parts) {
    if (left <= 0) break;
    if (!eligible(part) || (type !== "all" && part.type !== type)) continue;
    const cut = Math.min(left, part.value);
    part.value -= cut;
    left -= cut;
  }
  return amount - left;
}
