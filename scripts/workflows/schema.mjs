export const EVENTS = ["manual", "use", "attackHit", "attackMiss", "beforeDamage", "damageTaken", "save", "turnStart", "turnEnd", "shortRest", "longRest"];
export const ABILITIES = ["str", "dex", "con", "int", "wis", "cha"];
export const DAMAGE_TYPES = ["acid", "bludgeoning", "cold", "fire", "force", "lightning", "necrotic", "piercing", "poison", "psychic", "radiant", "slashing", "thunder"];
export const COMPARISONS = ["eq", "ne", "gt", "gte", "lt", "lte", "includes", "truthy"];
export const STUDIO_SETTING = "abilityWorkflows";
export const MAX_STEPS = 96;
export const MAX_TARGETS = 40;

const field = (type, initial, extra={}) => ({ type, initial, ...extra });
const text = (initial="", max=200) => field("text", initial, { max });
const paragraph = (initial="", max=1200) => field("textarea", initial, { max });
const select = (options, initial=options[0], reference=false) => field("select", initial, { options, reference });
const toggle = (initial=false) => field("boolean", initial);
const formula = (initial="0") => field("formula", initial);
const variable = (initial="result") => field("variable", initial);
const uuid = () => field("uuid", "");
const list = (initial="targets") => variable(initial);
const subject = (initial="target") => select(["target", "self", "source"], initial);
const damageType = (initial="radiant", { all=false }={}) => select(all ? ["all", ...DAMAGE_TYPES] : DAMAGE_TYPES, initial, true);

export const CONDITION = {
  left: text("@event.amount"),
  operator: select(COMPARISONS, "gt"),
  right: text("0")
};

export const STEPS = {
  confirm: { fields: { prompt: paragraph(), as: variable("accepted") } },
  number: { fields: { prompt: text(), min: formula("0"), max: formula("10"), as: variable("amount") } },
  choice: { fields: { prompt: text(), options: field("options", [{ label: "1", value: "1" }]), as: variable("choice") } },
  value: { fields: { value: text("0"), as: variable("result") } },
  roll: { fields: { formula: formula("1d6"), show: toggle(true), as: variable("roll") } },
  targets: { fields: { selection: select(["event", "selected", "nearby", "self", "source"], "selected"),
    center: subject("self"), shape: select(["circle", "cone", "line"]),
    range: formula("30"), width: formula("5"), angle: formula("60"),
    relation: select(["any", "ally", "enemy"]), cover: toggle(true),
    includeSelf: toggle(), limit: formula("1"), as: list() } },
  each: { fields: { from: list() }, branches: ["steps"] },
  if: { fields: { ...CONDITION }, branches: ["then", "otherwise"] },
  save: { fields: { subject: subject(), ability: select(ABILITIES, "wis", true), dc: formula("8 + @prof + @abilities.wis.mod"),
    advantage: select(["normal", "advantage", "disadvantage"]), as: variable("save") } },
  damage: { fields: { subject: subject(), formula: formula("1d6"), damageType: damageType(), magical: toggle() } },
  heal: { fields: { subject: subject("self"), formula: formula("1d6") } },
  tempHP: { fields: { subject: subject("self"), formula: formula("1d6") } },
  addDamage: { events: ["attackHit"], fields: { formula: formula("1d6"), damageType: damageType(), magical: toggle() } },
  reduceDamage: { events: ["beforeDamage"], fields: { formula: formula("1d6"), damageType: damageType("all", { all: true }) } },
  spend: { fields: { resource: select(["item", "pool", "slot", "action", "bonus", "reaction"]),
    pool: text(), slot: select(["spell1", "spell2", "spell3", "spell4", "spell5", "spell6", "spell7", "spell8", "spell9", "pact"]),
    formula: formula("1") } },
  effect: { fields: { subject: subject(), key: field("variable", "effect"), name: text(), img: text(),
    duration: formula("6"), unit: select(["seconds", "rounds", "turns"]),
    expiry: select(["turnStart", "turnEnd", "sourceStart", "sourceEnd", "targetStart", "targetEnd", "shortRest", "longRest"]),
    statuses: field("statuses", []), changes: field("changes", []) } },
  removeEffect: { fields: { subject: subject(), key: variable("effect"), status: text() } },
  activity: { fields: { activity: uuid(), targeting: select(["current", "selected", "self"]), use: toggle(true) } },
  move: { fields: { subject: subject(), distance: formula("30"), movement: select(["blink", "displace", "walk"]) } },
  message: { fields: { message: paragraph(), private: toggle() } },
  stop: { fields: {} }
};

export const OPTION = { label: text(""), value: text("") };

export const CHANGE = {
  key: text(),
  mode: select(["override", "add", "multiply", "upgrade", "downgrade"], "add"),
  value: text("1")
};

