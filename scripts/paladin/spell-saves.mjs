import { magicFrom } from "../feats/metamagic.mjs";
import { requirementMode } from "../rule-config.mjs";
import { inheritedRollMode } from "../chat-mode.mjs";
import { escape, local, readDocument, runOnce } from "./foundry.mjs";
import { MODULE } from "./rules.mjs";

const pending = new Map();
const resolved = new Set();

function markResolved(key) {
  resolved.add(key);
  if (resolved.size > 512) resolved.delete(resolved.values().next().value);
}
const tests = (kind) => kind === "skill" ? CONFIG.DND5E.skills : CONFIG.DND5E.abilities;

function controller(actor) {
  const players = [...game.users].filter(user => user.active && !user.isGM && actor.testUserPermission(user, "OWNER"));
  return players.find(user => user.character?.uuid === actor.uuid) ?? players[0] ?? game.users.activeGM ?? game.user;
}

function requestKey(origin, token, ability, phase) {
  return `${origin?.id ?? foundry.utils.randomID()}.${token.uuid}.${ability}.${phase}`;
}

function canRoll(request, actor, user) {
  return user && actor?.testUserPermission(user, "OWNER")
    && (user.id === request.recipient || user.id === game.users.activeGM?.id);
}

function verifyRequest(message, request) {
  const token = readDocument(request.token);
  const origin = game.messages.get(request.origin);
  const document = readDocument(request.ruleDocument);
  const source = origin?.getAssociatedActor?.() ?? document?.actor;
  const author = message.author;
  const validAuthor = author && (author.isGM || source?.testUserPermission(author, "OWNER")
    && (!origin || author.id === origin.author?.id));
  if (!validAuthor || !canRoll(request, token?.actor, game.user)
    || !tests(request.kind)[request.ability] || !Number.isFinite(request.dc)
    || token?.actor?.uuid !== request.actor) return;
  return { token, origin };
}

function rollFor(token, ability, dc, origin, context, receipt, advantage=false, kind, disadvantage=false, workflow=false) {
  const mode = origin ? inheritedRollMode(origin) : CONFIG.Dice.BasicRoll.getMessageMode();
  const skill = kind === "skill";
  const roll = skill ? token.actor.rollSkill : token.actor.rollSavingThrow;
  const config = skill ? { skill: ability } : { ability, target: dc };
  return roll.call(token.actor, { ...config, ...(advantage || disadvantage ? { rolls: [{ options: { advantage, disadvantage } }] } : {}) },
    { configure: true }, {
    rollMode: receipt && mode === "self" ? "gm" : mode,
    data: {
      speaker: ChatMessage.getSpeaker({ actor: token.actor, token, scene: token.parent }),
      system: { ...context, origin: origin?.id },
      flags: { [MODULE]: { spellSaveReceipt: receipt, spellSave: { item: context.item?.uuid }, ...(workflow ? { workflowSave: true } : {}) } }
    }
  });
}

function matchedRoll(message, request, token) {
  const skill = request.kind === "skill";
  const used = skill ? message.system?.skill : message.system?.ability;
  if (message.type !== (skill ? "check" : "save") || message.getFlag(MODULE, "spellSaveReceipt") !== request.key
    || used && used !== request.ability
    || message.getAssociatedActor()?.uuid !== token.actor.uuid || !canRoll(request, token.actor, message.author)) return;
  const roll = message.rolls[0];
  return roll && Number.isFinite(roll.total) ? roll : undefined;
}

export function rollSpellSave(token, options) {
  return requestRoll(token, options);
}

export function rollSkillCheck(token, { skill, origin, phase, advantage=false }) {
  return requestRoll(token, { ability: skill, dc: 0, origin, phase, advantage, kind: "skill" });
}

