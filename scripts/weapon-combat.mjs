import { attackWorkflows, hasAttackWorkflows } from "./workflows/runtime.mjs";
import { empowerBite, speciesRiders } from "./species/riders.mjs";
import { offerGreatWeapon } from "./feats/bonus-attacks.mjs";
import { sentinelHit } from "./feats/advanced-combat.mjs";
import { classStrikes } from "./classes/strikes.mjs";
import { featDamageRiders } from "./feats/hits.mjs";
import { automationEnabled, passesRule, requirementMode } from "./rule-config.mjs";
import { barbarianDamageRiders, handleBarbarianHit } from "./barbarian/path-combat.mjs";
import { handleMonkHit, monkRiders } from "./monk/strikes.mjs";
import { monkAfterAttack } from "./monk/reactions.mjs";
import { backgroundAttackRiders, finishBackgroundRiders } from "./background-combat.mjs";
import { isPaladinSpell } from "./paladin/progression.mjs";
import { prepareSpellRider } from "./paladin/spell-effects.mjs";
import { adjustAttack, applyDamageWithChoices } from "./paladin/reactions.mjs";
import { offerClaws } from "./vampire-spawn.mjs";
import { attackModeOf, offerDivineSmite } from "./paladin/smite.mjs";
import { inheritedRollMode } from "./chat-mode.mjs";
import { measureDistance, measureWithin, toSceneDistance } from "./geometry.mjs";
import { feat } from "./feats/data.mjs";
import { activeToken, confirmRule, enqueue, local, noTotalCover, readDocument, runOnce, warn } from "./paladin/foundry.mjs";
import { MODULE } from "./paladin/rules.mjs";

const DAMAGE_RECEIPT = Symbol("automaticDamageReceipt");
const damageQueues = new Map();
const attackQueues = new Map();
const pendingAttacks = new Map();

export function autoWeaponDamage() {
  return game.settings?.get(MODULE, "autoWeaponDamage") ?? false;
}

function sourceToken(speaker) {
  return game.scenes?.get(speaker?.scene)?.tokens.get(speaker?.token);
}

export function attackHits(message) {
  const source = sourceToken(message.speaker);
  const resolution = message.getFlag?.(MODULE, "paladinAttackResolution");
  const mode = requirementMode(message.getAssociatedItem?.());
  const ignoreCover = mode === "effects" || mode === "warn" && message.getFlag?.(MODULE, "weaponCoverOverride");
  return (message.system.evaluatedTargets ?? []).filter(target => {
    if (resolution?.misses.includes(target.token) || (target.isMiss && !resolution?.hits.includes(target.token))) return false;
    const token = source && readDocument(target.token);
    return ignoreCover || !token || noTotalCover(source, token);
  });
}

function netAttack(activity) {
  return activity?.item?.getFlag(MODULE, "legacyWeapon") === "net" && automationEnabled("weapons", activity.item);
}

function weaponAttack(activity) {
  return activity?.type === "attack" && automationEnabled("weapons", activity.item) && (activity.item?.type === "weapon"
    || activity.item?.getFlag?.(MODULE, "barbarianWeapon")
    || ["natural", "dhampir-bite"].includes(activity.item?.getFlag?.(MODULE, "speciesActivity"))
    || activity.item?.system?.identifier === "keenness-of-the-stone-giant" && activity.item.getFlag(MODULE, "featRules")
    || isPaladinSpell(activity.item)
    || activity.item?.getFlag?.(MODULE, "originSpell") || activity.item?.getFlag?.(MODULE, "backgroundSpell") || activity.item?.getFlag?.(MODULE, "featSpell")
    || activity.actor?.getFlag?.(MODULE, "spellSummon") === "spiritual-weapon"
    || activity.item?.getFlag?.(MODULE, "paladinLate")?.key === "dread-lord");
}

export function untargetedHit(attack) {
  const die = attack.rolls?.[0]?.d20;
  return !!die && Number.isFinite(die.total) && die.total !== 1
    && !(attack.system.targets?.length || attack.system.evaluatedTargets?.length);
}

function targetsForWeapon(attack, activity) {
  const hits = attackHits(attack);
  return activity.item.getFlag(MODULE, "legacyWeapon") ? hits.slice(0, 1) : hits;
}

function rangedMode(item, mode) {
  return mode === "ranged" || mode?.startsWith("thrown") || ["simpleR", "martialR"].includes(item.system.type?.value);
}

