import { registerUtilityCantrips, resolveUtilityCantrip } from "./cantrips.mjs";
import { beginDetection, registerDetection } from "./detect-alignment.mjs";
import { automationEnabled, passesRule, requirementMode, ruleValue } from "../rule-config.mjs";
import { inheritedRollMode } from "../chat-mode.mjs";
import { measureWithin, toSceneDistance } from "../geometry.mjs";
import { attackHits } from "../weapon-combat.mjs";
import { resolveWorkflowSave } from "../workflow-rules.mjs";
import { activeToken, confirmRule, enqueue, escape, form, local, noTotalCover, paladinSaveDC, readDocument, registerMovementRule, runOnce,
  select, sendNotice, targetDescriptor, targetTokens, warn } from "./foundry.mjs";
import { applyDamageWithChoices } from "./reactions.mjs";
import { evades } from "../monk/reactions.mjs";
import { creatureKind, MODULE } from "./rules.mjs";
import { areaSpell, chooseAreaOptions, markSpellArea, registerAreaSpells } from "./spell-areas.mjs";
import { assignSpellChoice, offerCounterspell, registerRites, resolveCeremony, resolveCounterspell } from "./spell-choices.mjs";
import { resolveCompelledDuel } from "./spell-effects.mjs";
import { registerSpellSaves, rollSpellSave } from "./spell-saves.mjs";
import { registerBeaconOfHope } from "./spell-beacon.mjs";
import { tokenInTemplate } from "./spell-templates.mjs";
import { attachWardingBond, registerWardingBond } from "./warding-bond.mjs";

const PACK = `${MODULE}.paladin-spells-2014`;
const toSeconds = { round: 6, minute: 60, hour: 3600, day: 86400, week: 604800, month: 2592000 };
const SLEEP = new Set(["sleep", "unconscious"]);
const targetTypes = new Set(["ally", "creature", "enemy", "monster"]);
const askTarget = new Set(["bless", "shield-of-faith", "sanctuary", "command", "warding-bond", "cure-wounds",
  "compelled-duel", "healing-word", "aid", "heroism", "beacon-of-hope", "prayer-of-healing", "death-ward",
  "haste", "protection-from-energy", "lesser-restoration", "greater-restoration", "remove-curse",
  "protection-from-poison", "protection-from-evil-and-good", "revivify", "raise-dead", "healing-touch",
  "ceremony", "guidance", "resistance", "spare-the-dying"]);
const effectChoices = new Set(["bestow-curse", "blindness-deafness", "calm-emotions", "enhance-ability",
  "protection-from-energy"]);
const repeatSaves = new Map([
  ["blindness-deafness", "con"], ["hold-person", "wis"], ["hold-monster", "wis"],
  ["crown-of-madness", "wis"], ["confusion", "wis"], ["compulsion", "wis"]
]);
const wardTriggers = new Set(["attack", "save", "damage"]);
const laterAttack = Symbol("spellAttackEffects");
const damageReceipts = Symbol("resolvedSpellDamage");
const queues = new Map();
const active = effect => !effect.disabled && !effect.isSuppressed && !effect.system?.expired && !effect.duration?.expired;

export function moduleSpell(item) {
  if (!automationEnabled("spells", item)) return false;
  if (item?.type === "feat" && (item.getFlag?.(MODULE, "summonHealing") || ["breath","heal"].includes(item.getFlag?.(MODULE, "speciesActivity")))) return true;
  return item?.type === "spell" && (item.pack === PACK || item._stats?.compendiumSource?.startsWith(`Compendium.${PACK}.`)
    || item.getFlag?.(MODULE, "featSpell") || item.getFlag?.(MODULE, "monkSpell") || item.getFlag?.(MODULE, "originSpell") || typeof item.getFlag?.(MODULE, "paladinSpell") === "boolean");
}

const mode = message => message ? inheritedRollMode(message) : CONFIG.Dice.BasicRoll.getMessageMode();

export function spellEffects(actor, key) {
  return (actor?.effects?.filter(effect => {
    const data = effect.getFlag(MODULE, "spellEffect");
    return active(effect) && data?.key === key && automationEnabled("spells", readDocument(data.item ?? effect.origin));
  }) ?? []);
}

function effectRule(effect, key, field) {
  const data = effect?.getFlag(MODULE, "spellEffect");
  return ruleValue(key, field, readDocument(data?.item ?? effect?.origin));
}

function responsible(message) {
  const author = message.author;
  const source = message.getAssociatedActor();
  const gm = game.users.activeGM;
  return author && source && (gm?.id ?? author.id) === game.user.id
    && (author.isGM || source.testUserPermission(author, "OWNER"));
}

const choicePath = `flags.${MODULE}.spellChoice`;

function timedRule(key, activity) {
  if (activity.id === "DlaTierHolyBurst") return true;
  if (areaSpell(activity.item) && activity.type === "utility") return false;
  if (key === "sanctuary" && activity.type === "save") return false;
  if (["elemental-weapon", "holy-weapon", "aura-of-life", "aura-of-purity",
    "circle-of-power", "crusaders-mantle"].includes(key)) return false;
  return !["summon", "enchant", "attack"].includes(activity.type);
}

function spellDC(activity, source) {
  const mod = activity.getRollData?.().mod;
  return activity.save?.dc?.value || (Number.isFinite(mod) ? mod + 8 + source.system.attributes.prof : paladinSaveDC(source));
}

export function saveMultiplier(saved, onSave) {
  if (!saved) return 1;
  return onSave === "half" ? 0.5 : onSave === "full" ? 1 : 0;
}

const alternativeTargets = message => message.getFlag(MODULE, "ruleTargets") === true
  && requirementMode(message.getAssociatedItem?.()) === "warn";

function spellRange(item, range) {
  const key = item?.system.identifier;
  if (!["aura-of-vitality", "compelled-duel"].includes(key) || range?.units !== "ft") return range;
  const value = ruleValue(key, "radius", item, Number(range.value));
  return value == null ? range : { units: range.units, value };
}

function targetInRange(source, target, range, template) {
  if (!source || !target.parent) return true;
  if (source.parent !== target.parent || !noTotalCover(source, target)) return false;
  if (range?.units === "self" && !template) return source.uuid === target.uuid;
  if (range?.units === "touch") return measureWithin(source, target, 5);
  return range?.units !== "ft" || range.value === "" || range.value == null || measureWithin(source, target, range.value);
}

function applyToSpellTarget(message, token) {
  const source = message.getAssociatedToken?.();
  if (source && source.parent !== token.parent) return false;
  const item = message.getAssociatedItem?.();
  const range = spellRange(item, message.system.range);
  return alternativeTargets(message) || passesRule(
    targetInRange(source, token, range, message.system.target?.template?.type), item
  );
}

const getToken = descriptor => {
  const token = readDocument(descriptor?.token);
  return token?.actor?.uuid === descriptor.actor ? token : null;
};

