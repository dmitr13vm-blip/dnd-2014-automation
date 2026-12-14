import { automationEnabled, ruleValue } from "../rule-config.mjs";
import { measureDistance, toSceneDistance } from "../geometry.mjs";
import { activeToken, enqueue, escape, form, isTeleportAction, local, noTotalCover, readDocument, runOnce, select,
  targetTokens } from "./foundry.mjs";
import { MODULE } from "./rules.mjs";
import { rollSpellSave } from "./spell-saves.mjs";
import { tokenInTemplate } from "./spell-templates.mjs";

const AREAS = new Set(["spirit-guardians", "moonbeam", "cloudkill", "zone-of-truth"]);
const queues = new Map();

export function areaSpell(item) {
  return AREAS.has(item?.system.identifier);
}

function information(effect) {
  const area = effect?.getFlag(MODULE, "spellArea");
  return area && !effect.disabled && !effect.duration?.expired
    && automationEnabled("spells", readDocument(area.activity)?.item) ? area : null;
}

function inArea(data, token, position) {
  const source = readDocument(data.source);
  if (!source || source.parent !== token.parent) return false;
  if (data.spared?.includes(token.uuid) || source === token && data.key === "spirit-guardians") return false;
  if (data.key !== "spirit-guardians") {
    return tokenInTemplate(token, readDocument(data.template), position) && noTotalCover(source, token, position);
  }
  const item = readDocument(data.activity)?.item;
  const radius = ruleValue(data.key, "radius", item, Number(item?.system.target?.template?.size || 15));
  return measureDistance(source, token, { to: position }) <= toSceneDistance(token.parent.grid, radius) + 1e-6
    && noTotalCover(source, token, position);
}

// A single drag may cross the whole area or leave and re-enter it. Inspect
// completed segments only. Teleportation tests the arrival but skips the path.
export function entersArea(movement, destination, grid, contains) {
  const waypoints = movement.passed?.waypoints ?? [];
  const origin = movement.origin ?? waypoints[0];
  if (!origin) return contains(destination);
  let from = { ...destination, ...origin };
  let inside = contains(from);
  for (const point of [...waypoints, destination]) {
    const to = { ...from, ...point };
    const dx = to.x - from.x, dy = to.y - from.y, dz = (to.elevation ?? 0) - (from.elevation ?? 0);
    const cells = Math.max(Math.hypot(dx, dy) / (grid.size || 1), Math.abs(dz) / (grid.distance || 1));
    const jump = isTeleportAction(point.action ?? movement.action) || to.level !== from.level;
    const steps = jump ? 1 : Math.min(256, Math.max(1, Math.ceil(cells * 4)));
    for (let n = 1; n <= steps; n++) {
      const t = n / steps;
      const next = contains(n === steps ? to : { ...from, x: from.x + dx * t, y: from.y + dy * t,
        elevation: (from.elevation ?? 0) + dz * t });
      if (next && !inside) return true;
      inside = next;
    }
    from = to;
  }
  return false;
}

export async function chooseAreaOptions(activity, usage, dialog, message) {
  const { actor, item } = activity;
  const responses = [];
  if (item.system.identifier === "spirit-guardians") {
    const origin = activeToken(actor);
    const tokens = origin ? [...origin.parent.tokens].filter(token =>
      token !== origin && token.actor && noTotalCover(origin, token)) : [];
    const selectTargets = tokens.filter(token => !token.hidden).map(token =>
      `<label class="form-group"><input type="checkbox" name="spare" value="${escape(token.uuid)}">${escape(token.name)}</label>`)
      .join("");
    const response = await form(item.name, `<p>${escape(local("GuardiansSpare"))}</p>`
      + select("damage", local("SpellOption"), [["radiant", local("Radiant")], ["necrotic", local("Necrotic")]])
      + `<div style="max-height:20rem;overflow:auto">${selectTargets}</div>`);
    if (!response) return;
    responses.push(response.get("damage"), ...response.getAll("spare"));
  }
  return activity.use({ ...usage, dlaAreaChoice: responses }, dialog, message);
}

