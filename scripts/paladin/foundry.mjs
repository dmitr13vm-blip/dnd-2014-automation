import { measureWithin } from "../geometry.mjs";
import { resolveRollToken } from "../saving-throws.mjs";
import { MODULE, PALADIN_PACK, paladinLevel } from "./rules.mjs";

const operations = new Set();

export function local(key, data) {
  const id = `DLA.Paladin.${key}`;
  return data ? game.i18n.format(id, data) : game.i18n.localize(id);
}

export function warn(key, data) {
  ui.notifications.warn(local(key, data));
  return false;
}

export function escape(text) {
  return String(text).replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char]);
}

export async function form(title, content) {
  return foundry.applications.api.DialogV2.wait({
    window: { title },
    content, rejectClose: false,
    buttons: [
      { action: "apply", label: local("Confirm"), default: true,
        callback: (_event, button) => new FormData(button.form) },
      { action: "cancel", label: local("Cancel"), callback: () => null }
    ]
  });
}

export function select(name, label, options) {
  return `<label class="form-group"><span>${escape(label)}</span><select name="${escape(name)}">${options
    .map(([value, text]) => `<option value="${escape(value)}">${escape(text)}</option>`).join("")}</select></label>`;
}

export async function runOnce(key, action) {
  if (operations.has(key)) return;
  operations.add(key);
  try {
    return await action();
  } catch (error) {
    Hooks.onError(MODULE, error, { log: "error", notify: "error" });
  } finally {
    operations.delete(key);
  }
}

export function activeToken(actor) {
  if (!actor) return null;
  const speaker = ChatMessage.getSpeaker({ actor });
  const scene = game.scenes.get(speaker?.scene) ?? canvas?.scene;
  return resolveRollToken(actor, speaker, scene);
}

export function targetTokens(source, maxFeet, filter=() => true) {
  if (!source) return [];
  return [...source.parent.tokens].filter(target => target.actor && filter(target)
    && (target === source || measureWithin(source, target, maxFeet)));
}

export function noTotalCover(source, target) {
  if (source === target) return true;
  if (target.actor?.statuses?.has("coverTotal")) return false;
  if (canvas?.scene !== source.parent) return false;

  const checkCollision = CONFIG.Canvas.polygonBackends?.sight?.testCollision;
  if (!checkCollision) return true;
  const origin = source.getCenterPoint();
  const destination = target.getCenterPoint();
  const backend = CONFIG.Canvas.polygonBackends.sight;
  return !backend.testCollision(origin, destination, { type: "sight", mode: "any", source: source.object?.vision });
}

export function targetDescriptor(token) {
  return {
    actor: token.actor.uuid,
    token: token.uuid,
    ac: token.actor.system.attributes?.ac?.value ?? null,
    img: token.texture?.src,
    name: token.name
  };
}

export function availableUses(item) {
  return Math.max(0, item.system.uses?.value ?? 0);
}

export async function spendUses(item, amount) {
  if (!item.isOwner || !Number.isSafeInteger(amount) || amount < 1 || availableUses(item) < amount) {
    return warn("NoUses");
  }
  await item.update({ "system.uses.spent": (item.system.uses.spent ?? 0) + amount });
  return true;
}

export function readDocument(uuid) {
  return uuid ? fromUuidSync(uuid, { strict: false }) : null;
}

export async function paladinDocuments(filter) {
  const pack = game.packs.get(PALADIN_PACK);
  return pack?.getDocuments(filter) ?? [];
}

export function paladinSaveDC(actor) {
  return actor.classes?.paladin?.spellcasting?.save
    ?? (8 + actor.system.attributes.prof + actor.system.abilities.cha.mod);
}

export function paladinActor(actor, level) {
  return actor?.isOwner && paladinLevel(actor) >= level;
}

export function sendNotice(actor, content, whisper) {
  return ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }), content, whisper });
}