export function weaponDistance(item, mode, source, target) {
  if (!source || !target || source.parent !== target.parent) return {};
  const range = item.system.range;
  if (!range || (range.units && !["ft", "m"].includes(range.units))) return {};
  const grid = source.parent.grid;
  const distance = measureDistance(source, target);
  if (!Number.isFinite(distance)) return {};
  const feet = value => range.units === "m" ? value / 0.3 : Number(value);
  const beyond = limit => distance > toSceneDistance(grid, limit) + 1e-6;
  if (!rangedMode(item, mode)) {
    const reach = range.reach > 0 ? feet(range.reach) : item.system.properties?.has("rch") ? 10 : 5;
    return { outside: beyond(reach), long: false };
  }
  if (!(range.value > 0)) return {};
  const normal = feet(range.value);
  const maximum = Math.max(normal, feet(range.long) || 0);
  return { outside: beyond(maximum), long: beyond(normal) && !beyond(maximum) };
}

function attackMode(item, activity, config) {
  const preferred = config.rolls?.[0]?.options?.attackMode ?? config.attackMode
    ?? item.getFlag("dnd5e", "last." + activity.id + ".attackMode");
  const modes = item.system.attackModes;
  return !modes?.length || modes.some(row => row.value === preferred) ? preferred : modes[0].value;
}

export function configureLegacyWeapon(process, dialog, message) {
  const item = process.subject?.item;
  const weapon = item?.getFlag(MODULE, "legacyWeapon");
  if (!weapon || !automationEnabled("weapons", item)) return;
  if (!passesRule(item.system.quantity >= 1, item) && requirementMode(item) === "strict") return warn("NoWeaponQuantity");
  const targets = message.data?.system?.targets ?? [];
  if (!passesRule(targets.length <= 1, item) && requirementMode(item) === "strict") return warn("OneWeaponTarget");
  if (item.system.ammunition?.type && !item.system.ammunitionOptions?.some(ammo => !ammo.disabled)
    && requirementMode(item) === "strict") return warn("NeedAmmunition");

  const source = sourceToken(message.data?.speaker);
  const target = targets.length && readDocument(targets[0].token);
  if (!source || !target || source.parent !== target.parent) return;
  if (!noTotalCover(source, target) && requirementMode(item) === "strict") return warn("TargetHasCover");
  const mode = attackMode(item, process.subject, process);
  const distance = weaponDistance(item, mode, source, target);
  if (requirementMode(item) === "strict") {
    if (distance.outside) return warn("OutOfWeaponRange");
    // Prevent switching back to a melee mode in the native dialog when only a throw is legal.
    if (dialog?.options?.attackModeOptions?.length > 1) {
      dialog.options.attackModeOptions = dialog.options.attackModeOptions.filter(row =>
        !weaponDistance(item, row.value, source, target).outside);
    }
  }
  if ((weapon === "lance" && measureWithin(source, target, 5))
    || (distance.long && !feat(item.actor, "sharpshooter"))) {
    for (const roll of process.rolls) roll.options.disadvantage = true;
  }
}

function installWeaponChecks(supported) {
  const Attack = CONFIG.DND5E.activityTypes.attack.documentClass;
  const original = Attack.prototype.rollAttack;
  Attack.prototype.rollAttack = async function (config={}, dialog={}, message={}) {
    const item = this.item;
    if (supported() && item?.getFlag(MODULE, "legacyWeapon") && automationEnabled("weapons", item)
      && requirementMode(item) !== "effects") {
      const targets = message.data?.system?.targets?.map(target => readDocument(target.token))
        ?? [...game.user.targets].map(target => target.document ?? target);
      const source = sourceToken(message.data?.speaker) ?? activeToken(this.actor);
      const mode = attackMode(item, this, config);
      const outside = targets.length === 1 && weaponDistance(item, mode, source, targets[0]).outside;
      if (requirementMode(item) === "strict") {
        // A thrown attack may consume the item. Never switch modes silently.
        const alternative = outside && !rangedMode(item, mode) && item.system.attackModes?.find(row =>
          row.value?.startsWith("thrown") && weaponDistance(item, row.value, source, targets[0]).outside === false);
        if (alternative) {
          if (!await foundry.applications.api.DialogV2.confirm({ window: { title: item.name },
            content: local("OfferThrow"), modal: true, rejectClose: false })) return [];
          config = { ...config, attackMode: alternative.value };
          if (config.rolls?.[0]?.options) config.rolls[0].options.attackMode = alternative.value;
        }
        return original.call(this, config, dialog, message);
      }
      const covered = source && targets[0]?.parent === source.parent && !noTotalCover(source, targets[0]);
      const noAmmo = item.system.ammunition?.type && !item.system.ammunitionOptions?.some(ammo => !ammo.disabled);
      const issue = item.system.quantity < 1 ? "NoWeaponQuantity" : targets.length > 1 ? "OneWeaponTarget"
        : noAmmo ? "NeedAmmunition" : covered ? "TargetHasCover" : outside ? "OutOfWeaponRange" : null;
      if (issue && !await confirmRule(false, issue, undefined, item)) return [];
      if (covered) {
        message = foundry.utils.mergeObject(message, { data: { flags: { [MODULE]: { weaponCoverOverride: true } } } });
      }
    }
    return original.call(this, config, dialog, message);
  };
}

