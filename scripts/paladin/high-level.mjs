import { automationEnabled, requirementMode, ruleValue } from "../rule-config.mjs";
import { measureWithin } from "../geometry.mjs";
import { areAllies } from "../saving-throws.mjs";
import { activeToken, enqueue, noTotalCover, paladinSaveDC, readDocument, registerMovementRule, runOnce, sendNotice, local } from "./foundry.mjs";
import { activePower, canAct, conscious, isPaladinSpell, lateFeature, lateRule, maintainPowers, powerData } from "./progression.mjs";
import { creatureKind, isMeleeWeapon, MODULE, paladinLevel } from "./rules.mjs";

const FAVORED = new Set(["aberration", "celestial", "elemental", "fey", "fiend"]);
const HALLOWED = new Set([...FAVORED, "undead"]);
const WEAPON_DAMAGE = new Set(["bludgeoning", "piercing", "slashing"]);
const CIRCUMSTANCE = Symbol("paladinDamageSource");

export function sameSide(source, target) {
  return source === target || areAllies(source, target, CONST.TOKEN_DISPOSITIONS);
}

export function sourcesInRange(target, radius, qualifies) {
  if (!target?.parent) return [];
  return [...target.parent.tokens].filter(source => source.actor && qualifies(source)
    && (source === target || measureWithin(source, target, typeof radius === "function" ? radius(source.actor) : radius)));
}

export const auraRange = actor => paladinLevel(actor) >= 18 ? 30 : 10;
const charisma = actor => Math.max(1, actor.system.abilities.cha.mod);
const power = (actor, key) => Boolean(activePower(actor, key));

export function payloadSource(message) {
  const item = message?.getAssociatedItem?.();
  const activity = message?.getAssociatedActivity?.();
  const actor = message?.getAssociatedActor?.() ?? activity?.actor ?? item?.actor;
  const speaker = message?.speaker;
  const token = (speaker?.scene && game.scenes.get(speaker.scene)?.tokens.get(speaker.token))
    || (actor && activeToken(actor));
  return { actor, item, activity, token };
}

function rollOrigin(config, message) {
  const id = message?.data?.system?.origin ?? config.origin;
  const originating = typeof id === "string" ? game.messages.get(id) : id;
  return { ...payloadSource(originating), message: originating };
}

function immuneTo(actor, status, target=activeToken(actor)) {
  if (actor.system.traits?.ci?.value.has(status)) return true;
  if (status === "frightened" && (paladinLevel(actor) >= 10 && conscious(actor)
    || sourcesInRange(target, auraRange, source => paladinLevel(source.actor) >= 10
      && conscious(source.actor) && sameSide(source, target)).length)) return true;
  return status === "charmed" && (conscious(actor) && lateFeature(actor, "aura-of-devotion")
    || sourcesInRange(target, auraRange, source => lateFeature(source.actor, "aura-of-devotion")
      && conscious(source.actor) && sameSide(source, target)).length);
}

function checkConditions(effect) {
  const actor = effect.parent;
  if (actor?.documentName !== "Actor" || !effect.statuses.size) return;
  const source = readDocument(effect.origin);
  const from = source?.actor ?? source?.item?.actor;
  const purified = lateFeature(actor, "purity-of-spirit") && HALLOWED.has(creatureKind(from));
  const statuses = [...effect.statuses].filter(status => !immuneTo(actor, status)
    && !(purified && ["charmed", "frightened", "possessed"].includes(status)));
  if (statuses.length === effect.statuses.size) return;
  if (!statuses.length) return false;
  effect.updateSource({ statuses });
}

