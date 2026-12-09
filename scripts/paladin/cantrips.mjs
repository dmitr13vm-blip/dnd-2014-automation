import { measureWithin, toSceneDistance } from "../geometry.mjs";
import { activeToken, escape, form, local, noTotalCover, paladinSaveDC, readDocument, runOnce, select, sendNotice, warn } from "./foundry.mjs";
import { MODULE } from "./rules.mjs";
import { rollSpellSave } from "./spell-saves.mjs";

const THAUMATURGY = ["voice", "flames", "tremor", "sound", "door", "eyes"];

async function restoreLight(effect) {
  const change = effect.getFlag(MODULE, "cantripLight");
  if (!change) return;
  const token = readDocument(change.token);
  if (!token?.isOwner) return;
  const updates = {};
  for (const [key, value] of Object.entries(change.applied)) {
    if (String(token.light[key] ?? "") === String(value ?? "")) updates[`light.${key}`] = change.prior[key];
  }
  if (Object.keys(updates).length) await token.update(updates);
}

async function applyLight(activity, message, token) {
  const actor = activity.actor;
  const source = message.getAssociatedToken?.() ?? activeToken(actor);
  if (!(source && token?.isOwner && source.parent === token.parent
    && measureWithin(source, token, 5) && noTotalCover(source, token))) return warn("InvalidTarget");
  if (source !== token && token.disposition * source.disposition < 0 && token.actor) {
    const dc = paladinSaveDC(actor);
    const save = await rollSpellSave(token, { ability: "dex", dc, origin: message, activity });
    if (!save || save.total >= dc) return;
  }
  const decision = await form(activity.item.name, select("color", local("CantripLightColor"),
    [["#ffe99b", local("CantripWarmLight")], ["#ffffff", local("CantripWhiteLight")], ["#8cc8ff", local("CantripBlueLight")]]));
  const color = decision?.get("color");
  if (!["#ffe99b", "#ffffff", "#8cc8ff"].includes(color)) return;
  for (const effect of actor.effects) if (effect.getFlag(MODULE, "cantripLight")) {
    await restoreLight(effect);
    await effect.delete();
  }
  const distance = toSceneDistance(token.parent.grid, 20);
  const prior = { bright: token.light.bright, dim: token.light.dim, color: token.light.color?.toString() ?? null };
  const applied = { bright: Math.max(distance, prior.bright), dim: Math.max(distance * 2, prior.dim), color };
  await actor.createEmbeddedDocuments("ActiveEffect", [{
    type: "base", name: activity.item.name, img: activity.item.img, origin: activity.item.uuid,
    duration: { value: 1, units: "hours" }, flags: { [MODULE]: { cantripLight: { token: token.uuid, prior, applied } } }
  }]);
  await token.update(Object.fromEntries(Object.entries(applied).map(([key, value]) => [`light.${key}`, value])));
}

async function mend(activity, message, target) {
  const actor = target?.actor ?? activity.actor;
  if (!actor.isOwner) return;
  const items = [...actor.items].filter(item => item.getFlag(MODULE, "damaged") === true
    || (item.system.hp?.max > 0 && item.system.hp.value < item.system.hp.max));
  if (!items.length) return sendNotice(activity.actor, `<p>${escape(local("CantripMendingManual"))}</p>`, message.whisper);
  const response = await form(activity.item.name, select("item", local("CantripRepairItem"), items.map(item => [item.id, item.name])));
  const item = items.find(row => row.id === response?.get("item"));
  if (!item || !actor.items.has(item.id)) return;
  const hp = item.system.hp;
  if (hp?.max > 0 && hp.value < hp.max) await item.update({ "system.hp.value": Math.min(hp.max, hp.value + 1) });
  if (item.getFlag(MODULE, "damaged")) await item.unsetFlag(MODULE, "damaged");
  await sendNotice(activity.actor, `<p>${escape(local("CantripRepaired", { item: item.name }))}</p>`, message.whisper);
}

function nearbyDoors(source) {
  if (!source) return [];
  const grid = source.parent.grid;
  const a = source.getCenterPoint();
  return [...source.parent.walls].filter(wall => wall.isOwner && wall.door && wall.ds !== CONST.WALL_DOOR_STATES.LOCKED
    && grid.measurePath([a, { x: (wall.c[0] + wall.c[2]) / 2, y: (wall.c[1] + wall.c[3]) / 2 }]).distance
      <= toSceneDistance(grid, 30));
}

async function thaumaturgy(activity, message) {
  const source = message.getAssociatedToken?.() ?? activeToken(activity.actor);
  const doors = nearbyDoors(source);
  const keys = THAUMATURGY.filter(option => option !== "door" || doors.length);
  const result = await form(activity.item.name, select("option", local("SpellOption"),
    keys.map(key => [key, local(`Thaumaturgy.${key}`)])));
  const key = result?.get("option");
  if (!keys.includes(key)) return;
  if (key === "door") {
    const choice = await form(activity.item.name, select("door", local("Target"), doors.map((wall, index) => [
      wall.id, wall.getFlag(MODULE, "label") ?? `${local("Thaumaturgy.door")} ${index + 1}`
    ])));
    const door = doors.find(wall => wall.id === choice?.get("door"));
    if (!door || door.ds === CONST.WALL_DOOR_STATES.LOCKED) return;
    const { OPEN, CLOSED } = CONST.WALL_DOOR_STATES;
    await door.update({ ds: door.ds === OPEN ? CLOSED : OPEN });
  }
  await sendNotice(activity.actor, `<p>${escape(local(`Thaumaturgy.${key}`))}</p>`, message.whisper);
}

export async function resolveUtilityCantrip(activity, message, targets) {
  const key = activity.item.system.identifier;
  const target = targets[0] ?? (message.system.targets ?? []).map(row => readDocument(row.token))[0];
  if (key === "light" && activity.type === "utility") await applyLight(activity, message, target ?? message.getAssociatedToken?.());
  else if (key === "mending") await mend(activity, message, target);
  else if (key === "thaumaturgy") await thaumaturgy(activity, message);
  else return false;
  return true;
}

export function registerUtilityCantrips(supported) {
  Hooks.on("deleteActiveEffect", effect => {
    if (supported() && game.user.isActiveGM && effect.getFlag(MODULE, "cantripLight")) {
      void runOnce(`${effect.uuid}.cantrip-light`, () => restoreLight(effect));
    }
  });
  Hooks.on("updateWorldTime", () => {
    if (!supported() || !game.user.isActiveGM) return;
    const actors = new Set([...game.actors, ...[...(canvas?.scene?.tokens ?? [])].map(token => token.actor)]);
    for (const actor of actors) for (const effect of actor?.effects ?? []) {
      if (effect.duration?.expired && effect.getFlag(MODULE, "cantripLight")) {
        void runOnce(`${effect.uuid}.cantrip-light`, () => restoreLight(effect));
      }
    }
  });
}