function layoutTargets(message, ready) {
  const templateType = message.system.target?.template?.type;
  const byActor = new Map();
  for (const uuid of ready?.area ?? []) {
    const target = readDocument(uuid);
    const origin = message.getAssociatedToken?.();
    if (templateType && target?.actor && target.parent === origin?.parent
      && passesRule(noTotalCover(origin, target), message.getAssociatedItem?.())) {
      byActor.set(target.actor.uuid, target);
    }
  }
  for (const record of ready?.placedTemplate ? [] : message.system.targets ?? []) {
    const token = getToken(record);
    if (token && applyToSpellTarget(message, token)) byActor.set(token.actor.uuid, token);
  }
  const rawCount = message.system.target?.affects?.count;
  const activity = message.getAssociatedActivity?.({ scaled: true });
  const cap = activity?.item?.system.identifier === "ceremony" && message.getFlag(MODULE, "spellChoice") === "wedding" ? 2
    : rawCount?.includes?.("@") && activity ? new Roll(rawCount, activity.getRollData()).evaluateSync().total : Number(rawCount);
  const bypass = alternativeTargets(message) || requirementMode(activity?.item) === "effects";
  return [...byActor.values()].slice(0, !bypass && cap > 0 ? cap : undefined);
}

async function nativeEffects(activity, message) {
  const level = Number(message.system.level ?? activity.item.system.level);
  const refs = activity.effects ?? [];
  const uuid = activity.item._stats?.compendiumSource;
  const backup = uuid && (!refs.length || refs.some(ref => !activity.item.effects.has(ref._id))) ? await fromUuid(uuid) : null;
  const original = backup?.system?.activities?.get(activity.id);
  const primary = activity.effects?.length ? activity.effects : original?.effects;
  return (primary ?? []).flatMap(ref => {
    const effect = activity.item.effects.get(ref._id) ?? backup?.effects.get(ref._id);
    if (!effect || level < (ref.level?.min ?? -Infinity) || level > (ref.level?.max ?? Infinity)) return [];
    return [{ effect, ref }];
  });
}

function effectDuration(effect, activity) {
  if (effect.duration?.value > 0) return effect.toObject().duration;
  const duration = activity.duration;
  const seconds = Number(duration?.value) * (toSeconds[duration?.units] ?? 0);
  return seconds ? { value: seconds, units: "seconds" } : {};
}

async function applyEffect(actor, template, activity, message, data={}) {
  const key = activity.item.system.identifier;
  const spell = { key, source: activity.actor.uuid, cast: message.id, activity: activity.uuid,
    dc: spellDC(activity, activity.actor), ...data };
  const existing = actor.effects.find(effect => active(effect) && effect.getFlag(MODULE, "spellEffect")?.key === key
    && (key !== "hunters-mark" || effect.getFlag(MODULE, "spellEffect")?.source === spell.source));
  if (existing?.getFlag(MODULE, "spellEffect")?.cast === message.id) return;
  const copy = template?.toObject() ?? { name: activity.item.name, img: activity.item.img, type: "base",
    system: { changes: [] } };
  delete copy._id;
  delete copy._stats;
  const statuses = copy.statuses ?? [];
  if (statuses.some(status => actor.system.traits?.ci?.value?.has(status))) return;
  if (key === "sleep" && statuses.some(status => SLEEP.has(status)) && hasFeyAncestry(actor)) return;
  const existingLevel = existing?.getFlag(MODULE, "spellEffect")?.level;
  spell.level = message.system.level;
  if (existingLevel > spell.level) return;

  const concentration = activity.actor.effects.get(message.system.concentration);
  if (message.system.concentration && !concentration) return;
  const modifications = template && activity.getAppliedEffectChanges?.(template, { chatMessage: message, target: actor });
  const result = foundry.utils.mergeObject(copy, modifications ?? {});
  foundry.utils.mergeObject(result, {
    duration: effectDuration(template ?? {}, activity), disabled: false, transfer: false, origin: activity.item.uuid,
    flags: {
      dnd5e: { dependentOn: concentration?.uuid, scaling: message.system.scaling, spellLevel: message.system.level },
      [MODULE]: { spellEffect: { ...spell, profile: template?.id } }
    },
    system: { origin: { activity: activity.uuid, effect: concentration?.uuid, message: message.uuid, profile: template?.id } }
  });
  if (key === "command" && game.combats.active?.started) result.duration = {};
  if (result.system.changes?.length) {
    result.system.changes = await CONFIG.ActiveEffect.documentClass.forApplication(result.system.changes, activity, actor);
  }
  if (existing) await existing.delete();
  return (await actor.createEmbeddedDocuments("ActiveEffect", [result]))[0];
}

export function hasFeyAncestry(actor) {
  return actor?.itemTypes?.feat?.some(feat => feat.system.identifier === "fey-ancestry"
    && feat.getFlag(MODULE, "originFeature")) ?? false;
}

async function saveAgainst(token, activity, message, ability=activity.save?.ability?.first(), phase) {
  if (requirementMode(activity.item) === "effects") return false;
  const dc = spellDC(activity, activity.actor);
  const roll = await rollSpellSave(token, { ability, dc, origin: message, activity, phase });
  return roll ? roll.total >= dc : null;
}

const RESTORABLE_CONDITIONS = ["blinded", "deafened", "paralyzed", "poisoned"];

function restorationOptions(actor) {
  const effects = actor.effects.filter(active);
  const conditions = RESTORABLE_CONDITIONS.filter(status => actor.statuses.has(status)
    && effects.some(effect => effect.statuses.has(status)));
  const diseases = effects.filter(effect => effect.statuses.has("diseased"));
  return [
    ...conditions.map(id => [id, local(`Restoration.${id}`)]),
    ...diseases.map(effect => [`disease:${effect.id}`, local("RestorationDisease", { name: effect.name })])
  ];
}

async function restoreCondition(actor, choice) {
  if (!restorationOptions(actor).some(([value]) => value === choice)) return;
  const disease = choice.startsWith("disease:") ? choice.slice(8) : null;
  const status = disease ? "diseased" : choice;
  for (const effect of actor.effects.filter(active)) {
    if (!effect.statuses.has(status) || (disease && disease !== effect.id)) continue;
    const retained = [...effect.statuses].filter(id => id !== status);
    if (retained.length) await effect.update({ statuses: retained });
    else await effect.delete();
  }
}

function validSpellTarget(key, actor) {
  if (key === "lesser-restoration") return restorationOptions(actor).length > 0;
  const kind = creatureKind(actor);
  if (key === "hold-person" || key === "dominate-person" || key === "crown-of-madness") return kind === "humanoid";
  if (key === "dominate-beast" || key === "speak-with-animals") return kind === "beast";
  if (["command", "sleep"].includes(key) && kind === "undead") return false;
  if (["cure-wounds", "prayer-of-healing"].includes(key) && ["undead", "construct"].includes(kind)) return false;
  return true;
}

function damageParts(message) {
  if (!message?.rolls?.length) return [];
  return dnd5e.dice.aggregateDamageRolls(message.rolls, { respectProperties: true }).map(roll => ({
    type: roll.options.type, value: roll.total, properties: new Set(roll.options.properties ?? [])
  }));
}

async function dealDamage(actor, parts, roll, cast, multiplier=1) {
  if (!parts.length || multiplier === 0 || actor.getFlag(MODULE, `spellDamage.${cast.id}`)) return;
  const options = roll.system.getDamageApplicationOptions?.({ multiplier }) ?? { multiplier };
  await applyDamageWithChoices(actor, parts, {
    ...options, isDelta: true, originatingMessage: roll, [damageReceipts]: cast.id
  });
}

