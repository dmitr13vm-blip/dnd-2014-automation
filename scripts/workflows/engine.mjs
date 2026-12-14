import { reduceParts } from "../damage.mjs";
import { ABILITIES, DAMAGE_TYPES, MAX_TARGETS } from "./schema.mjs";

const HALT = Symbol("workflow halted");
const MAX_EXECUTED = 520;
const MAX_AMOUNT = 100000;
const own = (object, key) => object != null && typeof object === "object" && Object.hasOwn(object, key) ? object[key] : undefined;

function actorView(subject) {
  const { actor, token } = subject ?? {};
  if (!actor) return {};
  const system = actor.system;
  return {
    id: actor.id, name: actor.name, hp: system.attributes?.hp?.value, maxHP: system.attributes?.hp?.max,
    tempHP: system.attributes?.hp?.temp, ac: system.attributes?.ac?.value, size: system.traits?.size,
    kind: system.details?.type?.value ?? system.details?.race?.system?.type?.value,
    abilities: system.abilities, statuses: [...(actor.statuses ?? [])], disposition: token?.disposition
  };
}

export function asSubject(document) {
  if (document?.actor) return { actor: document.actor, token: document };
  if (document) return { actor: document };
}

export function subjectFor(state, type) {
  return type === "self" ? state.self : type === "source" ? state.source : state.target;
}

export function rollData(state) {
  return {
    ...state.item.actor.getRollData(), actor: actorView(state.self), target: actorView(state.target),
    source: actorView(state.source), event: state.event, vars: state.vars
  };
}

export function valueOf(state, expression) {
  if (expression.startsWith("@")) return expression.slice(1).split(".").reduce(own, rollData(state));
  if (expression === "true" || expression === "false") return expression === "true";
  if (expression === "null") return null;
  if (expression.trim() && Number.isFinite(Number(expression))) return Number(expression);
  return expression;
}

export function interpolate(state, text) {
  return text.replace(/\{(@[\w.-]+)\}/g, (_match, path) => {
    const value = valueOf(state, path);
    return value == null || typeof value === "object" ? "" : String(value);
  });
}

export function matches(state, { left, operator, right }) {
  const a = valueOf(state, left);
  const b = valueOf(state, right);
  switch (operator) {
    case "eq": return a === b;
    case "ne": return a !== b;
    case "gt": return Number(a) > Number(b);
    case "gte": return Number(a) >= Number(b);
    case "lt": return Number(a) < Number(b);
    case "lte": return Number(a) <= Number(b);
    case "includes": return Array.isArray(a) ? a.includes(b) : typeof a === "string" && a.includes(String(b));
    case "truthy": return Boolean(a);
    default: return false;
  }
}

export async function amount(state, formula, { show=false, deterministic=false, rounding=true }={}) {
  const result = await state.services.evaluate(formula, rollData(state), { state, show, deterministic });
  if (!Number.isFinite(result) || Math.abs(result) > MAX_AMOUNT) throw new Error("Invalid numeric formula");
  return rounding ? Math.trunc(result) : result;
}

function resolvedOption(state, value, choices) {
  const result = valueOf(state, value);
  if (!choices.includes(result)) throw new Error(`Invalid option ${value}`);
  return result;
}

