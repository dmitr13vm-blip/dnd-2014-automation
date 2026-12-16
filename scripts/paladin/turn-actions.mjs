import { revisedDocument } from "../sources.mjs";
import { MODULE } from "./rules.mjs";
import { enqueue, local, runOnce } from "./foundry.mjs";

const TRACKED = {
  action: { id: "dlaActionSpent", label: "ActionSpent", img: "modules/dnd-2014-automation/assets/abilities/oath-blade.webp" },
  bonus: { id: "dlaBonusSpent", label: "BonusSpent", img: "modules/dnd-2014-automation/assets/abilities/dawnburst.webp" },
  reaction: { id: "dlaReactionSpent", label: "ReactionSpentStatus", img: "modules/dnd-2014-automation/assets/abilities/radiant-shield.webp" }
};
const queues = new Map();

function tracked() {
  return globalThis.game?.settings?.get(MODULE, "trackTurnActions") === true;
}

function position(combat, actor, token) {
  const turns = combat.turns ?? [];
  if (token) return turns.findIndex(entry => entry.tokenId === token.id && entry.actor?.uuid === actor.uuid);
  const matches = turns.filter(entry => entry.actor?.uuid === actor.uuid);
  return matches.length === 1 ? turns.indexOf(matches[0]) : -1;
}

function turnCycle(combat, index) {
  return `${combat.id}.${combat.round - (combat.turn < index ? 1 : 0)}.${combat.turns[index]?.id}`;
}

function marker(actor, data, combat, cycle) {
  return actor.effects.find(effect => {
    const spend = effect.getFlag(MODULE, "turnAction");
    return !effect.disabled && effect.statuses.has(data.id) && (!spend || spend.combat === combat && spend.cycle === cycle);
  });
}

export function reactionRecorded(token) {
  const combat = game.combats.active;
  if (!tracked() || !combat?.started || !token?.actor) return false;
  const index = position(combat, token.actor, token);
  return index >= 0 && !!marker(token.actor, TRACKED.reaction, combat.id, turnCycle(combat, index));
}

export async function noteSpent(actor, type, token, { onTurn=true }={}) {
  const data = TRACKED[type];
  const combat = game.combats.active;
  if (!tracked() || !data || !actor?.isOwner || !combat?.started) return;
  const index = position(combat, actor, token);
  if (index < 0 || (type !== "reaction" && onTurn && index !== combat.turn)) return;
  const cycle = turnCycle(combat, index);
  return enqueue(queues, actor.uuid, async () => {
    if (!combat.started || turnCycle(combat, index) !== cycle || marker(actor, data, combat.id, cycle)) return;
    const id = CONFIG.statusEffects[data.id]?._id;
    const flags = { [MODULE]: { turnAction: { combat: combat.id, cycle } } };
    const existing = actor.effects.get(id);
    if (existing) return existing.update({ disabled: false, flags });
    await actor.createEmbeddedDocuments("ActiveEffect", [{
      _id: id, type: "condition", name: local(data.label), img: data.img, statuses: [data.id],
      system: { type: data.id }, flags
    }], { keepId: true });
  });
}

function clearSpent(actor, combat, current) {
  if (!actor?.isOwner) return;
  void enqueue(queues, actor.uuid, () => runOnce(`${actor.uuid}.reset-spent-actions`, async () => {
    const ids = actor.effects.filter(effect => {
      const mark = effect.getFlag(MODULE, "turnAction");
      if (mark?.combat === combat.id) return mark.cycle !== current;
      if (mark) return false;
      return Object.values(TRACKED).some(data => effect.statuses.has(data.id));
    }).map(effect => effect.id);
    if (ids.length) await actor.deleteEmbeddedDocuments("ActiveEffect", ids);
  }));
}

export function registerTurnActions(supported=()=>true) {
  game.settings.register(MODULE, "trackTurnActions", {
    name: "DLA.Settings.TrackTurnActions.Name", hint: "DLA.Settings.TrackTurnActions.Hint",
    config: true, scope: "world", type: Boolean, default: true
  });
  Hooks.once("setup", () => {
    if (game.system.id !== "dnd5e") return;
    for (const data of Object.values(TRACKED)) {
      const condition = { name: local(data.label), img: data.img };
      CONFIG.DND5E.conditionTypes[data.id] = condition;
      CONFIG.statusEffects[data.id] = { ...condition, id: data.id, _id: dnd5e.utils.staticID(`dnd5e${data.id}`) };
    }
  });
  Hooks.on("dnd5e.postUseActivity", (activity, _usage, result) => {
    if (!supported() || revisedDocument(activity.item) || activity.type === "attack" || activity.item.system.identifier === "counterspell"
      && activity.item.getFlag(MODULE, "paladinSpell") === false) return;
    void runOnce(`${activity.uuid}.record-use`, () => noteSpent(activity.actor, activity.activation?.type,
      result.message?.getAssociatedToken?.()));
  });
  Hooks.on("dnd5e.postRollAttack", (rolls, { subject }) => {
    const message = rolls[0]?.parent;
    if (!supported() || revisedDocument(subject?.item) || message?.author?.id !== game.user.id) return;
    const override = message.getFlag(MODULE, "barbarianAttackActivation");
    const reaction = message.getFlag(MODULE, "paladinCounter") || message.getFlag(MODULE, "paladinOpportunity");
    const usage = message.getOriginatingMessage()?.getFlag(MODULE, "metamagic");
    const type = message.getFlag(MODULE, "featActivation") ?? (usage?.key === "quickened" ? "bonus" : null) ?? message.getFlag(MODULE, "monkAttack")?.activation ?? override ?? (reaction ? "reaction" : subject.activation?.type);
    void runOnce(`${message.id}.record-attack`, () => noteSpent(subject.actor, type, message.getAssociatedToken?.()));
  });
  Hooks.on("createChatMessage", message => {
    if (!supported() || !tracked() || !game.user.isActiveGM) return;
    const mark = message.getFlag(MODULE, "protectionUsed");
    const scene = message.getAssociatedToken?.()?.parent;
    if (!mark || !scene) return;
    const protector = [...scene.tokens].find(token => token.actor?.getFlag(MODULE, "protection")?.id === mark);
    if (protector) void runOnce(`${message.id}.record-protection`, () => noteSpent(protector.actor, "reaction", protector));
  });
  Hooks.on("combatTurnChange", (combat, previous, current) => {
    if (!supported() || !game.user.isActiveGM || !current?.round
      || (previous?.combatantId === current.combatantId && previous.round === current.round)) return;
    const actor = combat.combatants.get(current.combatantId)?.actor;
    clearSpent(actor, combat, `${combat.id}.${current.round}.${current.combatantId}`);
  });
  const clean = combat => {
    if (!supported() || !game.user.isActiveGM) return;
    for (const entry of combat.combatants) clearSpent(entry.actor, combat);
  };
  Hooks.on("deleteCombat", clean);
  Hooks.on("updateCombat", (combat, changed) => { if ("round" in changed && !combat.started) clean(combat); });
}