async function canCastOn(activity, source, targets, message) {
  const key = activity.item.system.identifier;
  const neg = wardTriggers.has(activity.type) && !["zone-of-truth", "detect-thoughts"].includes(key);
  if (neg) return sanctuaryTargets(activity.actor, targets, message, activity);
  if (key === "warding-bond") return targets.filter(token => token.actor.uuid !== source.uuid
    && (alternativeTargets(message) || passesRule(source.system.attributes.hp.value > 0, activity.item)));
  return targets;
}

async function resolveUsage(message) {
  if (message.type !== "usage" || !responsible(message)) return;
  const ready = message.getFlag(MODULE, "spellReady");
  if (!ready || message.getFlag(MODULE, "spellResolved")) return;
  const source = message.getAssociatedActor();
  const activity = message.getAssociatedActivity({ scaled: true });
  if (!moduleSpell(activity?.item) || activity.actor?.uuid !== source.uuid) return;
  const key = activity.item.system.identifier;
  const choice = message.getFlag(MODULE, "spellChoice");
  if (!timedRule(key, activity)) return;
  if (message.getFlag(MODULE, "countered")) return;
  if (key !== "counterspell" && await offerCounterspell(message)) return;
  const isSelf = activity.target.affects?.type === "self" && !activity.target.template?.type;
  const candidates = layoutTargets(message, ready).filter(token => token.actor.isOwner
    && (alternativeTargets(message) || passesRule(validSpellTarget(key, token.actor), activity.item))
    && (key !== "healing-touch" || token.actor !== source));
  const targets = await canCastOn(activity, source, candidates, message);
  if (await resolveUtilityCantrip(activity, message, targets)) {
    await message.setFlag(MODULE, "spellResolved", true);
    return;
  }
  const templates = await nativeEffects(activity, message);
  const duration = activity.duration;
  const timed = Boolean(toSeconds[duration?.units] && Number(duration.value));
  const roll = game.messages.get(ready.roll);
  if (ready.roll && (!["damage", "healing"].includes(roll?.type)
    || roll.getOriginatingMessage()?.id !== message.id
    || roll.getAssociatedActivity()?.uuid !== activity.uuid || roll.author?.id !== message.author?.id)) return;
  const parts = damageParts(roll);
  let rows = targets.map(token => ({ token, actor: token.actor }));
  if (isSelf) rows = [{ token: message.getAssociatedToken?.(), actor: source }];
  if (key === "detect-evil-and-good") {
    await beginDetection(activity, message, ready.concentration);
    await message.setFlag(MODULE, "spellResolved", true);
    return;
  }
  if (key === "compelled-duel") {
    const [target] = targets;
    if (targets.length === 1) await resolveCompelledDuel(activity, message, target, ready.concentration);
    await message.setFlag(MODULE, "spellResolved", true);
    return;
  }
  if (key === "ceremony" || key === "counterspell") {
    if (key === "ceremony") await resolveCeremony(activity, message, choice, rows);
    else await resolveCounterspell(activity, message, choice);
    await message.setFlag(MODULE, "spellResolved", true);
    return;
  }
  if (key === "sleep") rows = await sleepTargets(activity, message, rows);
  if (key === "lesser-restoration") {
    for (const { actor } of rows) await restoreCondition(actor, choice);
    await message.setFlag(MODULE, "spellResolved", true);
    return;
  }
  if (["dispel-magic", "remove-curse", "protection-from-poison"].includes(key)) {
    await removeEffects(activity, message, rows.map(row => row.actor));
  }
  if (key === "spirit-shroud") {
    const chosen = (ready.chosen ?? []).filter(uuid => message.system.targets.some(target => target.token === uuid));
    await applyEffect(source, null, activity, message, { damage: choice, chosen });
  } else {
    await Promise.all(rows.map(async ({ token, actor }) => {
      if (actor.getFlag(MODULE, `spellApplications.${message.id}`)) return;
      const saved = activity.type === "save" && token ? await saveAgainst(token, activity, message) : false;
      if (saved === null) return;
      return enqueue(queues, actor.uuid, async () => {
        if (actor.getFlag(MODULE, `spellApplications.${message.id}`)) return;
        if (["revivify", "raise-dead"].includes(key)) {
          if (!actor.statuses.has("dead") || ["construct", "undead"].includes(creatureKind(actor))) return;
          await actor.toggleStatusEffect("dead", { active: false });
        }
        if (key === "aid") {
          const current = spellEffects(actor, key)[0]?.getFlag(MODULE, "spellEffect");
          const amount = Math.max(0, ((message.system.level ?? 2) - Math.max(1, current?.level ?? 1)) * 5);
          for (const { effect } of templates) await applyEffect(actor, effect, activity, message, { target: token?.uuid });
          if (amount) await actor.applyDamage([{ type: "healing", value: amount }], { isDelta: true });
          await actor.setFlag(MODULE, `spellApplications.${message.id}`, true);
          return;
        }
        if (key === "armor-of-agathys") {
          const temp = parts.find(part => part.type === "temphp")?.value;
          if (temp && temp >= actor.system.attributes.hp.temp) {
            await dealDamage(actor, parts, roll, message);
            await applyEffect(actor, null, activity, message, { retaliation: temp });
          }
        } else if (roll) {
          const onSave = activity.damage?.onSave;
          const ability = [...(activity.save?.ability ?? [])][0];
          const multiplier = evades(actor, ability, onSave) ? (saved ? 0 : 0.5) : saveMultiplier(saved, onSave);
          await dealDamage(actor, parts, roll, message, multiplier);
        }
        const applicable = templates.filter(({ effect, ref }) =>
          (!saved || ref.onSave === true) && (!effectChoices.has(key) || effect.id === choice));
        if (key === "warding-bond") {
          await attachWardingBond(source, token, message.getAssociatedToken?.(), () =>
            applyEffect(actor, applicable[0]?.effect, activity, message, { target: token?.uuid }), activity.item);
          await actor.setFlag(MODULE, `spellApplications.${message.id}`, true);
          return;
        }
        for (const { effect } of applicable) {
          await applyEffect(actor, effect, activity, message, { target: token?.uuid, command: key === "command" ? choice : undefined });
        }
        if (!applicable.length && timed && !saved && ["sanctuary", "protection-from-evil-and-good", "gentle-repose", "death-ward",
          "heroism"].includes(key)) {
          await applyEffect(actor, null, activity, message, { target: token?.uuid });
        }
        if (key === "heroism" && !saved) await heroism(actor, activity.actor);
        if (key === "spare-the-dying" && actor.system.attributes?.hp.value === 0 && !actor.statuses.has("dead")
          && !["undead", "construct"].includes(creatureKind(actor))) await actor.toggleStatusEffect("stable", { active: true });
        await actor.setFlag(MODULE, `spellApplications.${message.id}`, true);
      });
    }));
  }
  if (wardTriggers.has(activity.type) || ready.roll && roll?.type === "damage") {
    if (targets.some(token => isEnemy(source, token))) await endSanctuary(source);
  }
  await message.setFlag(MODULE, "spellResolved", true);
}

