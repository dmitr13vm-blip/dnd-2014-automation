import { measureWithin } from "../geometry.mjs";
import { activeToken, enqueue, escape, form, local, noTotalCover, readDocument, runOnce, select,
  targetTokens } from "./foundry.mjs";
import { MODULE } from "./rules.mjs";

const AREAS = new Set(["spirit-guardians", "moonbeam", "cloudkill"]);
const queues = new Map();

export function areaSpell(item) {
  return AREAS.has(item?.system.identifier);
}

function information(effect) {
  const area = effect?.getFlag(MODULE, "spellArea");
  return area && !effect.disabled && !effect.duration?.expired ? area : null;
}

function inArea(data, token, position) {
  const source = readDocument(data.source);
  if (!source || source.parent !== token.parent || !noTotalCover(source, token)) return false;
  if (data.spared?.includes(token.uuid) || source === token && data.key === "spirit-guardians") return false;
  if (data.key === "spirit-guardians" && !position) return measureWithin(source, token, 15);
  const template = data.key === "spirit-guardians" ? source : readDocument(data.template);
  if (!template || template.parent !== token.parent) return false;
  const point = position ? token.getMovementOrigin(position) : token.getCenterPoint();
  const origin = data.key === "spirit-guardians" ? source.getCenterPoint() : template;
  const distance = data.key === "moonbeam" ? 5 : data.key === "cloudkill" ? 20 : 15;
  if (data.key === "moonbeam" && Math.abs((position?.elevation ?? token.elevation) - (template.elevation ?? 0)) > 40) {
    return false;
  }
  const pixels = distance * token.parent.grid.size / token.parent.grid.distance;
  return Math.hypot(point.x - origin.x, point.y - origin.y) <= pixels;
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
  if (!concentration) return true;
  const source = message.getAssociatedToken?.();
  if (!source) return true;
  if (!template && key !== "spirit-guardians") return true;
  const refs = activity.item.system.activities.filter(entry => entry.type === "save");
  const rule = refs.find(entry => entry.damage.parts.length);
  if (!rule) return true;
  const [damage, ...spared] = targets ?? [];
  const data = { cast: message.id, activity: rule.uuid, source: source.uuid, key, template: template?.uuid,
    damage: damage === "necrotic" ? "necrotic" : "radiant", spared, scaling: Number(message.system.scaling) || 0 };
  await concentration.setFlag(MODULE, "spellArea", data);
  return true;
}

function currentAreas(scene) {
  const actors = new Set([...scene.tokens].map(token => token.actor));
  return [...actors].flatMap(actor => actor?.effects?.map(information).filter(Boolean) ?? []);
}

function tickKey(combat) {
  return combat?.started ? `${combat.id}.${combat.round}.${combat.turn}` : `time.${game.time.worldTime}`;
}

async function damageFromArea(token, area, combat) {
  const { actor } = token;
  const turn = tickKey(combat);
  if (actor.getFlag(MODULE, `areaTurns.${area.cast}`) === turn || actor.statuses.has("dead")) return;
  const activity = readDocument(area.activity);
  if (!activity) return;
  const cast = game.messages.get(area.cast);
  const units = area.key === "moonbeam" ? "con" : area.key === "cloudkill" ? "con" : "wis";
  const dc = activity.save.dc.value;
  const [save] = await actor.rollSavingThrow({ ability: units, target: dc }, { configure: false }, {
    data: { speaker: ChatMessage.getSpeaker({ actor, token, scene: token.parent }),
      system: { ...activity.messageSources, origin: cast?.id } }
  }) ?? [];
  if (!save) return;
  const base = area.key === "moonbeam" ? [2, 10, "radiant"]
    : area.key === "cloudkill" ? [5, 8, "poison"] : [3, 8, area.damage];
  const [dice, sides, type] = base;
  const roll = await new Roll(`${dice + area.scaling}d${sides}`).evaluate();
  await roll.toMessage({ flavor: activity.item.name, speaker: cast?.speaker });
  await actor.applyDamage([{ type, value: roll.total, properties: new Set(["mgc"]) }], {
    isDelta: true, multiplier: save.total >= dc ? 0.5 : 1, originatingMessage: cast
  });
  await actor.setFlag(MODULE, `areaTurns.${area.cast}`, turn);
}

async function speed(token, areas) {
  const { actor } = token;
  const slowed = actor.effects.find(effect => effect.getFlag(MODULE, "guardianSlow"));
  const guardians = areas.filter(area => area.key === "spirit-guardians" && inArea(area, token));
  if (slowed && !guardians.length) await slowed.delete();
  if (!slowed && guardians.length) {
    const owner = readDocument(guardians[0].source)?.actor;
    const effect = owner?.effects.find(effect => information(effect)?.cast === guardians[0].cast);
    await actor.createEmbeddedDocuments("ActiveEffect", [{
      name: local("GuardiansSlow"), img: "icons/svg/aura.svg", type: "base",
      flags: { dnd5e: { dependentOn: effect?.uuid }, [MODULE]: { guardianSlow: true } },
      system: { changes: ["walk", "swim", "climb", "fly", "burrow"].map(mode => ({
        key: `system.attributes.movement.${mode}`, type: "multiply", value: 0.5
      })) }
    }]);
  }
}

async function processToken(token, combat, movement) {
  if (!token?.actor?.isOwner || !token.parent) return;
  const areas = currentAreas(token.parent);
  await speed(token, areas);
  for (const area of areas) {
    const origin = movement?.origin;
    if (origin && inArea(area, token, origin)) continue;
    if (inArea(area, token)) await damageFromArea(token, area, combat);
  }
  if (movement && areas.some(area => area.source === token.uuid && area.key === "spirit-guardians")) {
    for (const other of token.parent.tokens) if (other !== token && other.actor?.isOwner) await speed(other, areas);
  }
}

export function registerAreaSpells(supported) {
  Hooks.on("moveToken", (token, movement) => {
    if (supported() && game.user.isActiveGM) {
      void enqueue(queues, token.uuid, () => runOnce(`${token.uuid}.spell-area`,
        () => processToken(token, game.combats.active, movement)));
    }
  });
  Hooks.on("combatTurnChange", (combat, previous, current) => {
    if (!supported() || !game.user.isActiveGM || !current?.round
      || (previous?.combatantId === current.combatantId && previous.round === current.round)) return;
    const token = combat.combatants.get(current.combatantId)?.token;
    if (token) void enqueue(queues, token.uuid, () => runOnce(`${token.uuid}.spell-area`,
      () => processToken(token, combat)));
  });
  Hooks.on("deleteActiveEffect", effect => {
    const area = effect.getFlag(MODULE, "spellArea");
    if (!supported() || !game.user.isActiveGM || !area?.template) return;
    const template = readDocument(area.template);
    if (template?.isOwner) void runOnce(`${effect.uuid}.spell-template`, () => template.delete());
  });
}
