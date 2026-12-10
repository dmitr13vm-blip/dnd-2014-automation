import { escape, form, select } from "../paladin/foundry.mjs";
import { MODULE } from "../rule-config.mjs";
import { validUuid } from "./schema.mjs";
import { uiText } from "./text.mjs";

const calls = new Map();
const decisions = new Map();
const handled = new Map();
const TTL = 90000;
const id = () => `w_${foundry.utils.randomID()}`;

function timed(map, key, fields, fallback) {
  return new Promise(resolve => {
    const finish = value => {
      clearTimeout(timer);
      map.delete(key);
      resolve(value);
    };
    const timer = setTimeout(() => finish(fallback), TTL);
    map.set(key, { ...fields, finish });
  });
}

function send(flag, data, recipient, content) {
  return ChatMessage.create({ whisper: [recipient], content: `<p>${escape(content)}</p>`,
    flags: { [MODULE]: { [flag]: data } } });
}

export function relayAvailable() {
  const gm = game.users.activeGM;
  return !!gm && gm.id !== game.user.id && !game.user.isGM;
}

export async function forwardWorkflow(payload) {
  const gm = game.users.activeGM;
  if (!relayAvailable()) return;
  const key = id();
  const response = timed(calls, key, { from: gm.id }, undefined);
  try { await send("workflowCall", { ...payload, key }, gm.id, uiText("run")); }
  catch { calls.get(key)?.finish(undefined); }
  const outcome = await response;
  if (!outcome) ui.notifications.warn(uiText("relayUnavailable"));
  return outcome;
}

async function askPlayer(call, sender, name, prompt, bounds, choices) {
  const key = id();
  const response = timed(decisions, key, { from: sender.id, call, bounds, choices }, undefined);
  try {
    await send("workflowQuestion", { key, call, name, prompt, bounds, choices }, sender.id, prompt);
  } catch { decisions.get(key)?.finish(undefined); }
  return response;
}

function readDamage(result) {
  return (result?.damage ?? []).map(row => ({
    ...row, data: {}, formula: Roll.replaceFormulaData(row.formula, row.data, { missing: "0", warn: false })
  }));
}

function alreadyHandled(key) {
  const now = Date.now();
  for (const [previous, created] of handled) if (now - created > 300000) handled.delete(previous);
  if (handled.has(key)) return true;
  handled.set(key, now);
  return false;
}

export function registerWorkflowRelay(handleCall) {
  Hooks.on("createChatMessage", async (message, _options, userId) => {
    const sender = game.users.get(userId);
    if (!sender || sender.id !== message.author?.id) return;
    const call = message.getFlag(MODULE, "workflowCall");
    const result = message.getFlag(MODULE, "workflowResponse");
    const question = message.getFlag(MODULE, "workflowQuestion");
    const answer = message.getFlag(MODULE, "workflowAnswer");
    if (result && calls.get(result.key)?.from === sender.id) {
      calls.get(result.key).finish(result.ok ? { damage: result.damage ?? [], reductions: [] } : undefined);
      return;
    }
    const waiting = answer && decisions.get(answer.key);
    if (waiting?.from === sender.id && waiting.call === answer.call) {
      const value = answer.value;
      if (waiting.bounds) waiting.finish(Number.isInteger(value) && value >= waiting.bounds[0] && value <= waiting.bounds[1] ? value : undefined);
      else if (waiting.choices) waiting.finish(waiting.choices.some(row => row.value === value) ? value : undefined);
      else waiting.finish(value === true);
      return;
    }
    if (question && calls.get(question.call)?.from === sender.id && !alreadyHandled(question.key)) {
      const { bounds, choices } = question;
      const input = bounds ? `<label class="form-group"><span>${escape(question.prompt)}</span>
        <input type="number" name="amount" required min="${bounds[0]}" max="${bounds[1]}" value="${bounds[0]}" step="1"></label>`
        : choices ? select("option", question.prompt, choices.map(row => [row.value,row.label]))
          : `<p>${escape(question.prompt)}</p>`;
      const response = await form(question.name, input, { modal: true });
      const value = bounds ? (response?.get("amount") ? Number(response.get("amount")) : null)
        : choices ? (response?.get("option") ?? null) : Boolean(response);
      await send("workflowAnswer", { key: question.key, call: question.call, value }, sender.id, uiText("run"));
      return;
    }
    if (!call || !game.user.isActiveGM || !validUuid(call.key) || alreadyHandled(`${sender.id}:${call.key}`)) return;
    const confirm = (name, prompt) => askPlayer(call.key, sender, name, prompt);
    const number = (name, prompt, bounds) => askPlayer(call.key, sender, name, prompt, bounds);
    const choice = (name, prompt, choices) => askPlayer(call.key, sender, name, prompt, undefined, choices);
    let outcome;
    try {
      outcome = await handleCall(call, sender, { confirm, number, choice });
    } catch (error) {
      console.error("D&D 2014 Automation | Ability workflow request", error);
    }
    await send("workflowResponse", { key: call.key, ok: Boolean(outcome), damage: readDamage(outcome) }, sender.id, uiText("run"));
  });
}