function areaTargets(templates) {
  return templates.flatMap(template => {
    const doc = template.document ?? template;
    return [...(doc.parent?.tokens ?? [])].filter(token => tokenInTemplate(token, doc)).map(token => token.uuid);
  });
}

function scaledTargetCount(activity) {
  const source = activity._source?.target;
  const count = source?.override ? source.affects?.count : activity.item._source?.system?.target?.affects?.count;
  return activity.item.type === "spell" && typeof count === "string" && /@(?:item\.level|scaling)\b/.test(count);
}

function targetPrompt(activity, usage, dialog, message) {
  const key = activity.item.system.identifier;
  const affects = activity.target.affects;
  if (!(askTarget.has(key) || ["save", "heal", "attack"].includes(activity.type))
    || !targetTypes.has(affects?.type) || activity.target.template?.type) return;
  const source = activeToken(activity.actor);
  const range = spellRange(activity.item, activity.range);
  const visible = target => (key !== "warding-bond" || target.actor.uuid !== activity.actor.uuid)
    && (key !== "lesser-restoration" || validSpellTarget(key, target.actor)) && (!target.hidden || game.user.isGM);
  const inRange = target => targetInRange(source, target, range, false) && validSpellTarget(key, target.actor);
  const mode = requirementMode(activity.item);
  const cap = usage.dlaMetamagic?.key === "twinned" ? 2 : scaledTargetCount(activity) ? Infinity : key === "ceremony" && usage.dlaSpellChoice === "wedding" ? 2
    : Number(affects.count) || (["beacon-of-hope", "word-of-radiance"].includes(key) || String(affects.count).includes("@") ? Infinity : 1);
  const records = message.data?.system?.targets ?? [];
  const issue = key === "warding-bond" ? "WardingBondTarget"
    : key === "lesser-restoration" ? "RestorationNoTarget" : "InvalidTarget";
  const validate = targets => targets.length <= cap && targets.every(inRange);
  const tryUse = async (targets, approved=false) => {
    const next = { ...usage, dlaSelectedSpellTargets: true };
    if (approved) foundry.utils.setProperty(message.data, `flags.${MODULE}.ruleTargets`, true);
    foundry.utils.setProperty(message.data, "system.targets", targets.map(targetDescriptor));
    await activity.use(next, dialog, message);
  };
  if (records.length) {
    const targets = records.map(getToken).filter(Boolean);
    if (!targets.length || targets.some(target => !visible(target))) return warn(issue);
    if (mode === "effects" || validate(targets)
      || (mode === "warn" && usage.dlaSelectedSpellTargets && message.data.flags?.[MODULE]?.ruleTargets)) return;
    if (mode === "strict") return warn(issue);
    void runOnce(`${activity.uuid}.spell-targets`, async () => {
      if (await confirmRule(false, issue, undefined, activity.item)) await tryUse(targets, true);
    });
    return false;
  }
  if (activity.type === "attack" || !source || usage.dlaSelectedSpellTargets) return;
  const targets = [...source.parent.tokens].filter(target => target.actor && visible(target)
    && (mode !== "strict" || inRange(target)));
  if (!targets.length) return warn(issue);
  void runOnce(`${activity.uuid}.spell-targets`, async () => {
    const opts = targets.map(token => [token.uuid, token.name]);
    const fields = cap === 1 ? select("target", local("Target"), opts)
      : targets.map(token => `<label class="form-group"><span>${escape(token.name)}</span><input type="checkbox"
        name="target" value="${escape(token.uuid)}"></label>`).join("");
    const response = await form(activity.item.name, fields, { modal: true });
    const picked = new Set(response?.getAll("target") ?? []);
    const chosen = targets.filter(t => picked.has(t.uuid));
    if (!chosen.length) return;
    const valid = validate(chosen);
    if (!await confirmRule(valid, chosen.length > cap ? "SpellTooManyTargets" : issue, undefined, activity.item)) return;
    await tryUse(chosen, !valid && mode === "warn");
  });
  return false;
}

async function markReady(activity, results) {
  const message = results.message;
  if (!message?.id || !message.isOwner) return;
  const key = activity.item.system.identifier;
  // Save damage and healing use the system's own dialog so its situational fields and damage-type choice stay available.
  const affects = activity.target?.affects?.type;
  const handlesDamage = ["damage", "heal"].includes(activity.type)
    || activity.type === "save" && activity.damage.parts.length;
  const placedTemplate = Boolean(results.templates?.length);
  const area = areaTargets(results.templates ?? []);
  const chosen = key === "spirit-shroud" ? [...message.system.targets].map(target => target.token) : undefined;
  const candidates = layoutTargets(message, { area, placedTemplate });
  if (key !== "detect-evil-and-good" && activity.target.template?.type && !placedTemplate && !candidates.length) {
    await message.setFlag(MODULE, "spellNeedsTemplate", true);
    return;
  }
  const concentration = message.system.concentration
    ?? results.effects?.find(effect => effect.statuses.has(CONFIG.specialStatusEffects.CONCENTRATING))?.id;
  const ready = { area, placedTemplate, chosen, concentration };
  if (handlesDamage && (candidates.length || affects === "self") && !["heroism", "aid", "spare-the-dying"].includes(key)) {
    await message.setFlag(MODULE, "spellDamagePending", ready);
    const targets = candidates.map(targetDescriptor);
    const rolls = await activity.rollDamage({}, { configure: true }, {
      rollMode: mode(message), data: { system: { origin: message.id, targets } }
    });
    const roll = rolls?.[0]?.parent;
    if (roll?.id) await recordSpellRoll(roll);
    return;
  }
  await markCast(message, ready);
}

async function markCast(message, ready) {
  if (message.getFlag(MODULE, "spellReady") || message.getFlag(MODULE, "spellResolved")) return;
  await message.setFlag(MODULE, "spellReady", ready);
  // Apply on the casting client if it is the active GM. Other clients still use the chat update.
  if (responsible(message)) void runOnce(`${message.id}.spell-resolve`, () => resolveUsage(message));
}

async function recordSpellRoll(roll) {
  if (!["damage", "healing"].includes(roll?.type) || roll.author?.id !== game.user.id) return;
  const cast = roll.getOriginatingMessage();
  const ready = cast?.getFlag(MODULE, "spellDamagePending");
  const source = cast?.getAssociatedActivity();
  if (!ready || cast?.type !== "usage" || !moduleSpell(source?.item) || !cast.isOwner
    || cast.author?.id !== roll.author.id || roll.getAssociatedActivity()?.uuid !== source.uuid) return;
  await runOnce(`${cast.id}.spell-record-roll`, () => markCast(cast, { ...ready, roll: roll.id }));
}

async function pickOption(activity, usage, dialog, message) {
  const key = activity.item.system.identifier;
  let options;
  if (key === "spirit-shroud") options = ["cold", "necrotic", "radiant"].map(id => [id, CONFIG.DND5E.damageTypes[id].label]);
  else if (key === "lesser-restoration") {
    const records = message.data?.system?.targets ?? [];
    const target = records.length === 1 && getToken(records[0]);
    if (!target || !validSpellTarget(key, target.actor)) return warn("RestorationNoTarget");
    options = restorationOptions(target.actor);
  } else {
    options = (await nativeEffects(activity, { system: {} })).map(({ effect }) => [effect.id, effect.name]);
  }
  if (!options?.length) return warn("SpellNoEffect");
  const response = await form(activity.item.name, select("option", local("SpellOption"), options), { modal: true });
  const value = response?.get("option");
  if (!options.some(([id]) => id === value)) return;
  await activity.use({ ...usage, dlaSpellChoice: value }, dialog, message);
}