async function requestRoll(token, { ability, dc, origin, activity, ruleDocument, phase="cast", advantage=false, disadvantage: forcedDisadvantage=false, workflow=false, kind }) {
  if (!token?.actor || !ability || !Number.isFinite(dc)) return;
  const document = ruleDocument ?? activity?.item;
  if (document && requirementMode(document) === "effects") return { total: dc - 1 };
  const magic = kind === "skill" ? null : magicFrom(origin);
  if (magic?.key === "careful" && phase === "cast" && magic.targets?.includes(token.uuid)) return { total: dc };
  const disadvantage = forcedDisadvantage || (magic?.key === "heightened" && phase === "cast" && magic.targets?.includes(token.uuid));
  const recipient = controller(token.actor);
  const context = activity?.messageSources ?? {};
  const key = requestKey(origin, token, ability, phase);
  const request = { key, token: token.uuid, actor: token.actor.uuid, recipient: recipient.id, origin: origin?.id,
    ability, dc, activity: activity?.uuid, ruleDocument: document?.uuid, advantage, disadvantage, workflow, kind };
  if (pending.has(key)) return pending.get(key).result;
  const previousRequest = origin?.id && game.messages.find(message => message.getFlag(MODULE, "spellSaveRequest")?.key === key)
    ?.getFlag(MODULE, "spellSaveRequest");
  if (previousRequest) {
    for (const message of game.messages) {
      const previous = matchedRoll(message, previousRequest, token);
      if (previous) return previous;
    }
  }
  if (recipient.id === game.user.id) {
    const [roll] = await rollFor(token, ability, dc, origin, context, previousRequest?.key, advantage, kind, disadvantage, workflow) ?? [];
    return roll;
  }
  if (previousRequest) request.recipient = previousRequest.recipient;
  let resolve;
  const result = new Promise(callback => { resolve = callback; });
  pending.set(key, { request, token, resolve, result });
  const title = origin?.getAssociatedItem?.()?.name ?? document?.name ?? local("SpellSavingThrow");
  try {
    if (!previousRequest) {
      await ChatMessage.create({
        whisper: [...new Set([recipient.id, game.users.activeGM?.id].filter(Boolean))], content: `<p>${escape(local(kind === "skill" ? "ContestedSkillRequest" : "SpellSaveRequest",
          { target: token.name, spell: title, skill: tests(kind)[ability]?.label }))}</p>`,
        flags: { [MODULE]: { spellSaveRequest: request } }
      });
    }
  } catch (error) {
    pending.delete(key);
    throw error;
  }
  return result;
}

async function performRequest(message, request, button) {
  const context = verifyRequest(message, request);
  if (!context) return;
  const { token, origin } = context;
  await runOnce(`${request.key}.player-save`, async () => {
    if (game.messages.some(card => matchedRoll(card, request, token))) return;
    const activity = origin?.getAssociatedActivity?.() ?? readDocument(request.activity);
    if (button) button.disabled = true;
    try {
      await rollFor(token, request.ability, request.dc, origin, activity?.messageSources ?? {}, request.key, request.advantage, request.kind, request.disadvantage, request.workflow);
    } finally {
      if (button) button.disabled = game.messages.some(card => matchedRoll(card, request, token));
    }
  });
}

function addButton(message, html, request) {
  const context = verifyRequest(message, request);
  if (!context || !html?.querySelector || html.querySelector("[data-dla-saving-throw]")) return;
  if (game.messages.some(card => matchedRoll(card, request, context.token))) return;
  const button = document.createElement("button");
  button.type = "button";
  button.dataset.dlaSavingThrow = request.key;
  const ability = tests(request.kind)[request.ability].label;
  button.textContent = local(request.kind === "skill" ? "ContestedSkillButton" : "SpellSaveButton", { ability, dc: request.dc });
  if (game.user.isActiveGM && request.recipient !== game.user.id) {
    button.textContent = local("TakeOverSave", { roll: button.textContent });
  }
  button.addEventListener("click", () => void performRequest(message, request, button));
  (html.querySelector(".message-content") ?? html).append(button);
}

export function registerSpellSaves(supported, resume) {
  Hooks.on("userConnected", (user, connected) => {
    if (connected || !supported() || !game.user.isActiveGM) return;
    for (const { request, token } of pending.values()) {
      if (request.recipient === user.id) ui.notifications.warn(local("OwnerDisconnected", { target: token.name }));
    }
  });
  Hooks.on("renderChatMessageHTML", (message, html) => {
    const request = message.getFlag(MODULE, "spellSaveRequest");
    if (supported() && request) addButton(message, html, request);
  });
  Hooks.on("createChatMessage", message => {
    if (!supported()) return;
    const incoming = message.getFlag(MODULE, "spellSaveRequest");
    if (incoming?.recipient === game.user.id) void performRequest(message, incoming);
    const key = message.getFlag(MODULE, "spellSaveReceipt");
    if (!key || resolved.has(key)) return;
    const entry = pending.get(key);
    if (entry) {
      const roll = matchedRoll(message, entry.request, entry.token);
      if (roll) {
        markResolved(key);
        pending.delete(key);
        entry.resolve(roll);
      }
    } else if (game.user.isActiveGM) {
      const request = game.messages.find(card => card.getFlag(MODULE, "spellSaveRequest")?.key === key)
        ?.getFlag(MODULE, "spellSaveRequest");
      const token = request && readDocument(request.token);
      if (token && matchedRoll(message, request, token)) {
        markResolved(key);
        if (!game.messages.some(card => card.id !== message.id && matchedRoll(card, request, token))) {
          resume(game.messages.get(request.origin));
        }
      }
    }
  });
}