function rolledDamage(attack) {
  return game.messages.some(message => {
    const receipt = message.getFlag(MODULE, "automaticDamage");
    return receipt?.attack === attack.id && receipt.kind === "weapon";
  });
}

function damageFromWorkflow(studio) {
  return studio.damage.map(rider => ({
    parts: [rider.formula], data: rider.data, options: { type: rider.type, types: [rider.type], properties: rider.magical ? ["mgc"] : [] }
  }));
}

async function resolveWorkflowAttack(attack, activity, targets, untargeted) {
  const hits = new Set(attackHits(attack).map(row => row.token));
  const misses = (attack.system.evaluatedTargets ?? []).filter(row => !hits.has(row.token));
  if (misses.length) await attackWorkflows(attack, activity, misses, { miss: true });
  if (targets.length || untargeted) return attackWorkflows(attack, activity, targets, { untargeted });
  return { damage: [] };
}

async function studioAttackOutsideAutomation(attack, activity) {
  const targets = attackHits(attack);
  const studio = await resolveWorkflowAttack(attack, activity, targets, untargetedHit(attack));
  if (!studio.damage.length) return;
  await activity.rollDamage({ ability: attack.system.ability, ammunition: attack.system.ammunitionItem,
    attackMode: attackModeOf(attack), isCritical: Boolean(attack.rolls[0]?.isCritical), rolls: damageFromWorkflow(studio) },
  { configure: true }, { rollMode: inheritedRollMode(attack), data: { system: { origin: attack.id, targets } } });
}