function isEnemy(actor, token) {
  const source = activeToken(actor);
  if (!source || source === token) return false;
  return source.disposition !== token.disposition;
}

async function endSanctuary(actor) {
  const ids = spellEffects(actor, "sanctuary").map(effect => effect.id);
  if (ids.length && actor.isOwner) await actor.deleteEmbeddedDocuments("ActiveEffect", ids);
}

async function sanctuaryTargets(source, targets, message, activity) {
  if (message?.system?.target?.template?.type) return targets;
  const allowed = [];
  for (const target of targets) {
    const ward = spellEffects(target.actor, "sanctuary")[0];
    if (!ward || source.uuid === target.actor.uuid) {
      allowed.push(target);
      continue;
    }
    const spell = ward.getFlag(MODULE, "spellEffect");
    const attacker = message?.getAssociatedToken?.() ?? activeToken(source);
    if (requirementMode(activity?.item) === "effects") {
      allowed.push(target);
      continue;
    }
    const wardItem = readDocument(spell.item) ?? readDocument(spell.activity)?.item;
    const { ability, dc } = resolveWorkflowSave("sanctuary", wardItem, { ability: "wis", dc: spell.dc });
    const roll = await rollSpellSave(attacker, { ability, dc, origin: message, activity,
      phase: `sanctuary.${target.uuid}` });
    if (roll?.total >= dc) allowed.push(target);
    else if (await confirmRule(false, "SanctuaryBlocked", { target: target.name }, activity?.item)) allowed.push(target);
    else await sendNotice(source, `<p>${escape(local("SanctuaryBlocked", { target: target.name }))}</p>`, message?.whisper);
  }
  return allowed;
}

function installSanctuary(supported) {
  const Attack = CONFIG.DND5E.activityTypes.attack.documentClass;
  const original = Attack.prototype.rollAttack;
  Attack.prototype.rollAttack = async function (config={}, dialog={}, message={}) {
    if (supported() && requirementMode(this.item) === "warn" && stoppingCommand(this.actor, "blockActions")
      && !await confirmRule(false, "CommandNoAction", undefined, this.item)) return [];
    if (!supported() || !this.actor) return original.call(this, config, dialog, message);
    const records = message.data?.system?.targets;
    const targets = records ? records.map(getToken).filter(Boolean)
      : [...game.user.targets].map(token => token.document ?? token);
    if (targets.some(token => spellEffects(token.actor, "sanctuary").length)) {
      const allowed = await sanctuaryTargets(this.actor, targets, game.messages.get(message.data?.system?.origin), this);
      if (!allowed.length) return [];
      foundry.utils.setProperty(message, "data.system.targets", allowed.map(targetDescriptor));
    }
    return original.call(this, config, dialog, message);
  };
}

async function sleepTargets(activity, message, rows) {
  const level = message.system.level ?? 1;
  const roll = await new Roll(`${5 + Math.max(0, level - 1) * 2}d8`).evaluate();
  await roll.toMessage({ flavor: activity.item.name }, { rollMode: mode(message) });
  let hp = roll.total;
  return rows.filter(({ actor }) => !actor.statuses.has("unconscious") && !hasFeyAncestry(actor)
    && !actor.system.traits?.ci?.value?.has("charmed") && actor.system.attributes.hp.value > 0)
    .sort((a, b) => a.actor.system.attributes.hp.value - b.actor.system.attributes.hp.value)
    .filter(({ actor }) => {
      const health = actor.system.attributes.hp.value;
      if (health > hp) return false;
      hp -= health;
      return true;
    });
}

async function removeEffects(activity, message, actors) {
  const key = activity.item.system.identifier;
  for (const actor of actors) {
    const effects = actor.effects.filter(effect => active(effect) && (
      key === "protection-from-poison" ? effect.statuses.has("poisoned")
          : key === "remove-curse" ? ["bestow-curse", "geas"].includes(effect.getFlag(MODULE, "spellEffect")?.key)
            : effect.flags.dnd5e?.spellLevel > 0 || effect.getFlag(MODULE, "spellEffect")?.level > 0
    ));
    const ids = [];
    for (const effect of effects) {
      if (key === "protection-from-poison" && ids.length) break;
      const level = effect.flags.dnd5e?.spellLevel ?? effect.getFlag(MODULE, "spellEffect")?.level;
      if (key === "dispel-magic" && level > message.system.level) {
        const ability = activity.item.system.ability || "cha";
        const [check] = await activity.actor.rollAbilityCheck({ ability, target: level + 10 }, { configure: false }) ?? [];
        if (!check || check.total < level + 10) continue;
      }
      ids.push(effect.id);
    }
    if (ids.length) await actor.deleteEmbeddedDocuments("ActiveEffect", ids);
  }
}

async function heroism(target, caster) {
  const bonus = Math.max(0, caster.system.abilities[ caster.classes?.paladin?.system.spellcasting?.ability || "cha" ].mod);
  if (bonus > target.system.attributes.hp.temp) await target.update({ "system.attributes.hp.temp": bonus });
}

async function atTurnEnd(token, phase) {
  if (!token?.actor || !token.actor.isOwner) return;
  for (const effect of token.actor.effects) {
    const data = effect.getFlag(MODULE, "spellEffect");
    if (data?.key === "command" && data.turn === phase) {
      await effect.delete();
      continue;
    }
    if (!active(effect) || !repeatSaves.has(data?.key)) continue;
    const activity = readDocument(data.activity);
    if (activity && await saveAgainst(token, activity, game.messages.get(data.cast), repeatSaves.get(data.key), phase)) {
      await effect.delete();
    }
  }
}

async function atTurnStart(token, combatant, combat, round) {
  if (!token?.actor || !token.actor.isOwner) return;
  const actor = token.actor;
  const cast = spellEffects(actor, "heroism")[0];
  const caster = readDocument(cast?.getFlag(MODULE, "spellEffect")?.source);
  if (caster && !actor.statuses.has("dead")) await heroism(actor, caster);
  const current = `${combat.id}.${round}.${combatant.id}`;
  if (actor.getFlag(MODULE, "spellTurn") === current) return;
  const command = spellEffects(actor, "command")[0];
  if (command) {
    const data = command.getFlag(MODULE, "spellEffect");
    await command.setFlag(MODULE, "spellEffect", { ...data, turn: current });
    const orderKey = `Order.${data.command}`;
    const order = ["approach", "drop", "flee", "grovel", "halt"].includes(data.command) ? local(orderKey) : data.command;
    await sendNotice(actor, `<p>${escape(local("CommandTurn", { target: token.name, order }))}</p>`);
    if (data.command === "grovel") await actor.toggleStatusEffect("prone", { active: true });
  }
  const shroud = [...token.parent.tokens].filter(other => other !== token && other.actor && noTotalCover(other, token))
    .flatMap(other => spellEffects(other.actor, "spirit-shroud").filter(effect =>
      measureWithin(token, other, effectRule(effect, "spirit-shroud", "radius"))))
    .filter(effect => effect.getFlag(MODULE, "spellEffect").chosen.includes(token.uuid));
  const slow = Math.max(0, ...shroud.map(effect => effectRule(effect, "spirit-shroud", "slow")));
  if (slow > 0) {
    await actor.createEmbeddedDocuments("ActiveEffect", [{
      name: local("ShroudSlow"), img: "icons/svg/aura.svg", type: "base", duration: { value: 6, units: "seconds" },
      system: { changes: [{ key: "system.attributes.movement.speeds.walk", type: "add", value: -slow }] }
    }]);
  }
  for (const other of token.parent.tokens) {
    const mark = other.actor?.getFlag(MODULE, "spiritShroudWounds")?.[actor.id];
    if (mark && other.actor.isOwner) await other.actor.unsetFlag(MODULE, `spiritShroudWounds.${actor.id}`);
  }
  await actor.setFlag(MODULE, "spellTurn", current);
}

