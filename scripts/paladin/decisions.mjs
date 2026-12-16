import { activeToken, availableUses, escape, form, local, readDocument, runOnce, select, spendUses } from "./foundry.mjs";
import { reserveReaction, reactionAvailable } from "./combat.mjs";
import { canAct, lateFeature } from "./progression.mjs";
import { legacyFeature, MODULE } from "./rules.mjs";
import { moduleText } from "../content-language.mjs";

const pending = new Map();
const promptActions = new Set([
  "undying-sentinel", "divine-allegiance", "aura-of-the-guardian", "glorious-defense", "glorious-counter",
  "soul-of-vengeance", "relentless-avenger", "living-legend", "living-legend-save", "vigilant-rebuke",
  "mortal-bulwark", "mortal-plane", "elder-champion", "rebuke-the-violent", "counterspell", "ceremony-consent",
  "barbarian-hunt-consent", "barbarian-hunt-damage", "barbarian-impel-consent", "barbarian-crushing-throw",
  "barbarian-infectious-fury", "barbarian-forced-attack", "barbarian-tail-defense", "barbarian-spirit-shield",
  "barbarian-retaliation", "barbarian-unstable-backlash", "barbarian-desert-retort", "barbarian-sea-retort",
  "class-defend", "class-ward", "species-defend", "species-endurance",
  "barbarian-grapple-defense", "monk-defend", "monk-mastery", "monk-return-missile", "monk-redirect", "monk-sun-shield",
  "monk-opportunist", "feat-telekinesis", "feat-defensive-duelist", "feat-metallic", "feat-second-chance", "feat-sentinel", "feat-polearm", "feat-mage-slayer"
]);
let clientDecisions = Promise.resolve();

function owner(actor) {
  const players = [...game.users].filter(user => user.active && !user.isGM && actor.testUserPermission(user, "OWNER"));
  return players.find(user => user.character?.uuid === actor.uuid) ?? players[0] ?? game.users.activeGM
    ?? (actor.isOwner ? game.user : null);
}

function takingAttack(actor, request, choice) {
  if (["feat-sentinel", "feat-polearm", "feat-mage-slayer"].includes(request.action)) {
    void import("../feats/advanced-combat.mjs").then(({ rollFeatCounter }) =>
      rollFeatCounter(actor, choice, request.details.token, request.action))
      .catch(error => Hooks.onError(MODULE, error, { log: "error", notify: "error" }));
    return;
  }
  if (["monk-opportunist", "monk-return-missile"].includes(request.action)) {
    void import("../monk/reactions.mjs").then(({ rollMonkCounter }) =>
      rollMonkCounter(actor, choice, request.details.token, request.action === "monk-return-missile"))
      .catch(error => Hooks.onError(MODULE, error, { log: "error", notify: "error" }));
    return;
  }
  if (!["soul-of-vengeance", "glorious-counter", "barbarian-retaliation", "barbarian-forced-attack"].includes(request.action)) return;
  void import("./reactions.mjs").then(({ rollCounter }) => rollCounter(actor, choice, request.details.token))
    .catch(error => Hooks.onError(MODULE, error, { log: "error", notify: "error" }));
}

function promptLabel(action) {
  if (action.startsWith("class-")) return moduleText("ClassDecisions." + action + ".title");
  if (action.startsWith("species-")) return moduleText("SpeciesDecisions." + action + ".title");
  if (action.startsWith("feat-")) return moduleText(`Feats.Decisions.${action}.title`);
  if (action.startsWith("barbarian-")) return moduleText(`Barbarian.Decisions.${action}.title`);
  if (action.startsWith("monk-")) return moduleText(`Monk.Decisions.${action}.title`);
  return local(action === "ceremony-consent" ? "CeremonyConsent" : `Late.${action}`);
}

function resource(actor, key) {
  return lateFeature(actor, key) ?? (key === "channel-divinity" ? legacyFeature(actor, key) : null);
}

async function commit(actor, request) {
  if (!request.reaction && !request.spend) return true;
  if (!canAct(actor)) return false;
  const item = request.spend && resource(actor, request.spend);
  const source = request.reaction && activeToken(actor);
  if ((request.spend && (!item || !availableUses(item))) || (request.reaction && !reactionAvailable(source))) return false;
  if (request.reaction && !(await reserveReaction(source))) return false;
  return !request.spend || spendUses(item, 1);
}