const operations = {
  async confirm(step, state) {
    state.vars[step.as] = await state.services.confirm(state, interpolate(state, step.prompt));
  },
  async number(step, state) {
    const bounds = [await amount(state, step.min, { deterministic: true }), await amount(state, step.max, { deterministic: true })];
    if (bounds[0] > bounds[1]) return HALT;
    const value = await state.services.number(state, interpolate(state, step.prompt), bounds);
    if (!Number.isInteger(value) || value < bounds[0] || value > bounds[1]) return HALT;
    state.vars[step.as] = value;
  },
  async choice(step, state) {
    const choices = step.options.map(row => ({ ...row, label: interpolate(state, row.label) }));
    const selected = await state.services.choice(state, interpolate(state, step.prompt), choices);
    if (!choices.some(row => row.value === selected)) return HALT;
    state.vars[step.as] = selected;
  },
  value(step, state) { state.vars[step.as] = valueOf(state, step.value); },
  async roll(step, state) { state.vars[step.as] = await amount(state, step.formula, { show: step.show, rounding: false }); },
  async targets(step, state) {
    const selection = await state.services.targets(state, step);
    state.lists[step.as] = selection.slice(0, MAX_TARGETS);
    state.vars[step.as] = { count: state.lists[step.as].length };
    state.target = state.lists[step.as][0];
  },
  async each(step, state) {
    const previous = state.target;
    try {
      for (const target of state.lists[step.from] ?? []) {
        state.target = target;
        if (await runSteps(step.steps, state) === HALT) return HALT;
      }
    } finally { state.target = previous; }
  },
  async if(step, state) {
    return runSteps(matches(state, step) ? step.then : step.otherwise, state);
  },
  async save(step, state) {
    const dc = Math.max(0, await amount(state, step.dc, { deterministic: true }));
    const ability = resolvedOption(state, step.ability, ABILITIES);
    const total = await state.services.save(state, subjectFor(state, step.subject), { ...step, ability }, dc);
    if (!Number.isFinite(total)) return HALT;
    state.vars[step.as] = { total, dc, passed: total >= dc, failed: total < dc };
  },
  async damage(step, state) {
    const damageType = resolvedOption(state, step.damageType, DAMAGE_TYPES);
    await state.services.damage(state, subjectFor(state, step.subject), { ...step, damageType });
  },
  async heal(step, state) { await state.services.heal(state, subjectFor(state, step.subject), step); },
  async tempHP(step, state) { await state.services.tempHP(state, subjectFor(state, step.subject), step); },
  async addDamage(step, state) {
    state.result.damage.push({ formula: step.formula, data: rollData(state), type: resolvedOption(state, step.damageType, DAMAGE_TYPES), magical: step.magical });
  },
  async reduceDamage(step, state) {
    const value = Math.max(0, await amount(state, step.formula, { show: true }));
    const type = resolvedOption(state, step.damageType, ["all", ...DAMAGE_TYPES]);
    const matchesType = type === "all" || !state.event.damageTypes || state.event.damageTypes.includes(type);
    const maximum = matchesType ? Math.min(value, state.event.remaining) : 0;
    const used = state.event.damageParts ? reduceParts(state.event.damageParts, maximum, type) : maximum;
    if (used > 0) state.result.reductions.push({ amount: used, type });
    state.event.remaining -= used;
  },
  async spend(step, state) {
    if (!await state.services.spend(state, step)) return HALT;
  },
  async effect(step, state) { await state.services.effect(state, subjectFor(state, step.subject), step); },
  async removeEffect(step, state) { await state.services.removeEffect(state, subjectFor(state, step.subject), step); },
  async activity(step, state) {
    if (!await state.services.activity(state, step)) return HALT;
  },
  async move(step, state) { await state.services.move(state, subjectFor(state, step.subject), step); },
  async message(step, state) { await state.services.message(state, interpolate(state, step.message), step.private); },
  stop() { return HALT; }
};

async function runSteps(steps, state) {
  for (const step of steps) {
    if (--state.remaining <= 0) throw new Error("Workflow execution limit exceeded");
    state.result.steps++;
    const status = await operations[step.type](step, state);
    state.services.trace?.(state, step, status === HALT);
    if (status === HALT) return HALT;
  }
}

export async function executeWorkflow(item, rule, context, services) {
  const allowedTargets = (context.targets ?? []).slice(0, MAX_TARGETS);
  const state = {
    item, rule, services, context, self: { actor: item.actor, token: context.self },
    source: context.source, target: allowedTargets[0], event: { ...context.event, damageParts: context.event?.damageParts?.map(part => ({ ...part })) },
    vars: Object.create(null),
    lists: Object.assign(Object.create(null), { targets: allowedTargets }),
    remaining: MAX_EXECUTED, result: { damage: [], reductions: [], steps: 0, matched: false }
  };
  state.vars.targets = { count: allowedTargets.length };
  if (rule.checks.every(check => matches(state, check))) {
    state.result.matched = true;
    await runSteps(rule.steps, state);
  }
  return state.result;
}