export async function rollWeaponDamage(attack, activity) {
  const untargeted = untargetedHit(attack);
  const attackType = activity?.type === "attack" && automationEnabled("weapons", activity.item);
  if ((!weaponAttack(activity) && !(untargeted && attackType)) || netAttack(activity) || attack.author?.id !== game.user.id) return;
  if (rolledDamage(attack)) return;
  await adjustAttack(attack, activity);
  if (attack.getFlag(MODULE, "monkReplacedAttack")) return;
  let targets = targetsForWeapon(attack, activity);
  const studio = await resolveWorkflowAttack(attack, activity, targets, untargeted);
  if (!targets.length && !untargeted) return;

  if (targets.length && await offerClaws(attack, activity, targets[0])) return;
  await handleBarbarianHit(attack, activity, targets, untargeted);
  await handleMonkHit(attack, activity, targets);
  if (targets.length) await sentinelHit(attack, activity, targets);
  if (targets.length) void runOnce(`${attack.id}.monk-after-hit`, () => monkAfterAttack(attack, activity, targets));
  const barbarian = await barbarianDamageRiders(attack, activity, targets, untargeted);
  const monk = await monkRiders(attack, activity, targets, untargeted);
  const smite = await offerDivineSmite(attack, activity, targets, { untargeted });
  if (smite?.target) targets = [smite.target];
  const spell = prepareSpellRider(attack, targets, { untargeted });
  const originRiders = await backgroundAttackRiders(attack, activity, targets);
  const featRiders = [...await classStrikes(attack, activity, targets, untargeted),
    ...await featDamageRiders(attack, activity, targets, untargeted), ...await speciesRiders(activity, targets)];
  if (!studio.damage.length && !featRiders.length && !untargeted && !smite && !spell && !originRiders.length && !barbarian.rolls.length && !monk.rolls.length && !monk.replace && !autoWeaponDamage()) return;
  const { ability, ammunitionItem: ammunition } = attack.system;
  const attackMode = attackModeOf(attack);
  const flags = { automaticDamage: { attack: attack.id, kind: "weapon" } };
  const damage = { ability, ammunition, attackMode, isCritical: Boolean(attack.rolls[0]?.isCritical) };

  if (spell) {
    flags.spellSmiteReceipt = { actor: spell.actor.uuid, token: spell.target?.token ?? null, pending: spell.pending };
    if (spell.roll) damage.rolls = [spell.roll];
  }
  if (smite) {
    (damage.rolls ??= []).push(smite.roll);
    flags.smiteReceipt = smite.receipt;
    if (smite.slot) await smite.actor.update({ [`system.spells.${smite.slot.key}.value`]: smite.slot.value - 1 });
  }
  if (originRiders.length) (damage.rolls ??= []).push(...originRiders.map(rider => rider.roll));
  if (barbarian.rolls.length) (damage.rolls ??= []).push(...barbarian.rolls);
  if (monk.rolls.length) (damage.rolls ??= []).push(...monk.rolls);
  if (studio.damage.length) (damage.rolls ??= []).push(...damageFromWorkflow(studio));
  if (featRiders.length) (damage.rolls ??= []).push(...featRiders.map(entry => entry.roll));
  if (monk.replace) damage.dlaMonkDamageType = monk.replace;
  try {
    const rolls = await activity.rollDamage(damage, {
      configure: true, options: { defaultButton: damage.isCritical ? "critical" : "normal" }
    }, { rollMode: inheritedRollMode(attack), data: {
      ...(smite ? { flavor: `${activity.item.name} · ${local("DivineSmite")}` } : {}),
      system: { origin: attack.id, targets }, flags: { [MODULE]: flags }
    } });
    if (rolls?.length && originRiders.length) await finishBackgroundRiders(originRiders, rolls[0].parent);
    if (rolls?.length) for (const [index, rider] of featRiders.entries()) {
      await rider.commit?.(rolls[rolls.length - featRiders.length + index]);
    }
    if (rolls?.length) await barbarian.commit?.();
    if (rolls?.length) await monk.commit?.();
    if (rolls?.length) await empowerBite(attack, activity, targets, rolls);
    if (rolls?.length && attack.rolls[0]?.isCritical) void offerGreatWeapon(attack, activity, "critical");
  } finally {
    if (spell && rolledDamage(attack) && spell.actor.getFlag(MODULE, "pendingSmite")?.effect === spell.pending.effect) {
      await spell.actor.unsetFlag(MODULE, "pendingSmite");
    }
    if (smite) {
      if (rolledDamage(attack)) await attack.setFlag(MODULE, "smiteUsed", true);
      else if (smite.slot) {
        const { key } = smite.slot;
        const current = smite.actor.system.spells[key].value;
        await smite.actor.update({ [`system.spells.${key}.value`]: current + 1 });
      }
    }
  }
}

export function waitForAttack(attack) {
  return pendingAttacks.get(attack?.id);
}

function canApplyTo(actor, message) {
  const gm = game.users.activeGM;
  return actor?.isOwner && (gm ? gm.id === game.user.id : message.author?.id === game.user.id);
}

function targetActor(target) {
  const token = readDocument(target.token);
  return token?.actor?.uuid === target.actor ? token.actor : undefined;
}

function applyNet(attack) {
  const target = attackHits(attack)[0];
  const actor = target && targetActor(target);
  if (!canApplyTo(actor, attack) || !["tiny", "sm", "med", "lg"].includes(actor.system.traits?.size)) return;
  return enqueue(damageQueues, actor.uuid, async () => {
    if (actor.effects.some(effect => effect.getFlag(MODULE, "netAttack") === attack.id)) return;
    await actor.createEmbeddedDocuments("ActiveEffect", [{
      name: local("NetRestrained"),
      img: CONFIG.statusEffects?.find(effect => effect.id === "restrained")?.img ?? "icons/svg/aura.svg",
      statuses: ["restrained"],
      flags: { [MODULE]: { netAttack: attack.id } }
    }]);
  });
}

