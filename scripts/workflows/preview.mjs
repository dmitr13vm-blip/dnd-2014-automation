import { activeToken, escape, form, select } from "../paladin/foundry.mjs";
import { amount, asSubject, executeWorkflow } from "./engine.mjs";
import { foundryActions } from "./foundry-actions.mjs";
import { DAMAGE_TYPES } from "./schema.mjs";
import { uiText } from "./text.mjs";

const nameOf = target => target?.token?.name || target?.actor?.name || uiText("noTarget");
const damageLabel = type => CONFIG.DND5E.damageTypes[type]?.label ?? type;
const label = type => uiText(type === "save" ? "saveStep" : type);

// Explicit allowlist. A new live operation must never become executable by a preview.
export async function previewRule(item, rule, context, saveTotal) {
  const lines = [];
  const log = (...parts) => lines.push(parts.filter(value => value != null && value !== "").join(" · "));
  const impact = async (state, target, step) => {
    const value = Math.max(0, await amount(state, step.formula));
    log(label(step.type), nameOf(target), value, step.damageType && damageLabel(step.damageType));
  };
  const effect = (_state, target, step) => log(label(step.type), nameOf(target), step.name || step.key,
    step.statuses?.join(", ") || step.status);
  const services = {
    evaluate: (formula, data, options) => foundryActions.evaluate(formula, data, { ...options, show: false }),
    confirm: foundryActions.confirm, number: foundryActions.number, choice: foundryActions.choice,
    async targets(state, step) {
      const targets = await foundryActions.targets(state, step);
      log(label(step.type), targets.map(nameOf).join(", ") || uiText("noTarget"));
      return targets;
    },
    save(_state, target, step, dc) {
      log(label("save"), nameOf(target), step.ability, saveTotal, saveTotal >= dc ? "≥" : "<", dc);
      return target?.actor ? saveTotal : undefined;
    },
    damage: impact, heal: impact, tempHP: impact, effect, removeEffect: effect,
    async spend(state, step) {
      const value = await amount(state, step.formula, { deterministic: true });
      log(label("spend"), step.resource === "pool" ? step.pool : step.resource === "slot" ? step.slot : uiText(step.resource), value);
      return value >= 0;
    },
    activity(_state, step) { log(label("activity"), step.activity); return true; },
    move(_state, target, step) { log(label("move"), nameOf(target), uiText(step.movement), step.distance); },
    message(_state, text) { log(label("message"), text); },
    trace(state, step, halted) {
      if (["roll", "value", "confirm", "number", "choice"].includes(step.type)) {
        log(label(step.type), step.as, state.vars[step.as]);
      }
      if (step.type === "reduceDamage") log(label("reduceDamage"), uiText("previewLeft", { value: state.event.remaining }));
      if (step.type === "addDamage") log(label("addDamage"), step.formula, damageLabel(state.result.damage.at(-1).type));
      if (halted && !["if", "each"].includes(step.type)) log(label("stop"));
    }
  };
  const result = await executeWorkflow(item, { ...rule, name: uiText("preview") + " · " + (rule.name || item.name) }, context, services);
  if (!result.matched) log(uiText("previewUnmatched"));
  else if (!lines.length) log(uiText("previewEmpty"));
  return lines;
}

function numeric(key, value) {
  return '<label class="form-group"><span>' + escape(uiText(key)) + '</span><input type="number" step="1" required name="'
    + key + '" value="' + value + '"></label>';
}

export async function showPreview(item, rule, selected) {
  const self = item.actor ? activeToken(item.actor) : globalThis.canvas?.tokens?.controlled?.[0]?.document;
  const actor = item.actor ?? self?.actor;
  if (!actor) return ui.notifications.warn(uiText("previewActor"));
  const receiving = ["beforeDamage", "damageTaken"].includes(rule.event);
  const title = uiText("preview") + " · " + (rule.name || item.name);
  const attackTypes = ["mwak", "rwak", "msak", "rsak"];
  if (receiving) attackTypes.splice(0, 2, "rwak", "mwak");
  const inputs = [
    "<p>" + escape(uiText("previewHint")) + "</p>",
    "<p>" + escape(actor.name) + " · " + escape(selected.map(nameOf).join(", ") || uiText("noTarget")) + "</p>",
    numeric("previewSave", 10)
  ];
  if (receiving) inputs.push(numeric("previewDamage", 12),
    select("damageType", uiText("damageType"), DAMAGE_TYPES.map(type => [type, damageLabel(type)])));
  if (receiving || rule.event.startsWith("attack")) {
    inputs.push(select("attackType", uiText("previewAttack"), attackTypes.map(type => [type, type])));
  }
  const answer = await form(title, inputs.join(""), { modal: true });
  if (!answer) return;
  const value = Math.max(0, Number(answer.get("previewDamage")));
  const type = answer.get("damageType");
  const attackType = answer.get("attackType");
  const saveTotal = Number(answer.get("previewSave"));
  const event = { type: rule.event, attackType, weapon: attackType?.endsWith("wak"), hit: rule.event === "attackHit" };
  if (receiving) Object.assign(event, { amount: value, remaining: value, damageTypes: [type], damageParts: [{ type, value }] });
  if (rule.event === "save") event.total = saveTotal;
  const context = { self, selected, event, source: receiving ? selected[0] : asSubject(self ?? actor),
    targets: receiving ? [asSubject(self ?? actor)] : selected };
  const lines = await previewRule({ name: item.name, actor }, rule, context, saveTotal);
  await foundry.applications.api.DialogV2.wait({
    window: { title }, modal: true, rejectClose: false,
    content: '<ol style="max-height:50vh;overflow:auto">' + lines.map(line => "<li>" + escape(line) + "</li>").join("") + "</ol>",
    buttons: [{ action: "close", label: uiText("previewClose"), default: true }]
  });
}