async function settleAuraConditions(scene, skip) {
  if (!scene || !game.user.isActiveGM) return;
  const tokens = [...scene.tokens].filter(token => token !== skip && token.actor?.isOwner);
  for (const token of tokens) {
    const actor = token.actor;
    if (tokens.some(other => other !== token && other.actor.uuid === actor.uuid)) continue;
    const updates = [];
    for (const effect of actor.effects) {
      const flags = effect.getFlag(MODULE, "auraSuppressed");
      if (effect.system?.expired || (!flags && effect.disabled) || effect.statuses.size !== 1) continue;
      const status = [...effect.statuses][0];
      if (!["charmed", "frightened"].includes(status)) continue;
      const immunity = immuneTo(actor, status, token);
      if (immunity && !flags) {
        updates.push({ _id: effect.id, disabled: true, [`flags.${MODULE}.auraSuppressed`]: true });
      } else if (!immunity && flags) {
        updates.push({ _id: effect.id, disabled: false, [`flags.${MODULE}.-=auraSuppressed`]: null });
      }
    }
    if (updates.length) await actor.updateEmbeddedDocuments("ActiveEffect", updates);
  }
}

export function applyLateSave(config, _dialog, message) {
  const actor = config.subject;
  if (!actor || !config.rolls?.length) return;
  const ability = config.ability ?? config.rolls[0].options?.ability;
  const target = activeToken(actor);
  const origin = rollOrigin(config, message);
  const item = origin.item;
  const statuses = [...(item?.effects ?? [])].flatMap(effect => [...effect.statuses]);
  const wouldDisable = statuses.some(status => status === "stunned" || status === "paralyzed")
    || /(?:stunn|paraly)/i.test(item?.system.identifier ?? "");
  const exalted = power(actor, "exalted-champion")
    || sourcesInRange(target, source => lateRule(source, "exalted-champion", "radius"),
      source => power(source.actor, "exalted-champion") && sameSide(source, target)).length;
  const spirit = lateFeature(actor, "purity-of-spirit") && HALLOWED.has(creatureKind(origin.actor))
    && statuses.some(status => ["charmed", "frightened", "possessed"].includes(status) && actor.statuses.has(status));
  const nimbus = power(actor, "holy-nimbus") && item?.type === "spell"
    && ["fiend", "undead"].includes(creatureKind(origin.actor));
  const elder = target && origin.token && target.parent === origin.token.parent && !sameSide(origin.token, target)
    && measureWithin(origin.token, target, lateRule(origin.actor, "elder-champion", "radius")) && power(origin.actor, "elder-champion")
    && (isPaladinSpell(item) || item?.getFlag?.(MODULE, "paladinChannel"));
  if ((lateFeature(actor, "unyielding-saint") && wouldDisable) || (ability === "wis" && exalted) || spirit || nimbus) {
    for (const roll of config.rolls) (roll.options ??= {}).advantage = true;
  }
  if (elder) for (const roll of config.rolls) (roll.options ??= {}).disadvantage = true;
}

function applyLateDeathSave(config) {
  const target = activeToken(config.subject);
  const ally = sourcesInRange(target, source => lateRule(source, "exalted-champion", "radius"), source => source !== target && sameSide(source, target)
    && power(source.actor, "exalted-champion")).length;
  if (ally) for (const roll of config.rolls) (roll.options ??= {}).advantage = true;
}

function initiative(actor, config) {
  const target = activeToken(actor);
  const sources = sourcesInRange(target, auraRange, source => lateFeature(source.actor, "aura-of-the-sentinel")
    && canAct(source.actor) && (source === target || source.actor.getFlag(MODULE, "sentinelRecipients")?.includes(target.uuid)));
  const bonus = Math.max(0, ...sources.map(source => source.actor.system.attributes.prof));
  if (bonus) {
    config.data.dlaSentinel = bonus;
    config.parts.push("@dlaSentinel");
  }
}

function charismaCheck(config) {
  if (config.ability !== "cha" || !power(config.subject, "living-legend")) return;
  for (const roll of config.rolls) (roll.options ??= {}).advantage = true;
}