export async function markSpellArea(activity, results, targets) {
  const message = results.message;
  const key = activity.item.system.identifier;
  const concentration = activity.actor.effects.get(message.system.concentration);
  const template = results.templates?.[0]?.document ?? results.templates?.[0];
  const saved = activity.actor.effects.find(effect => information(effect)?.key === key);
  if (!concentration && key === "moonbeam" && saved && template) {
    const data = information(saved);
    const old = readDocument(data.template);
    await saved.setFlag(MODULE, "spellArea", { ...data, template: template.uuid });
    if (old?.isOwner && old.uuid !== template.uuid) await old.delete();
    return true;
  }
  if (!concentration && key !== "zone-of-truth") return true;
  const source = message.getAssociatedToken?.();
  if (!source) return true;
  if (!template && key !== "spirit-guardians") return true;
  const refs = activity.item.system.activities.filter(entry => entry.type === "save");
  const rule = key === "zone-of-truth" ? refs[0] : refs.find(entry => entry.damage.parts.length);
  if (!rule) return true;
  const [damage, ...spared] = targets ?? [];
  const data = { cast: message.id, activity: rule.uuid, source: source.uuid, key, template: template?.uuid,
    damage: damage === "necrotic" ? "necrotic" : "radiant", spared, scaling: Number(message.system.scaling) || 0 };
  if (concentration) await concentration.setFlag(MODULE, "spellArea", data);
  else await activity.actor.createEmbeddedDocuments("ActiveEffect", [{
    type: "base", name: activity.item.name, img: activity.item.img, transfer: false, origin: activity.item.uuid,
    duration: { value: Number(activity.duration.value) || 10, units: "minutes" },
    system: { changes: [] }, flags: { [MODULE]: { spellArea: data } }
  }]);
  return true;
}

function currentAreas(scene) {
  const actors = new Set([...scene.tokens].map(token => token.actor));
  return [...actors].flatMap(actor => actor?.effects?.map(information).filter(Boolean) ?? []);
}

function tickKey(combat) {
  return combat?.started ? `${combat.id}.${combat.round}.${combat.turn}` : `time.${game.time.worldTime}`;
}

async function damageFromArea(token, area, turn) {
  const { actor } = token;
  const receipt = actor.getFlag(MODULE, `areaTurns.${area.cast}`);
  if (receipt === turn || receipt?.turn === turn || receipt?.failed || actor.statuses.has("dead")) return;
  const activity = readDocument(area.activity);
  if (!activity) return;
  const cast = game.messages.get(area.cast);
  const abilities = activity.save.ability;
  const dc = activity.save.dc.value;
  const save = await rollSpellSave(token, { ability: abilities.first(), dc, origin: cast, activity, phase: turn });
  if (!save) return;
  if (area.key === "zone-of-truth") {
    const caster = readDocument(area.source)?.actor;
    const users = [...game.users].filter(user => user.isGM || caster?.testUserPermission(user, "OWNER")
      || actor.testUserPermission(user, "OWNER"));
    const failed = save.total < dc;
    await actor.setFlag(MODULE, `areaTurns.${area.cast}`, { turn, failed });
    await ChatMessage.create({ content: `<p>${escape(local(failed ? "TruthFailed" : "TruthSaved", { actor: token.name }))}</p>`,
      whisper: users.map(user => user.id) });
    return;
  }
  let item = activity.item;
  if (area.key === "spirit-guardians") {
    const parts = activity.toObject().damage.parts.map(part => ({
      ...part, types: part.types.includes(area.damage) ? [area.damage] : part.types
    }));
    item = item.clone({
      "flags.dnd5e.scaling": area.scaling,
      [`system.activities.${activity.id}.damage.parts`]: parts
    }, { keepId: true });
  } else if (area.scaling) item = item.scaledClone(area.scaling);
  const scaled = item.system.activities.get(activity.id);
  const rolls = await scaled.rollDamage({}, { configure: false }, { data: { speaker: cast?.speaker } });
  if (!rolls?.length) return;
  const parts = dnd5e.dice.aggregateDamageRolls(rolls, { respectProperties: true }).map(roll => ({
    type: roll.options.type, value: roll.total, properties: new Set(roll.options.properties ?? [])
  }));
  const result = save.total >= dc ? scaled.damage.onSave : "full";
  if (result === "full" || result === "half") await actor.applyDamage(parts, {
    isDelta: true, multiplier: result === "half" ? 0.5 : 1, originatingMessage: cast
  });
  await actor.setFlag(MODULE, `areaTurns.${area.cast}`, turn);
}