function attackRiders(config, _dialog, message) {
  const activity = config.subject;
  if (activity?.item?.system?.identifier === "toll-the-dead") {
    const target = getToken(message?.data?.system?.targets?.[0]);
    const hp = target?.actor.system.attributes.hp;
    if (hp && hp.value < (hp.effectiveMax ?? hp.max)) {
      for (const roll of config.rolls ?? []) roll.parts = roll.parts.map(part => part.replace(/d8\b/g, "d12"));
    }
  }
  if (activity?.type !== "attack" || !config.rolls?.length) return;
  const actor = activity.actor;
  const addRoll = (formula, type) => config.rolls.push({
    parts: [formula], data: actor.getRollData?.() ?? {}, options: { type, types: [type], properties: ["mgc"] }
  });
  const favor = spellEffects(actor, "divine-favor")[0];
  if (activity.item.type === "weapon" && favor) {
    addRoll(effectRule(favor, "divine-favor", "damage"), effectRule(favor, "divine-favor", "damageType"));
  }
  const shroudEffect = spellEffects(actor, "spirit-shroud")[0];
  const shroud = shroudEffect?.getFlag(MODULE, "spellEffect");
  const source = activeToken(actor);
  const targets = message?.data?.system?.targets?.map(getToken).filter(Boolean)
    ?? [...game.user.targets].map(target => target.document ?? target);
  const mark = targets.length === 1 && spellEffects(targets[0].actor, "hunters-mark")
    .find(effect => effect.getFlag(MODULE, "spellEffect").source === actor.uuid);
  if (activity.item.type === "weapon" && mark) {
    const type = config.rolls[0].options?.type ?? config.rolls[0].options?.types?.[0] ?? "untyped";
    addRoll(effectRule(mark, "hunters-mark", "damage"), type);
  }
  if (shroud && source && targets.length === 1 && measureWithin(source, targets[0], effectRule(shroudEffect, "spirit-shroud", "radius"))
    && noTotalCover(source, targets[0])) {
    addRoll(`${1 + Math.max(0, Math.floor((shroud.level - 3) / 2))}d8`, shroud.damage);
  }
}

function spellDamage(actor, amount, changes, options) {
  const origin = options.originatingMessage ?? options.origin;
  const receipt = options[damageReceipts];
  if (receipt) changes[`flags.${MODULE}.spellDamage.${receipt}`] = true;
  const key = "system.attributes.hp.value";
  const hp = actor.system.attributes?.hp;
  if (!hp) return;
  if (amount < 0 && Object.values(actor.getFlag(MODULE, "spiritShroudWounds") ?? {})
    .some(mark => mark && mark > game.time.worldTime)) return false;
  if (amount > 0 && hp.value > 0 && changes[key] === 0) {
    const ward = spellEffects(actor, "death-ward")[0];
    if (ward) {
      changes[key] = 1;
      options.dlaDeathWard = ward.id;
    }
  }
  const hit = origin?.getOriginatingMessage?.();
  const source = hit?.type === "attack" ? hit.getAssociatedActor() : null;
  const ward = spellEffects(actor, "armor-of-agathys")[0];
  if (ward && hp.temp && amount > 0 && source?.uuid !== actor.uuid && source
    && hit.getAssociatedActivity()?.getActionType?.(hit.system.mode)?.startsWith("m")) {
    options[laterAttack] = { source, effect: ward.id, damage: ward.getFlag(MODULE, "spellEffect").retaliation };
  }
  const shroud = source && spellEffects(source, "spirit-shroud")[0];
  const sourceToken = source && hit.getAssociatedToken?.();
  const target = source && [...(hit.system.evaluatedTargets ?? [])].find(record => record.actor === actor.uuid);
  const token = target && getToken(target);
  if (shroud && token && sourceToken && measureWithin(sourceToken, token, effectRule(shroud, "spirit-shroud", "radius")) && noTotalCover(sourceToken, token)) {
    changes[`flags.${MODULE}.spiritShroudWounds.${source.id}`] = game.time.worldTime + 6;
  }
}

async function afterDamage(actor, amount, options) {
  if (options.dlaDeathWard && actor.effects.has(options.dlaDeathWard)) {
    await actor.deleteEmbeddedDocuments("ActiveEffect", [options.dlaDeathWard]);
  }
  if (amount <= 0) return;
  const origin = options.originatingMessage ?? options.origin;
  const attacker = origin?.getAssociatedActor?.();
  const armor = options[laterAttack];
  if (armor?.source.isOwner && armor.damage) {
    await armor.source.applyDamage([{ type: "cold", value: armor.damage }], { isDelta: true });
  }
  if (actor.system.attributes.hp.temp === 0) await deleteMarks(actor, "armor-of-agathys");
  if (attacker?.uuid !== actor.uuid && attacker?.isOwner) await endSanctuary(attacker);
  const sleepers = spellEffects(actor, "sleep").map(effect => effect.id);
  if (sleepers.length) await actor.deleteEmbeddedDocuments("ActiveEffect", sleepers);
}

async function deleteMarks(actor, key) {
  const ids = spellEffects(actor, key).map(effect => effect.id);
  if (ids.length && actor.isOwner) await actor.deleteEmbeddedDocuments("ActiveEffect", ids);
}

function configureSpellAttack(config, _dialog, message) {
  const source = config.subject?.actor;
  const targets = (message.data?.system?.targets ?? []).map(getToken).filter(Boolean);
  if (!source || targets.length !== 1) return;
  const target = targets[0];
  const effects = spellEffects(target.actor, "guiding-bolt");
  if (effects.length) {
    for (const roll of config.rolls ?? []) (roll.options ??= {}).advantage = true;
    foundry.utils.setProperty(message.data, `flags.${MODULE}.guidingBoltUsed`, target.uuid);
  }
  if (spellEffects(target.actor, "protection-from-evil-and-good").length
    && ["aberration", "celestial", "elemental", "fey", "fiend", "undead"].includes(creatureKind(source))) {
    for (const roll of config.rolls ?? []) (roll.options ??= {}).disadvantage = true;
  }
}