export function fearOf(target, source) {
  if (!target.actor.statuses.has("frightened")) return false;
  return target.actor.effects.some(effect => {
    if (effect.disabled || effect.isSuppressed || effect.system?.expired || !effect.statuses.has("frightened")) return false;
    const origin = readDocument(effect.origin);
    return effect.getFlag(MODULE, "oath")?.actor === source.actor.uuid
      || effect.getFlag(MODULE, "spellMark")?.source === source.uuid
      || effect.getFlag(MODULE, "avengingFear")?.source === source.uuid
      || (origin?.actor ?? origin?.item?.actor)?.uuid === source.actor.uuid;
  });
}

function conquestSources(target) {
  return sourcesInRange(target, auraRange, source => canAct(source.actor) && lateFeature(source.actor, "aura-of-conquest")
    && noTotalCover(source, target) && fearOf(target, source));
}

function restrictConquest(token, move) {
  if (!token.actor || !move.pending.distance || move.method === "teleport") return;
  const source = conquestSources(token).find(source => requirementMode(lateFeature(source.actor, "aura-of-conquest")) !== "effects");
  if (source) return { key: "ConquestStopsMovement", document: lateFeature(source.actor, "aura-of-conquest") };
}

function applyLateAttack(config, _dialog, message) {
  const activity = config.subject;
  const actor = activity?.actor;
  if (!actor || !config.rolls?.length) return;
  const [record] = message?.data?.system?.targets ?? [];
  const target = readDocument(record?.token);
  const source = activeToken(actor);
  if (target?.actor) {
    if (HALLOWED.has(creatureKind(actor)) && lateFeature(target.actor, "purity-of-spirit")) {
      for (const roll of config.rolls) (roll.options ??= {}).disadvantage = true;
    }
    const shrouds = sourcesInRange(target, source => lateRule(source, "dread-lord", "radius"), emitter => {
      const flags = powerData(emitter.actor, "dread-lord");
      return flags && (emitter === target || flags.shadows.includes(target.uuid));
    });
    const blindRange = actor.system.attributes.senses?.ranges?.blindsight ?? actor.system.attributes.senses?.blindsight ?? 0;
    if (shrouds.length && !(source && blindRange && measureWithin(source, target, blindRange))) {
      for (const roll of config.rolls) (roll.options ??= {}).disadvantage = true;
    }
    const feared = target.actor.effects.some(effect => effect.getFlag(MODULE, "avengingFear") && !effect.disabled
      && !effect.system?.expired && target.actor.statuses.has("frightened"));
    if ((FAVORED.has(creatureKind(target.actor)) && power(actor, "mortal-bulwark")) || feared) {
      for (const roll of config.rolls) (roll.options ??= {}).advantage = true;
    }
  }
}

function attackBuild(config, roll) {
  const activity = config.subject;
  if (activity?.getActionType?.(config.attackMode) !== "mwak" || !power(activity.actor, "invincible-conqueror")) return;
  const threshold = roll.options.criticalSuccess ?? 20;
  roll.options.criticalSuccess = Math.min(Math.trunc(lateRule(activity.actor, "invincible-conqueror", "critical")), threshold);
}

function weaponBonus(config, roll) {
  const { actor } = config.subject ?? {};
  if (!actor || !roll.base || config.subject.getActionType(config.attackMode) !== "mwak"
    || !isMeleeWeapon(config.subject.item)) return;
  const token = activeToken(actor);
  const kind = creatureKind(actor);
  const boosts = sourcesInRange(token, auraRange, source => lateFeature(source.actor, "aura-of-hate")
    && (source === token || ["undead", "fiend"].includes(kind)));
  const bonus = Math.max(lateFeature(actor, "aura-of-hate") ? charisma(actor) : 0,
    ...boosts.map(source => charisma(source.actor)));
  if (bonus) {
    roll.data.dlaHatred = bonus;
    roll.parts.push("@dlaHatred");
  }

}