function show(actor, request) {
  const action = async () => {
    const { action, details, choices } = request;
    if (!actor.isOwner || !promptActions.has(action) || (request.expires && Date.now() >= request.expires)) return;
    if (request.spend && !availableUses(resource(actor, request.spend))) return;
    if (request.reaction && !reactionAvailable(activeToken(actor))) return;
    const consent = action === "ceremony-consent";
    const label = promptLabel(action);
    const content = `<p>${escape(consent ? local("CeremonyConsentPrompt", { ...details, rite: local(`Rite.${details.rite}`) })
      : action.startsWith("class-") ? moduleText("ClassDecisions." + action + ".prompt", details)
      : action.startsWith("species-") ? moduleText("SpeciesDecisions." + action + ".prompt", details)
      : action.startsWith("feat-") ? moduleText(`Feats.Decisions.${action}.prompt`, details)
        : action.startsWith("barbarian-") ? moduleText(`Barbarian.Decisions.${action}.prompt`, details)
        : action.startsWith("monk-") ? moduleText(`Monk.Decisions.${action}.prompt`, details)
        : local(`Prompt.${action}`, details))}</p>`
      + (choices.length > 1 ? select("option", label, choices.map(({ id, name }) => [id, name])) : "");
    const response = await form(label, content, { modal: true, cancelLabel: local("SkipChoice") });
    if (!response || (request.expires && Date.now() >= request.expires)) return;
    const choice = choices.length === 1 ? choices[0].id : response.get("option");
    if (choices.some(option => option.id === choice) && await commit(actor, request)) return choice;
  };
  const entry = clientDecisions.catch(() => {}).then(action);
  clientDecisions = entry;
  return entry;
}

export async function chooseFor(actor, action, details={}, {
  reaction=false, spend=null, choices=[{ id: "yes", name: "" }]
}={}) {
  const recipient = owner(actor);
  if (!recipient) return;
  const request = { id: foundry.utils.randomID(), actor: actor.uuid, recipient: recipient.id,
    action, details, reaction, spend, choices };
  if (recipient.id === game.user.id) {
    const choice = await show(actor, request);
    if (choice) takingAttack(actor, request, choice);
    return choice;
  }
  request.expires = Date.now() + 35000;
  const result = new Promise(resolve => {
    const timer = setTimeout(() => {
      pending.delete(request.id);
      resolve();
    }, 35000);
    pending.set(request.id, { recipient: recipient.id, choices, resolve: choice => {
      clearTimeout(timer);
      pending.delete(request.id);
      resolve(choice);
    } });
  });
  try {
    await ChatMessage.create({
      whisper: [recipient.id], content: `<p>${escape(promptLabel(action))}</p>`,
      flags: { [MODULE]: { optionalPaladinRequest: request } }
    });
  } catch (error) {
    pending.get(request.id)?.resolve();
    throw error;
  }
  return result;
}

export function registerDecisions(supported) {
  Hooks.on("createChatMessage", message => {
    if (!supported()) return;
    const reply = message.getFlag(MODULE, "optionalPaladinReply");
    const waiting = pending.get(reply?.id);
    if (waiting && waiting.recipient === message.author?.id) {
      waiting.resolve(waiting.choices.some(choice => choice.id === reply.choice) ? reply.choice : undefined);
      return;
    }
    const request = message.getFlag(MODULE, "optionalPaladinRequest");
    if (request?.recipient !== game.user.id || !message.author || message.author.id === game.user.id
      || !promptActions.has(request.action)) return;
    const actor = readDocument(request.actor);
    if (!actor?.isOwner || !Array.isArray(request.choices) || !request.choices.length) return;
    void runOnce(`${request.id}.optional-paladin`, async () => {
      const choice = await show(actor, request);
      await ChatMessage.create({
        whisper: [message.author.id], content: `<p>${escape(local(choice ? "ChoiceConfirmed" : "SkipChoice"))}</p>`,
        flags: { [MODULE]: { optionalPaladinReply: { id: request.id, choice: choice ?? null } } }
      });
      if (choice) takingAttack(actor, request, choice);
    });
  });
}