function addTemporaryBonusRolls(supported) {
  const D20 = CONFIG.Dice.D20Roll;
  const original = D20.buildEvaluate;
  D20.buildEvaluate = async function (rolls, config, message) {
    await original.call(this, rolls, config, message);
    if (!supported() || config.evaluate === false || !rolls[0]?.d20) return;
    const actor = config.subject?.actor ?? config.subject;
    if (!actor?.isOwner) return;
    const hooks = config.hookNames ?? [];
    const kind = hooks.includes("savingThrow") ? "resistance" :
      hooks.some(hook => ["abilityCheck", "skill", "toolCheck"].includes(hook)) ? "guidance" : null;
    const effect = kind && spellEffects(actor, kind)[0];
    if (!effect) return;
    const response = await form(effect.name, `<p>${escape(local("UseSpellD4"))}</p>`, { modal: true });
    if (!response || !actor.effects.has(effect.id)) return;
    const bonus = await new Roll("1d4").evaluate();
    const plus = new foundry.dice.terms.OperatorTerm({ operator: "+" });
    rolls[0].terms.push(plus, ...bonus.terms);
    rolls[0].resetFormula();
    rolls[0]._total = rolls[0]._evaluateTotal();
    const data = effect.getFlag(MODULE, "spellEffect");
    const owner = readDocument(data.source);
    const concentration = effect.getFlag("dnd5e", "dependentOn");
    if (owner?.isOwner && concentration) await owner.endConcentration(concentration.split(".").at(-1));
    else await effect.delete();
  };
}

function stoppingCommand(actor, field) {
  const combat = game.combats.active;
  const combatant = combat?.combatant;
  if (!actor || combatant?.actor?.uuid !== actor.uuid) return false;
  const turn = `${combat.id}.${combat.round}.${combatant.id}`;
  return spellEffects(actor, "command").find(effect => {
    const order = effect.getFlag(MODULE, "spellEffect");
    return order.turn === turn && ["halt", "grovel"].includes(order.command) && effectRule(effect, "command", field);
  });
}

function mistyStep(activity) {
  return moduleSpell(activity.item) && activity.type === "teleport" && activity.item.system.identifier === "misty-step";
}

function validMistyDestination(token, position) {
  const size = token.getSize(position);
  const collides = [...token.parent.tokens].some(other => {
    if (other === token || other.level !== position.level || other.elevation !== position.elevation) return false;
    const footprint = other.getSize();
    return other.x < position.x + size.width && other.x + footprint.width > position.x
      && other.y < position.y + size.height && other.y + footprint.height > position.y;
  });
  const point = {
    parent: token.parent,
    getCenterPoint: () => token.getCenterPoint(position),
    getOccupiedGridSpaceOffsets: () => token.getOccupiedGridSpaceOffsets(position)
  };
  return !collides && noTotalCover(token, point);
}

function mistyCaster(activity) {
  const actor = activity.actor;
  const source = activeToken(actor);
  const controlled = canvas.tokens?.controlled.filter(token => token.actor?.uuid === actor.uuid) ?? [];
  return controlled.find(token => token.document.uuid === source?.uuid) ?? (controlled.length === 1 ? controlled[0] : null);
}

async function planMistyStep(activity) {
  if ((canvas.grid?.units in CONFIG.DND5E.movementUnits)) return activity.planTeleport();
  const token = mistyCaster(activity);
  if (!token?.document.isOwner) return warn("MistyStepNoToken");
  const distance = activity.teleport.value;
  const mode = requirementMode(activity.item);
  const feet = Number.isFinite(distance)
    ? dnd5e.utils.convertLength(distance, activity.teleport.units, { to: "ft", legacy: false }).value : Infinity;
  const maxDistance = mode === "effects" ? Infinity : toSceneDistance(token.document.parent.grid, feet);
  const plan = await token.planMovement({ allowedActions: ["blink"], direct: true, maxDistance, preventDrop: true });
  if (!plan) return;
  if (!await confirmRule(validMistyDestination(token.document, plan.destination),
    "MistyStepOccupied", undefined, activity.item)) return;
  await token.document.startMovement(plan.id);
}