function radiantDie(config, _dialog, message) {
  const activity = config.subject;
  if (!activity?.actor || paladinLevel(activity.actor) < 11 || activity.type !== "attack"
    || !isMeleeWeapon(activity.item) || config.rolls.some(roll => roll.options?.dlaImprovedSmite)) return;
  const feature = activity.actor.itemTypes?.feat?.find(item => item.system.identifier === "improved-divine-smite");
  if (!automationEnabled("paladin", feature ?? activity.actor)) return;
  const type = ruleValue("improved-divine-smite", "damageType", feature ?? activity.actor);
  config.rolls.push({
    parts: [ruleValue("improved-divine-smite", "damage", feature ?? activity.actor)],
    data: activity.actor.getRollData?.() ?? {},
    options: { type, types: [type], properties: ["mgc"], dlaImprovedSmite: true }
  });
}

function previousWrong(actor, enemy) {
  return actor.getFlag(MODULE, "redemptionExcluded")?.[enemy.uuid.replaceAll(".", "_")];
}

function calculateResistance(actor, damages, options) {
  if (options.ignore === true || options.ignore?.resistance === true) return;
  const message = options.originatingMessage ?? options.origin;
  const source = payloadSource(message);
  const target = activeToken(actor);
  const warding = source.item?.type === "spell" && (lateFeature(actor, "aura-of-warding")
    || sourcesInRange(target, auraRange, emitter => lateFeature(emitter.actor, "aura-of-warding")
      && sameSide(emitter, target)).length);
  const conqueror = power(actor, "invincible-conqueror");
  const redemption = lateFeature(actor, "emissary-of-redemption") && source.actor && source.actor !== actor
    && !previousWrong(actor, source.actor);
  const nonmagical = (power(actor, "exalted-champion") || lateFeature(actor, "supernatural-resistance"))
    && source.item?.type === "weapon";
  if (!warding && !conqueror && !redemption && !nonmagical) return;
  const affected = damages.filter(part => part.value > 0 && CONFIG.DND5E.damageTypes[part.type]
    && !options.ignore?.resistance?.has?.(part.type) && !options.ignore?.resistance?.has?.("ALL")
    && (warding || conqueror || redemption || (nonmagical && WEAPON_DAMAGE.has(part.type)
      && !part.properties?.has("mgc"))));
  for (const part of affected) {
    const active = part.active;
    const modifiers = [active.type, ...Object.values(active.special ?? {})];
    if (modifiers.some(rule => rule?.resistance)) continue;
    const vulnerability = modifiers.some(rule => rule?.vulnerability) ? 2 : 1;
    const next = Math.trunc(part.value / vulnerability / 2) * vulnerability;
    damages.amount -= part.value - next;
    part.value = next;
    (active.type ??= {}).resistance = true;
    active.multiplier /= 2;
  }
}

async function excludeRedemption(actor, targets) {
  if (!lateFeature(actor, "emissary-of-redemption") || !actor.isOwner) return;
  const fresh = new Set(targets.map(token => token?.actor).filter(target => target && target !== actor && !previousWrong(actor, target)));
  if (fresh.size) await actor.update(Object.fromEntries([...fresh].map(target => [
    `flags.${MODULE}.redemptionExcluded.${target.uuid.replaceAll(".", "_")}`, true
  ])));
}

function rememberDamage(actor, amount, options) {
  const source = payloadSource(options.originatingMessage ?? options.origin);
  options[CIRCUMSTANCE] = source;
  if (lateFeature(source.actor, "emissary-of-redemption") && amount > 0
    && !options.dlaRedemptionReturn) {
    const target = activeToken(actor);
    if (target) void runOnce(`${source.actor.uuid}.${actor.uuid}.redemption`, () => excludeRedemption(source.actor, [target]));
  }
}

async function reflectRedemption(actor, amount, options) {
  const source = options[CIRCUMSTANCE];
  const attacker = source?.actor;
  if (!attacker?.isOwner || !source.activity || source.activity.type !== "attack" || attacker === actor
    || !lateFeature(actor, "emissary-of-redemption") || previousWrong(actor, attacker) || amount <= 0
    || options.dlaRedemptionReturn) return;
  const reflected = Math.floor(amount * lateRule(actor, "emissary-of-redemption", "reflection") / 100);
  if (!reflected) return;
  await attacker.applyDamage([{ value: reflected, type: "radiant" }],
    { isDelta: true, dlaRedemptionReturn: true });
}

