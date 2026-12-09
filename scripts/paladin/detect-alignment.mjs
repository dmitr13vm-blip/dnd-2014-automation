import { automationEnabled } from "../rule-config.mjs";
import { measureWithin, toSceneDistance } from "../geometry.mjs";
import { activeToken, escape, local, readDocument, runOnce, sendNotice } from "./foundry.mjs";
import { creatureKind, MODULE } from "./rules.mjs";
import { relativePosition } from "./actions.mjs";

const KINDS = new Set(["aberration", "celestial", "elemental", "fey", "fiend", "undead"]);
const reports = new Map();

export function alignmentSide(value) {
  const name = String(value ?? "").trim().toLowerCase();
  if (["lg", "ng", "cg"].includes(name) || /\bgood\b|добр/i.test(name)) return "good";
  if (["le", "ne", "ce"].includes(name) || /\bevil\b|зл(?:ой|ая|ое|об)/i.test(name)) return "evil";
}

function crossesBarrier(source, target) {
  const a = source.getCenterPoint();
  const b = target.getCenterPoint();
  return [...(source.parent.regions ?? [])].some(region => {
    if (!/\[(lead|detection-barrier)\]/i.test(region.name)) return false;
    const points = [a, b];
    if (source.segmentizeRegionMovementPath?.(region, [
      { x: source.x, y: source.y, elevation: source.elevation },
      { x: target.x, y: target.y, elevation: target.elevation }
    ])?.some(segment => segment.type === CONST.REGION_MOVEMENT_SEGMENTS.ENTER)) return true;
    return points.some(point => region.testPoint(point));
  });
}

function collect(source, radius) {
  const rows = [...source.parent.tokens].flatMap(target => {
    if (target === source || !target.actor || !measureWithin(source, target, radius) || crossesBarrier(source, target)) return [];
    const site = target.getFlag?.(MODULE, "divinePresence");
    const kind = creatureKind(target.actor);
    const raw = target.actor.system.details?.alignment;
    const side = alignmentSide(raw?.value ?? raw);
    const labels = [
      KINDS.has(kind) && local(`DetectionKind.${kind}`),
      ["consecrated", "desecrated"].includes(site) && local(`Presence.${site}`),
      side && local(`DetectionSide.${side}`)
    ].filter(Boolean);
    return labels.length ? [`${labels.join(" · ")} · ${relativePosition(source, target)}`] : [];
  });
  const a = source.getCenterPoint();
  const grid = source.parent.grid;
  for (const region of source.parent.regions ?? []) {
    const site = /\[(consecrated|desecrated)\]/i.exec(region.name)?.[1]?.toLowerCase();
    const bounds = region.bounds;
    if (!site || !bounds || !(region.includedInLevel?.(source.level) ?? true)) continue;
    const x = Math.max(bounds.x, Math.min(a.x, bounds.x + bounds.width));
    const y = Math.max(bounds.y, Math.min(a.y, bounds.y + bounds.height));
    const target = { x, y, elevation: source.elevation, parent: source.parent,
      getCenterPoint: () => ({ x, y }), getSize: () => ({ width: 0, height: 0 }) };
    if (grid.measurePath([a, { x, y }]).distance <= toSceneDistance(grid, radius)
      && !crossesBarrier(source, target)) rows.push(`${local(`Presence.${site}`)} · ${relativePosition(source, target)}`);
  }
  return rows.sort();
}

async function announce(effect, data, force=false) {
  const source = readDocument(data.source) ?? activeToken(effect.parent);
  const item = readDocument(data.item);
  if (!source || effect.disabled || effect.isSuppressed || effect.duration?.expired || !automationEnabled("spells", item)) return;
  const rows = collect(source, data.radius);
  const last = JSON.stringify(rows);
  if (!force && reports.get(effect.uuid) === last) return;
  reports.set(effect.uuid, last);
  const users = [...game.users].filter(user => user.isGM || user.id === data.author);
  if (!users.length) return;
  const content = rows.length ? `<ul>${rows.map(row => `<li>${escape(row)}</li>`).join("")}</ul>`
    : `<p>${escape(local("DetectionNone"))}</p>`;
  await sendNotice(source.actor, `<p><strong>${escape(local("DetectionTitle"))}</strong></p>${content}`, users.map(user => user.id));
}

export async function beginDetection(activity, message, concentration) {
  const source = message.getAssociatedToken?.() ?? activeToken(activity.actor);
  if (!source) return;
  const effect = activity.actor.effects.get(concentration);
  if (!effect?.isOwner) return;
  const native = Number(activity.target?.template?.size);
  const data = { source: source.uuid, item: activity.item.uuid, author: message.author.id, radius: native > 0 ? native : 30 };
  await effect.setFlag(MODULE, "detectAlignment", data);
  await announce(effect, data, true);
}

export function registerDetection(supported) {
  const update = scene => {
    if (!supported() || !game.user.isActiveGM || !scene) return;
    const actors = new Set([...scene.tokens].map(token => token.actor).filter(Boolean));
    for (const actor of actors) for (const effect of actor.effects) {
      const data = effect.getFlag(MODULE, "detectAlignment");
      if (data) void runOnce(`${effect.uuid}.detect-alignment`, () => announce(effect, data));
    }
  };
  Hooks.on("moveToken", token => update(token.parent));
  Hooks.on("createToken", token => update(token.parent));
  Hooks.on("updateActor", (_actor, changes) => {
    if (changes.system?.details?.alignment !== undefined) update(canvas?.scene);
  });
  Hooks.on("deleteToken", token => update(token.parent));
  Hooks.on("deleteActiveEffect", effect => reports.delete(effect.uuid));
  Hooks.on("canvasReady", canvas => update(canvas.scene));
}