async function speed(token, areas) {
  const { actor } = token;
  const slowed = actor.effects.find(effect => effect.getFlag(MODULE, "guardianSlow"));
  const guardians = areas.filter(area => area.key === "spirit-guardians" && inArea(area, token));
  if (slowed && !guardians.length) await slowed.delete();
  if (guardians.length) {
    const modifiers = guardians.map(area => ({
      area, percent: ruleValue(area.key, "speedPercent", readDocument(area.activity)?.item)
    }));
    const { area, percent } = modifiers.reduce((lowest, entry) => entry.percent < lowest.percent ? entry : lowest);
    const owner = readDocument(area.source)?.actor;
    const effect = owner?.effects.find(effect => information(effect)?.cast === area.cast);
    const changes = ["walk", "swim", "climb", "fly", "burrow"].map(mode => ({
      key: `system.attributes.movement.speeds.${mode}`, type: "multiply", value: percent / 100
    }));
    if (slowed) {
      if (slowed.getFlag("dnd5e", "dependentOn") !== effect?.uuid
        || Number(slowed.system.changes[0]?.value) !== percent / 100) {
        await slowed.update({ "flags.dnd5e.dependentOn": effect?.uuid, "system.changes": changes });
      }
      return;
    }
    await actor.createEmbeddedDocuments("ActiveEffect", [{
      name: local("GuardiansSlow"), img: "icons/svg/aura.svg", type: "base",
      flags: { dnd5e: { dependentOn: effect?.uuid }, [MODULE]: { guardianSlow: true } },
      system: { changes }
    }]);
  }
}

function scheduleAreas(token, combat, movement) {
  if (!token?.actor?.isOwner || !token.parent) return;
  const turn = tickKey(combat);
  const destination = { x: token.x, y: token.y, elevation: token.elevation, level: token.level };
  const path = movement && { origin: movement.origin && { ...movement.origin }, action: movement.action,
    passed: { waypoints: movement.passed?.waypoints?.map(point => ({ ...point })) } };
  void enqueue(queues, token.uuid, () => runOnce(token.uuid + ".spell-area",
    () => processToken(token, turn, path, destination)));
}

async function processToken(token, turn, movement, destination) {
  const areas = currentAreas(token.parent);
  await speed(token, areas);
  for (const area of areas) {
    if (area.spared?.includes(token.uuid) || (area.source === token.uuid && area.key === "spirit-guardians")) continue;
    const inside = position => inArea(area, token, position);
    if (movement ? entersArea(movement, destination, token.parent.grid, inside) : inside(destination)) {
      await damageFromArea(token, area, turn);
    }
  }
  if (movement && areas.some(area => area.source === token.uuid && area.key === "spirit-guardians")) {
    for (const other of token.parent.tokens) if (other !== token && other.actor?.isOwner) await speed(other, areas);
  }
}

export function registerAreaSpells(supported) {
  Hooks.on("moveToken", (token, movement) => {
    if (supported() && game.user.isActiveGM) scheduleAreas(token, game.combats.active, movement);
  });
  Hooks.on("combatTurnChange", (combat, previous, current) => {
    if (!supported() || !game.user.isActiveGM || !current?.round
      || (previous?.combatantId === current.combatantId && previous.round === current.round)) return;
    const token = combat.combatants.get(current.combatantId)?.token;
    if (token) scheduleAreas(token, combat);
  });
  Hooks.on("deleteActiveEffect", effect => {
    const area = effect.getFlag(MODULE, "spellArea");
    if (!supported() || !game.user.isActiveGM || !area?.template) return;
    const template = readDocument(area.template);
    if (template?.isOwner) void runOnce(`${effect.uuid}.spell-template`, () => template.delete());
  });
}