function phaseReceipt(actor, key, phase) {
  return actor.getFlag(MODULE, "paladinPhase")?.[key] === phase;
}

async function heal(actor, value) {
  await actor.applyDamage([{ type: "healing", value }], { isDelta: true });
}

function turnBonus(actor, key, seconds, speed) {
  const expired = game.time.worldTime + seconds;
  return actor.createEmbeddedDocuments("ActiveEffect", [{
    name: local("AlacritySpeed"), img: "systems/dnd5e/icons/svg/movement/walk.svg",
    type: "base", duration: { value: seconds, units: "seconds" },
    system: { changes: [{ key: "system.attributes.movement.speeds.walk", type: "add", value: String(speed) }] },
    flags: { [MODULE]: { paladinPower: { key, expires: expired } } }
  }]);
}

export async function permanentAlacrity(actor) {
  if (!actor?.isOwner) return;
  const item = lateFeature(actor, "aura-of-alacrity");
  const old = actor.effects.find(effect => effect.getFlag(MODULE, "permanentAlacrity"));
  if (!item && old) return old.delete();
  if (!item || old) return;
  await actor.createEmbeddedDocuments("ActiveEffect", [{
    name: item.name, img: item.img, origin: item.uuid, type: "base",
    system: { changes: [{ key: "system.attributes.movement.speeds.walk", type: "add", value: String(ruleValue("aura-of-alacrity", "speed", item)) }] },
    flags: { [MODULE]: { permanentAlacrity: true } }
  }]);
}

async function angelFear(target, combat) {
  const actor = target.actor;
  const sources = sourcesInRange(target, source => lateRule(source, "avenging-angel", "radius"),
    source => !sameSide(source, target) && source !== target && noTotalCover(source, target) && power(source.actor, "avenging-angel"));
  for (const source of sources) {
    const effect = activePower(source.actor, "avenging-angel");
    const id = `${combat.id}_${effect.id}`;
    if (actor.getFlag(MODULE, `avengingTried.${id}`)) continue;
    const dc = paladinSaveDC(source.actor);
    const [roll] = await actor.rollSavingThrow({ ability: "wis", target: dc }) ?? [];
    if (!roll) continue;
    await actor.setFlag(MODULE, `avengingTried.${id}`, true);
    if (roll.total >= dc || immuneTo(actor, "frightened")) continue;
    await actor.createEmbeddedDocuments("ActiveEffect", [{
      name: effect.name, img: effect.img, origin: effect.origin, type: "base", statuses: ["frightened"],
      duration: { units: "seconds", value: lateRule(source.actor, "avenging-angel", "fearDuration") },
      flags: { [MODULE]: { avengingFear: { source: source.uuid } } }
    }]);
  }
}