export function registerSpellAutomation(supported) {
  const resume = message => {
    if (message?.id) void runOnce(`${message.id}.spell-resolve`, () => resolveUsage(message));
  };
  registerSpellSaves(supported, resume);
  registerWardingBond(supported);
  registerBeaconOfHope(supported, actor => spellEffects(actor, "beacon-of-hope").length > 0);
  registerAreaSpells(supported);
  registerRites(supported);
  registerDetection(supported);
  registerUtilityCantrips(supported);
  Hooks.once("setup", () => {
    installSanctuary(supported);
    addTemporaryBonusRolls(supported);
  });
  Hooks.on("dnd5e.preUseActivity", (activity, usage, dialog, message) => {
    if (supported() && stoppingCommand(activity.actor, "blockActions") && !passesRule(false, activity.item)) {
      if (requirementMode(activity.item) === "strict") return warn("CommandNoAction");
      if (!usage.dlaCommandOverride) {
        void runOnce(`${activity.uuid}.command-override`, async () => {
          if (await confirmRule(false, "CommandNoAction", undefined, activity.item)) {
            await activity.use({ ...usage, dlaCommandOverride: true }, dialog, message);
          }
        });
        return false;
      }
    }
    if (!supported() || !moduleSpell(activity.item) || !activity.actor) return;
    const key = activity.item.system.identifier;
    if (key === "detect-evil-and-good") (usage.create ??= {}).measuredTemplate = false;
    if (mistyStep(activity) && !mistyCaster(activity)) {
      return warn("MistyStepNoToken");
    }
    if (key === "ceremony" && assignSpellChoice(activity, usage, dialog, message) === false) return false;
    if ((key !== "ceremony" || usage.dlaSpellChoice !== "bless-water")
      && targetPrompt(activity, usage, dialog, message) === false) return false;
    if (key !== "ceremony" && assignSpellChoice(activity, usage, dialog, message) === false) return false;
    if (key === "spirit-guardians" && activity.type === "utility" && !usage.dlaAreaChoice) {
      void runOnce(`${activity.uuid}.area-choice`, () => chooseAreaOptions(activity, usage, dialog, message));
      return false;
    }
    const options = activity.item.system.activities;
    if (key === "hunters-mark" && activity.type === "damage" && options.some(entry => entry.type === "utility")) {
      return warn("HuntersMarkOnHit");
    }
    if (effectChoices.has(key) || ["spirit-shroud", "lesser-restoration"].includes(key)) {
      if (!usage.dlaSpellChoice) {
        void runOnce(`${activity.uuid}.spell-choice`, () => pickOption(activity, usage, dialog, message));
        return false;
      }
      foundry.utils.setProperty(message.data, choicePath, usage.dlaSpellChoice);
    }
  });
  Hooks.on("dnd5e.preActivityConsumption", (activity, usage, message) => {
    if (!supported() || !moduleSpell(activity.item) || !scaledTargetCount(activity)) return;
    const records = message.data?.system?.targets ?? [];
    const cap = Number(activity.target.affects?.count);
    if (!cap || new Set(records.map(target => target.token)).size <= cap || usage.dlaScaledLimitApproved) return;
    if (requirementMode(activity.item) === "effects") return;
    const rule = { count: cap, spell: activity.item.name };
    if (requirementMode(activity.item) === "strict") return warn("ScaledSpellTargetLimit", rule);
    void runOnce(`${activity.uuid}.scaled-target-limit`, async () => {
      if (!await confirmRule(false, "ScaledSpellTargetLimit", rule, activity.item)) return;
      const original = activity.actor.items.get(activity.item.id)?.system.activities.get(activity.id) ?? activity;
      await original.use({ ...usage, dlaScaledLimitApproved: true }, { configure: false }, message);
    });
    return false;
  });
  Hooks.on("dnd5e.postUseActivity", (activity, usage, results) => {
    if (!supported() || !moduleSpell(activity.item) || !activity.actor?.isOwner) return;
    if (mistyStep(activity)) {
      ui.notifications.info(local("MistyStepStart"));
      void runOnce(`${activity.uuid}.misty-step`, () => planMistyStep(activity));
      return;
    }
    if (areaSpell(activity.item) && activity.type === "utility" && results.message?.id) {
      void runOnce(`${results.message.id}.spell-area`, async () => {
        if (!results.templates?.length && activity.item.system.identifier !== "spirit-guardians") {
          await results.message.setFlag(MODULE, "spellNeedsTemplate", true);
        } else await markSpellArea(activity, results, usage.dlaAreaChoice);
      });
      return;
    }
    if (!timedRule(activity.item.system.identifier, activity)) return;
    if (["damage", "heal", "save"].includes(activity.type)) usage.subsequentActions = false;
    void runOnce(`${results.message?.id}.spell-ready`, () => markReady(activity, results));
  });
  Hooks.on("dnd5e.preTeleport", (activity, config) => {
    if (!supported() || !mistyStep(activity)) return;
    const caster = mistyCaster(activity);
    config.tokens = config.tokens.filter(token => token.document.uuid === caster?.document.uuid);
    if (!config.tokens.length) return warn("MistyStepNoToken");
    if (requirementMode(activity.item) === "effects") config.maxDistance = Infinity;
  });
  Hooks.on("dnd5e.teleport", (activity, plans) => {
    if (!supported() || !mistyStep(activity) || requirementMode(activity.item) === "effects") return;
    if (plans.some(({ token, plan }) => !validMistyDestination(token.document, plan.destination))) {
      return warn("MistyStepOccupied");
    }
  });
  Hooks.on("renderChatMessageHTML", (message, html) => {
    if (!supported() || message.type !== "usage" || (canvas.grid?.units in CONFIG.DND5E.movementUnits)) return;
    const activity = message.getAssociatedActivity({ scaled: true });
    if (!activity?.actor.isOwner || !mistyStep(activity)) return;
    const button = html.querySelector('[data-action="planTeleport"]');
    button?.addEventListener("click", event => {
      event.preventDefault();
      event.stopImmediatePropagation();
      void runOnce(`${activity.uuid}.misty-step`, () => planMistyStep(activity));
    }, { capture: true });
  });
  Hooks.on("createRegion", (region, _options, userId) => {
    if (!supported() || userId !== game.user.id) return;
    const activityId = region.getFlag("dnd5e", "activity");
    if (!activityId) return;
    const cast = [...game.messages].reverse().find(message => message.type === "usage" && message.author?.id === userId
      && message.getFlag(MODULE, "spellNeedsTemplate") && message.getAssociatedActivity()?.uuid === activityId);
    if (!cast) return;
    const activity = cast.getAssociatedActivity({ scaled: true });
    if (!moduleSpell(activity?.item)) return;
    void runOnce(`${cast.id}.spell-late-template`, async () => {
      await cast.setFlag(MODULE, "spellNeedsTemplate", false);
      const results = { message: cast, templates: [region] };
      if (areaSpell(activity.item) && activity.type === "utility") await markSpellArea(activity, results);
      else await markReady(activity, results);
    });
  });
  Hooks.on("updateChatMessage", (message, changes) => {
    if (supported() && (changes.flags?.[MODULE]?.spellReady || changes[`flags.${MODULE}.spellReady`])) resume(message);
  });
  Hooks.on("dnd5e.preRollDamageV2", (...args) => { if (supported()) attackRiders(...args); });
  Hooks.on("dnd5e.preRollAttackV2", (config, ...args) => {
    if (!supported()) return;
    if (stoppingCommand(config.subject?.actor, "blockActions") && requirementMode(config.subject?.item) === "strict") return warn("CommandNoAction");
    configureSpellAttack(config, ...args);
  });
  registerMovementRule(supported, (token, move) => {
    if (!move.pending.distance || move.method === "teleport") return;
    const effect = stoppingCommand(token.actor, "blockMove");
    if (effect) return { key: "CommandNoAction", document: readDocument(effect.origin) ?? token.actor };
  });
  Hooks.on("dnd5e.preApplyDamage", (...args) => { if (supported()) return spellDamage(...args); });
  Hooks.on("dnd5e.applyDamage", (actor, amount, options) => {
    if (supported()) void runOnce(`${actor.uuid}.spell-damage`, () => afterDamage(actor, amount, options));
  });
  Hooks.on("combatTurnChange", (combat, previous, current) => {
    if (!supported() || !game.user.isActiveGM || !current?.round
      || (previous?.combatantId === current.combatantId && previous.round === current.round)) return;
    const ended = previous?.round && combat.combatants.get(previous.combatantId);
    const starting = combat.combatants.get(current.combatantId);
    if (starting) void runOnce(`${combat.id}.${current.round}.${starting.id}.spell-start`,
      () => atTurnStart(starting.token, starting, combat, current.round));
    if (ended) {
      const phase = `${combat.id}.${previous.round}.${ended.id}`;
      void runOnce(`${phase}.spell-end`, () => atTurnEnd(ended.token, phase));
    }
  });
  Hooks.on("createChatMessage", message => {
    if (!supported()) return;
    if (["damage", "healing"].includes(message.type)) void recordSpellRoll(message);
    if (message.type !== "attack" || !responsible(message)) return;
    const actor = message.getAssociatedActor();
    if (actor?.isOwner) void runOnce(`${message.id}.sanctuary-end`, () => endSanctuary(actor));
    const guidedTarget = readDocument(message.getFlag(MODULE, "guidingBoltUsed"));
    if (guidedTarget?.actor.isOwner) {
      void runOnce(`${message.id}.guiding-bolt-use`, () => deleteMarks(guidedTarget.actor, "guiding-bolt"));
    }
    const key = message.getAssociatedItem()?.system.identifier;
    if (!["guiding-bolt", "ray-of-sickness"].includes(key)) return;
    const activity = message.getAssociatedActivity({ scaled: true });
    if (!moduleSpell(activity?.item)) return;
    void runOnce(`${message.id}.spell-hit-effect`, async () => {
      const target = getToken(attackHits(message)[0]);
      if (!target?.actor.isOwner) return;
      if (key === "ray-of-sickness") {
        const poison = activity.item.system.activities.get("DlaRaySicknessSv");
        const saved = await saveAgainst(target, poison, message, "con", "poison");
        if (saved !== false) return;
        await applyEffect(target.actor, activity.item.effects.contents[0], poison, message);
      } else {
        await applyEffect(target.actor, activity.item.effects.contents[0], activity, message);
      }
    });
  });
}