const SAFE_ID = /^[a-zA-Z][\w-]{0,47}$/;
const SAFE_UUID = /^[a-zA-Z0-9._-]{1,250}$/;
const REFERENCE = /^@[a-zA-Z][\w.-]{0,160}$/;
const UNSAFE_PART = /(?:^|\.)(?:__proto__|constructor|prototype)(?:\.|$)/;
export const validVariable = value => typeof value === "string" && SAFE_ID.test(value) && !UNSAFE_PART.test(value);
export const validUuid = value => typeof value === "string" && SAFE_UUID.test(value) && !UNSAFE_PART.test(value);
export const allowedChange = key => typeof key === "string" && /^(system|token)\.[\w.-]+$/.test(key) && !UNSAFE_PART.test(key);
export const STEP_TYPES = Object.keys(STEPS);

function readField(definition, value, path, fail, syntax) {
  if (value === undefined) return structuredClone(definition.initial);
  const { type } = definition;
  if (type === "boolean" && typeof value === "boolean") return value;
  if (type === "select" && (definition.options.includes(value)
    || (definition.reference && typeof value === "string" && REFERENCE.test(value) && !UNSAFE_PART.test(value)))) return value;
  if ((type === "text" || type === "textarea") && typeof value === "string" && value.length <= definition.max) return value;
  if (type === "uuid" && (value === "" || validUuid(value))) return value;
  if (type === "variable" && validVariable(value)) return value;
  if (type === "formula" && typeof value === "string" && value.length <= 240 && value.trim() && (!syntax || syntax(value))) return value.trim();
  if (type === "options" && Array.isArray(value) && value.length > 0 && value.length <= 20) {
    const rows = value.map((row, i) => readFields(OPTION, row, `${path}.${i + 1}`, fail, syntax));
    if (new Set(rows.map(row => row.value)).size !== rows.length || rows.some(row => !row.label.trim() || !row.value.trim())) fail(path);
    return rows;
  }
  if (type === "statuses" && Array.isArray(value) && value.length <= 20 && value.every(validVariable)) return [...new Set(value)];
  if (type === "changes" && Array.isArray(value) && value.length <= 20) {
    return value.map((change, i) => {
      const row = `${path}.${i + 1}`;
      const normalized = readFields(CHANGE, change, row, fail, syntax);
      if (!allowedChange(normalized.key)) fail(`${row}.key`);
      return normalized;
    });
  }
  fail(path);
  return structuredClone(definition.initial);
}

function readFields(fields, input, path, fail, syntax) {
  return Object.fromEntries(Object.entries(fields).map(([field, definition]) => [
    field, readField(definition, input?.[field], `${path}.${field}`, fail, syntax)
  ]));
}

export function newStep(type) {
  return { type, ...readFields(STEPS[type].fields), ...Object.fromEntries((STEPS[type].branches ?? []).map(key => [key, []])) };
}

export function newWorkflow(id, event="manual") {
  return { id, name: "", enabled: true, event, activity: "", checks: [], steps: [] };
}

export function normalizeProgram(input, syntax) {
  const errors = [];
  const fail = path => { if (errors.length < 20) errors.push(path); };
  if (!input || input.version !== 1 || !["replace", "append"].includes(input.policy) || !Array.isArray(input.workflows)
    || input.workflows.length > 12) return { errors: ["program"], program: null };

  let remaining = MAX_STEPS;
  function branch(rows, event, path, level=0) {
    if (!Array.isArray(rows) || level > 7 || rows.length > MAX_STEPS) {
      fail(path);
      return [];
    }
    const result = [];
    for (const [i, step] of rows.entries()) {
      if (--remaining < 0) { fail(path); break; }
      const node = `${path}.${i + 1}`;
      const type = step?.type;
      if (!STEP_TYPES.includes(type) || (STEPS[type].events && !STEPS[type].events.includes(event))) {
        fail(node);
        continue;
      }
      const descriptor = STEPS[type];
      const fields = readFields(descriptor.fields, step, node, fail, syntax);
      if (type === "activity" && !fields.activity) fail(`${node}.activity`);
      result.push({ type, ...fields, ...Object.fromEntries((descriptor.branches ?? []).map(key => [
        key, branch(step[key] ?? [], event, `${node}.${key}`, level + 1)
      ])) });
    }
    return result;
  }

  const ids = new Set();
  const workflows = [];
  for (const [i, value] of input.workflows.entries()) {
    const path = `workflows.${i + 1}`;
    const { id, event, enabled=true, name="", activity="", checks=[] } = value ?? {};
    if (!validVariable(id) || ids.has(id) || !EVENTS.includes(event) || typeof enabled !== "boolean" || typeof name !== "string"
      || name.length > 120 || (activity && !validUuid(activity)) || !Array.isArray(checks) || checks.length > 12) {
      fail(path);
      continue;
    }
    ids.add(id);
    workflows.push({ id, event, enabled, name, activity, checks: checks.map((check, j) =>
      readFields(CONDITION, check, `${path}.checks.${j + 1}`, fail, syntax)
    ), steps: branch(value.steps, event, `${path}.steps`) });
  }
  return { errors, program: errors.length ? null : { version: 1, policy: input.policy, workflows } };
}