async function turnStart(combat, combatant, phase) {
  const actor = combatant?.actor;
  const target = combatant?.token;
  if (!actor?.system.attributes?.hp || phaseReceipt(actor, "start", phase)) return;
  await actor.setFlag(MODULE, "paladinPhase.start", phase);
  if (power(actor, "elder-champion")) {
    const roll = await new Roll(lateRule(actor, "elder-champion", "healing"), actor.getRollData()).evaluate();
    if (roll.total > 0) await heal(actor, roll.total);
  }
  if (!target) return;
  const swift = sourcesInRange(target, source => lateRule(source, "aura-of-alacrity", paladinLevel(source) >= 18 ? "greaterRadius" : "radius"),
    source => source !== target && canAct(source.actor) && lateFeature(source.actor, "aura-of-alacrity")
      && sameSide(source, target));
  if (swift.length && !lateFeature(actor, "aura-of-alacrity")) {
    const speed = Math.max(...swift.map(source => lateRule(source.actor, "aura-of-alacrity", "speed")));
    await turnBonus(actor, "borrowedAlacrity", 6, speed);
  }
  const amount = Math.max(0, ...conquestSources(target).map(source => Math.floor(paladinLevel(source.actor) / 2)));
  if (amount) await actor.applyDamage([{ type: "psychic", value: amount }], { isDelta: true });
  const shining = sourcesInRange(target, source => lateRule(source, "holy-nimbus", "radius"), source => source !== target && !sameSide(source, target)
    && power(source.actor, "holy-nimbus") && noTotalCover(source, target));
  for (const { actor: caster } of shining) {
    const type = lateRule(caster, "holy-nimbus", "damageType");
    const roll = await new Roll(lateRule(caster, "holy-nimbus", "damage"), caster.getRollData()).evaluate();
    if (roll.total > 0) await actor.applyDamage([{ type, value: roll.total }], { isDelta: true });
  }
  const dread = sourcesInRange(target, source => lateRule(source, "dread-lord", "radius"), source => source !== target && !sameSide(source, target)
    && power(source.actor, "dread-lord") && fearOf(target, source));
  for (const source of dread) {
    const roll = await new Roll(lateRule(source.actor, "dread-lord", "damage"), source.actor.getRollData()).evaluate();
    await actor.applyDamage([{ type: "psychic", value: roll.total }], { isDelta: true });
  }
  await angelFear(target, combat);
}

async function turnEnd(combatant, phase) {
  const actor = combatant?.actor;
  if (!actor?.system.attributes?.hp || phaseReceipt(actor, "end", phase)) return;
  await actor.setFlag(MODULE, "paladinPhase.end", phase);
  const moved = actor.effects.filter(effect => effect.getFlag(MODULE, "paladinPower")?.key === "borrowedAlacrity");
  if (moved.length) await actor.deleteEmbeddedDocuments("ActiveEffect", moved.map(effect => effect.id));
  const hp = actor.system.attributes.hp;
  const spirit = lateFeature(actor, "protective-spirit");
  const threshold = spirit && ruleValue("protective-spirit", "threshold", spirit) / 100;
  if (spirit && hp.value < (hp.effectiveMax ?? hp.max) * threshold && canAct(actor)) {
    const roll = await new Roll(ruleValue("protective-spirit", "healing", spirit), {
      ...actor.getRollData(), paladinLevel: paladinLevel(actor)
    }).evaluate();
    if (roll.total > 0) await heal(actor, roll.total);
  }
}

const relevant = actor => Boolean(paladinLevel(actor) >= 7 || actor?.getFlag(MODULE, "paladinPhase"));
function nearbyPower(token) {
  return token && [...token.parent.tokens].some(source => paladinLevel(source.actor) >= 7);
}