export async function applyAutomaticDamage(message) {
  if (message.type !== "damage") return;
  const receipt = message.getFlag(MODULE, "automaticDamage");
  if (!receipt || !["weapon", "smite"].includes(receipt.kind)) return;
  const attack = game.messages.get(receipt.attack);
  if (attack?.type !== "attack") return;
  const activity = attack.getAssociatedActivity();
  const author = message.author;
  const source = attack.getAssociatedActor();
  if (!weaponAttack(activity) || !author || (!author.isGM && (author.id !== attack.author?.id
    || !source?.testUserPermission(author, "OWNER")))) return;
  if (receipt.kind === "weapon" && (author.id !== attack.author?.id
    || activity.uuid !== message.getAssociatedActivity()?.uuid)) return;
  if (receipt.kind === "smite" && (!attack.getFlag(MODULE, "smiteUsed")
    || message.getFlag(MODULE, "smiteReceipt")?.actor !== source?.uuid
    || !message.rolls.every(roll => roll.options.type === "radiant"))) return;

  const hits = receipt.kind === "weapon" ? targetsForWeapon(attack, activity) : attackHits(attack);
  const tokens = new Set(message.system.targets.map(target => target.token));
  const targets = hits.filter(target => tokens.has(target.token));
  const damages = dnd5e.dice.aggregateDamageRolls(message.rolls, { respectProperties: true }).map(roll => ({
    value: Math.max(0, roll.total), type: roll.options.type, properties: new Set(roll.options.properties ?? [])
  }));
  if (!damages.length || damages.some(damage => damage.type in CONFIG.DND5E.healingTypes)) return;

  const key = `appliedDamage.${attack.id}.${receipt.kind}`;
  const actors = new Map();
  for (const target of targets) {
    const actor = targetActor(target);
    if (actor) actors.set(actor.uuid, actor);
  }
  await Promise.all([...actors.values()].filter(actor => canApplyTo(actor, message)).map(actor =>
    enqueue(damageQueues, actor.uuid, async () => {
      if (actor.getFlag(MODULE, key)) return;
      const options = message.system.getDamageApplicationOptions?.({ multiplier: 1 }) ?? { multiplier: 1 };
      await applyDamageWithChoices(actor, damages, { ...options, isDelta: true, originatingMessage: message,
        [DAMAGE_RECEIPT]: key });
    })));
  if (message.isOwner && actors.size && [...actors.values()].every(actor => actor.getFlag(MODULE, key))
    && !message.getFlag(MODULE, "damageApplied")) await message.setFlag(MODULE, "damageApplied", true);
}

function annotateDamage(message, html) {
  if (!message.isContentVisible || !message.getFlag(MODULE, "damageApplied")) return;
  const tray = html.querySelector("damage-application");
  if (!tray) return;
  const badge = document.createElement("p");
  badge.textContent = local("DamageApplied");
  tray.replaceWith(badge);
}

export function registerWeaponCombat(supported) {
  Hooks.once?.("setup", () => installWeaponChecks(supported));
  Hooks.on("dnd5e.preRollAttackV2", (...args) => {
    if (supported()) return configureLegacyWeapon(...args);
  });
  Hooks.on("dnd5e.postRollAttack", (rolls, { subject }) => {
    const attack = rolls[0]?.parent;
    if (attack?.type !== "attack" || !subject?.actor || attack.author?.id !== game.user.id || pendingAttacks.has(attack.id)) return;
    const legacy = supported();
    const studio = hasAttackWorkflows(subject.actor, subject);
    if (!legacy && !studio) return;
    const pending = enqueue(attackQueues, subject.actor.uuid, () => runOnce(`${attack.id}.weapon-damage`, async () => {
      if (legacy && !netAttack(subject) && (weaponAttack(subject) || untargetedHit(attack))) return rollWeaponDamage(attack, subject);
      if (legacy) await adjustAttack(attack, subject);
      if (studio) await studioAttackOutsideAutomation(attack, subject);
    }));
    pendingAttacks.set(attack.id, pending);
    void pending.finally(() => pendingAttacks.delete(attack.id));
  });
  Hooks.on("createChatMessage", message => {
    if (!supported() || !autoWeaponDamage()) return;
    if (message.type === "attack" && netAttack(message.getAssociatedActivity())) {
      void runOnce(`${message.id}.net`, () => applyNet(message));
    } else if (message.getFlag(MODULE, "automaticDamage")) {
      void runOnce(`${message.id}.apply-damage`, () => applyAutomaticDamage(message));
    }
  });
  Hooks.on("dnd5e.preApplyDamage", (_actor, _amount, changes, options) => {
    const receipt = options[DAMAGE_RECEIPT];
    if (receipt) changes[`flags.${MODULE}.${receipt}`] = true;
  });
  Hooks.on("renderChatMessageHTML", annotateDamage);
}
