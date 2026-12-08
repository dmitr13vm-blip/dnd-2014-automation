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

export async function form(title, content, { cancelLabel=local("Cancel"), modal=false }={}) {
  return foundry.applications.api.DialogV2.wait({
    window: { title },
    content, modal, rejectClose: false,
    buttons: [
      { action: "apply", label: local("Confirm"), default: true,
        callback: (_event, button) => new FormData(button.form) },
      { action: "cancel", label: cancelLabel, callback: () => null }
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

export function enqueue(queue, key, action) {
  const last = queue.get(key);
  const pending = (last ?? Promise.resolve()).catch(() => {}).then(action);
  queue.set(key, pending);
  return pending.finally(() => {
    if (queue.get(key) === pending) queue.delete(key);
  });
}

export function activeToken(actor) {
  if (!actor) return null;
  const speaker = globalThis.ChatMessage?.getSpeaker({ actor });
  const scene = game.scenes?.get?.(speaker?.scene) ?? globalThis.canvas?.scene;
  return resolveRollToken(actor, speaker, scene);
}

export function targetTokens(source, maxFeet, filter=() => true) {
  if (!source) return [];
  return [...source.parent.tokens].filter(target => target.actor && filter(target)
    && (target === source || measureWithin(source, target, maxFeet)));
}

function crossesWall(origin, target, [x1, y1, x2, y2]) {
  const dx = target.x - origin.x;
  const dy = target.y - origin.y;
  const wx = x2 - x1;
  const wy = y2 - y1;
  const divisor = dx * wy - dy * wx;
  if (!divisor) return false;
  const x = x1 - origin.x;
  const y = y1 - origin.y;
  const ray = (x * wy - y * wx) / divisor;
  const wall = (x * dy - y * dx) / divisor;
  return ray > 0 && ray < 1 && wall >= 0 && wall <= 1;
}

function coverPoints(token) {
  const grid = token.parent.grid;
  const occupied = !grid?.isGridless && token.getOccupiedGridSpaceOffsets
    ? Array.from(token.getOccupiedGridSpaceOffsets()) : [];
  return occupied.length > 1 ? occupied.map(cell => grid.getCenterPoint(cell)) : [token.getCenterPoint()];
}

export function noTotalCover(source, target) {
  if (source === target) return true;
  if (!source?.parent || source.parent !== target?.parent || target.actor?.statuses?.has("coverTotal")) return false;

  const walls = [...(source.parent.walls ?? [])].filter(wall => wall.c?.length === 4 && !wall.isOpen
    && !(wall.door && wall.ds === (CONST.WALL_DOOR_STATES?.OPEN ?? 1))
    && (wall.move || wall.sight === (CONST.WALL_SENSE_TYPES?.NORMAL ?? 20)));
  if (!walls.length) return true;
  const origins = coverPoints(source);
  const destinations = coverPoints(target);
  return origins.some(origin => destinations.some(destination =>
    !walls.some(wall => crossesWall(origin, destination, wall.c))));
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
  return Math.max(0, item?.system.uses?.value ?? 0);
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