export function registerHighLevelHooks(supported) {
  const turns = new Map();
  Hooks.on("dnd5e.preRollSavingThrowV2", (...args) => { if (supported()) applyLateSave(...args); });
  Hooks.on("dnd5e.preRollDeathSaveV2", config => { if (supported()) applyLateDeathSave(config); });
  Hooks.on("dnd5e.preConfigureInitiative", (...args) => { if (supported()) initiative(...args); });
  Hooks.on("dnd5e.preRollAbilityCheckV2", config => { if (supported()) charismaCheck(config); });
  Hooks.on("dnd5e.preRollSkillV2", config => { if (supported()) charismaCheck(config); });
  Hooks.on("preCreateActiveEffect", effect => { if (supported()) return checkConditions(effect); });
  Hooks.on("dnd5e.preRollAttackV2", (...args) => { if (supported()) applyLateAttack(...args); });
  Hooks.on("dnd5e.postBuildAttackRollConfig", (...args) => { if (supported()) attackBuild(...args); });
  Hooks.on("dnd5e.preRollDamageV2", (...args) => { if (supported()) radiantDie(...args); });
  Hooks.on("dnd5e.postBuildDamageRollConfig", (...args) => { if (supported()) weaponBonus(...args); });
  Hooks.on("dnd5e.calculateDamage", (...args) => { if (supported()) calculateResistance(...args); });
  Hooks.on("dnd5e.applyDamage", (actor, amount, options) => {
    if (!supported() || !actor.isOwner || amount <= 0) return;
    rememberDamage(actor, amount, options);
    if (lateFeature(actor, "emissary-of-redemption")) {
      void runOnce(`${actor.uuid}.return-redemption`, () => reflectRedemption(actor, amount, options));
    }
    const faded = actor.effects.filter(effect => effect.getFlag(MODULE, "avengingFear"));
    if (faded.length) void runOnce(`${actor.uuid}.angel-fear-damage`, () =>
      actor.deleteEmbeddedDocuments("ActiveEffect", faded.map(effect => effect.id)));
  });
  registerMovementRule(supported, restrictConquest);
  Hooks.on("createChatMessage", (message, _options, userId) => {
    if (!supported() || userId !== game.user.id || !["attack", "usage"].includes(message.type)) return;
    const source = payloadSource(message);
    if (!source.actor || !lateFeature(source.actor, "emissary-of-redemption")
      || !(message.type === "attack" || (message.type === "usage" && source.item?.type === "spell"))) return;
    const targets = message.system.targets?.map(target => readDocument(target.token)) ?? [];
    void runOnce(`${source.actor.uuid}.redemption-targeting`, () => excludeRedemption(source.actor, targets));
  });
  Hooks.on("dnd5e.restCompleted", (actor, _result, config) => {
    if (supported() && config.type === "long" && actor.getFlag(MODULE, "redemptionExcluded")) {
      void runOnce(`${actor.uuid}.redemption-reset`, () => actor.unsetFlag(MODULE, "redemptionExcluded"));
    }
  });
  Hooks.on("combatTurnChange", (combat, previous, current) => {
    if (!supported() || !game.user.isActiveGM
      || (previous?.round === current?.round && previous?.combatantId === current?.combatantId)) return;
    const old = combat.combatants.get(previous?.combatantId);
    const next = combat.combatants.get(current?.combatantId);
    if (!(relevant(old?.actor) || relevant(next?.actor) || nearbyPower(next?.token))) return;
    void enqueue(turns, combat.id, () => runOnce(`${combat.id}.paladin-turn`, async () => {
      if (previous?.round && old) await turnEnd(old, `${combat.id}.${previous.round}.${old.id}`);
      if (current?.round && next) await turnStart(combat, next, `${combat.id}.${current.round}.${next.id}`);
    }));
  });
  function reviseAuras(scene, skip) {
    if (supported() && scene && game.user.isActiveGM) {
      void runOnce(`${scene.id}.paladin-aura-conditions`, () => settleAuraConditions(scene, skip));
    }
  }
  Hooks.on("createToken", token => reviseAuras(token.parent));
  Hooks.on("deleteToken", token => reviseAuras(token.parent, token));
  Hooks.on("updateToken", token => {
    reviseAuras(token.parent);
    const combat = game.combats.active;
    if (supported() && combat?.started && token.actor && game.user.isActiveGM && nearbyPower(token)) {
      void runOnce(`${token.uuid}.avenging-aura`, () => angelFear(token, combat));
    }
  });
  const maintainActor = actor => {
    if (supported() && actor?.isOwner && relevant(actor)) {
      void runOnce(`${actor.uuid}.powers`, () => maintainPowers(actor));
      reviseAuras(activeToken(actor)?.parent);
    }
  };
  Hooks.on("updateActor", maintainActor);
  Hooks.on("createActiveEffect", effect => { if (effect.parent?.documentName === "Actor") maintainActor(effect.parent); });
  Hooks.on("updateActiveEffect", effect => { if (effect.parent?.documentName === "Actor") maintainActor(effect.parent); });
  Hooks.on("updateWorldTime", () => {
    if (!supported() || !game.user.isActiveGM) return;
    const actors = new Set([...game.actors, ...[...(canvas?.scene?.tokens ?? [])].map(token => token.actor)]);
    for (const actor of actors) if (relevant(actor)) void runOnce(`${actor.uuid}.powers`, () => maintainPowers(actor));
  });
}
