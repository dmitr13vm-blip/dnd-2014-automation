import { automationEnabled, passesRule, requirementMode, ruleValue } from "./rule-config.mjs";
import { activePower } from "./paladin/progression.mjs";
import { measureDistance, measureWithin, toSceneDistance } from "./geometry.mjs";
import { activeToken, confirmRule, enqueue, escape, form, local, noTotalCover, readDocument, registerMovementRule, runOnce, select, warn } from "./paladin/foundry.mjs";
import { MODULE } from "./paladin/rules.mjs";

const DAMAGE = Symbol("vampireDamage");
const TURN = Symbol("vampireTurn");
const HEAL = Symbol("vampireBiteHealing");
const NPC_ID = "DlaVampSpawn0001";
const BITE = "Y3OF7ilrZH7nRDlp";
const CLAWS = "AQylc1AMZFWu0fP7";
const SUNLIGHT = "3lO6XvaimPKCB5te";
const RUNNING_WATER = "zTY3HiiTYj5yJ7Io";
const REGENERATE = "pGwOWm6umxeSdbMO";
const WEAKNESSES = "vampire-weaknesses";
const setting = (field, document) => ruleValue("vampire", field, document);
const INCAPACITATED = ["incapacitated", "paralyzed", "petrified", "stunned", "unconscious"];

export function isVampireSpawn(actor) {
  return actor?.getFlag?.(MODULE, "testEnemy") === "vampire-spawn"
    || actor?._stats?.compendiumSource?.includes(`${MODULE}.enemies-2014.Actor.${NPC_ID}`) === true;
}

function spawnAutomated(actor) {
  return isVampireSpawn(actor) && automationEnabled("vampire", actor);
}

export function vampireAttack(activity) {
  if (!spawnAutomated(activity?.actor) || !automationEnabled("vampire", activity)) return;
  if (activity.id === CLAWS) return "claws";
  if (activity.id === BITE) return "bite";
}

function feature(actor, identifier) {
  return actor?.itemTypes?.feat?.find(item => item.system.identifier === identifier && automationEnabled("vampire", item));
}

function featureActivity(actor, identifier, id, type) {
  const activity = feature(actor, identifier)?.system.activities?.get(id);
  if (activity?.type === type) return activity;
}

function hasStatus(actor, statuses) {
  return statuses.some(status => actor.statuses?.has(status));
}

function grips(actor) {
  return actor?.effects?.filter(effect => !effect.disabled && !effect.isSuppressed
    && effect.getFlag(MODULE, "vampireGrip")) ?? [];
}

function canBite(source, target) {
  const victim = target?.actor;
  return victim && !hasStatus(victim, ["dead"])
    && (hasStatus(victim, [...INCAPACITATED, "restrained"])
      || grips(victim).some(effect => {
        const grip = effect.getFlag(MODULE, "vampireGrip");
        return grip.source === source.uuid && (!grip.targetToken || grip.targetToken === target.uuid);
      }));
}

function currentTargets() {
  return [...game.user.targets].map(token => token.document ?? token);
}

function zoneKind(region) {
  const tag = /\[(sunlight|running-water|residence|resting-place)\]/i.exec(region.name);
  return tag?.[1].toLowerCase();
}

function regionsAt(token, kind, position) {
  if (!token?.parent?.regions) return [];
  const point = position ? token.getMovementOrigin(position) : { ...token.getCenterPoint(), elevation: token.elevation };
  const level = position?.level ?? token.level;
  return token.parent.regions.filter(region => zoneKind(region) === kind
    && (region.includedInLevel?.(level) ?? true) && region.testPoint(point));
}

function isInSunlight(token) {
  return regionsAt(token, "sunlight").length > 0 || [...(token?.parent?.tokens ?? [])].some(source =>
    activePower(source.actor, "holy-nimbus") && measureWithin(source, token, 30) && noTotalCover(source, token));
}

function isInRunningWater(token) {
  return regionsAt(token, "running-water").length > 0;
}

function turnKey(combat, state, combatant) {
  return `${combat.id}.${state.round}.${combatant.id}`;
}

export function canRegenerate(hp, { dead, sunlight, water, suppressed }) {
  return Boolean(hp?.value && !dead && !sunlight && !water && !suppressed && hp.value < (hp.effectiveMax ?? hp.max));
}

function nativeStatus(id) {
  const status = Object.values(CONFIG.statusEffects ?? {}).find(effect => effect.id === id);
  const data = status ? foundry.utils.deepClone(status) : {};
  delete data._id;
  delete data.id;
  return { ...data, img: data.img ?? "icons/svg/aura.svg", statuses: [id] };
}

function rollDisadvantage(config) {
  const actor = config.subject?.actor ?? config.subject;
  const activity = featureActivity(actor, WEAKNESSES, SUNLIGHT, "damage");
  if (!spawnAutomated(actor) || !activity || !setting("sunlightDisadvantage", activity)
    || !isInSunlight(activeToken(actor))) return;
  for (const roll of config.rolls ?? []) {
    roll.options ??= {};
    roll.options.disadvantage = true;
  }
}

function attackRequirements(activity, records, flags) {
  const kind = vampireAttack(activity);
  if (!kind) return null;
  if (records.length !== 1) return "VampireChooseTarget";
  const target = readDocument(records[0].token);
  const source = activeToken(activity.actor);
  if (!target?.actor || (source && source.parent !== target.parent)) return "InvalidTarget";
  const reach = Number(activity.range?.reach) || Number(activity.range?.value) || 5;
  if (source && !measureWithin(source, target, reach)) return "InvalidTarget";
  if (source && !noTotalCover(source, target)) return "TargetHasCover";
  if (kind === "bite" && flags?.willingBite !== target.uuid && !canBite(activity.actor, target)) return "VampireBiteTarget";
  return null;
}

function configureAttack(config, _dialog, message) {
  const activity = config.subject;
  if (!vampireAttack(activity)) return;
  const mode = requirementMode(activity);
  const records = message.data?.system?.targets ?? [];
  if (records.length !== 1 || !readDocument(records[0].token)?.actor) return warn("VampireChooseTarget");
  if (mode === "strict") {
    const issue = attackRequirements(activity, records, message.data?.flags?.[MODULE]);
    if (issue) return warn(issue);
  }
}

function installAttackCheck(supported) {
  const Attack = CONFIG.DND5E.activityTypes.attack.documentClass;
  const original = Attack.prototype.rollAttack;
  Attack.prototype.rollAttack = async function (config={}, dialog={}, message={}) {
    if (supported() && vampireAttack(this) && requirementMode(this) === "warn") {
      const records = message.data?.system?.targets ?? currentTargets().map(token => ({ token: token.uuid }));
      const issue = attackRequirements(this, records, message.data?.flags?.[MODULE]);
      if (issue && !await confirmRule(false, issue, undefined, this)) return [];
    }
    return original.call(this, config, dialog, message);
  };
}

async function biteWilling(activity, target, event) {
  if (!target?.actor || hasStatus(target.actor, ["dead"])) return warn("VampireBiteTarget");
  const consent = await form(local("VampireBite"), `<p>${escape(local("VampireAskWilling", { target: target.name }))}</p>`);
  if (!consent || currentTargets()[0]?.uuid !== target.uuid) return;
  return activity.rollAttack({ event }, {}, { data: { flags: { [MODULE]: { willingBite: target.uuid } } } });
}

async function multiattack(actor, waitForAttack, item) {
  const attacks = actor.itemTypes.weapon.flatMap(item => [...item.system.activities].filter(vampireAttack));
  let bites = 0;
  const maximumBites = setting("bites", item ?? actor);
  const count = setting("attacks", item ?? actor);
  for (let step=1; step<=count; step++) {
    const choices = attacks.filter(activity => bites < maximumBites || vampireAttack(activity) !== "bite"
      || requirementMode(item ?? actor) !== "strict");
    const selection = await form(local("VampireMultiattack", { step }), select("attack", local("Weapon"),
      choices.map(activity => [activity.id, local(vampireAttack(activity) === "bite" ? "VampireBite" : "VampireClaws")])));
    const activity = choices.find(candidate => candidate.id === selection?.get("attack"));
    if (!activity) return;
    if (currentTargets().length !== 1) return warn("VampireChooseTarget");
    const target = currentTargets()[0];
    const bite = vampireAttack(activity) === "bite";
    if (bite && !await confirmRule(bites < maximumBites, "VampireBiteLimit", undefined, item ?? actor)) return;
    const rolls = bite && !canBite(actor, target) && requirementMode(activity) === "strict"
      ? await biteWilling(activity, target) : await activity.rollAttack();
    if (!rolls?.length) return;
    await waitForAttack(rolls[0].parent);
    if (bite) bites++;
  }
}

export async function offerClaws(attack, activity, target) {
  if (vampireAttack(activity) !== "claws" || !attack.isContentVisible) return false;
  const victim = readDocument(target.token);
  const source = activity.actor;
  const token = activeToken(source);
  if (!victim?.actor?.system.isCreature || !token || token.parent !== victim.parent
    || (!game.users.activeGM && !victim.actor.isOwner)) return false;
  const choice = await foundry.applications.api.DialogV2.wait({
    modal: true, rejectClose: false, window: { title: local("VampireClaws") },
    content: `<p>${escape(local("VampireClawsHit", { target: target.name }))}</p>`,
    buttons: [
      { action: "damage", label: local("VampireClawsDamage"), default: true, callback: () => "damage" },
      { action: "grapple", label: local("VampireClawsGrapple"), callback: () => "grapple" }
    ]
  });
  if (choice !== "grapple") return choice !== "damage";
  const eligible = !victim.actor.system.traits?.ci?.value?.has?.("grappled")
    && measureWithin(token, victim, setting("grappleReach", activity));
  if (!await confirmRule(eligible, "InvalidTarget", undefined, activity)) return false;
  await attack.setFlag(MODULE, "vampireGrapple", {
    token: target.token, sourceToken: token.uuid, allowed: !eligible && requirementMode(activity) === "warn"
  });
  return true;
}

async function applyGrip(message) {
  const request = message.getFlag(MODULE, "vampireGrapple");
  if (!request || message.type !== "attack") return;
  const activity = message.getAssociatedActivity();
  const source = activity?.actor;
  const sourceToken = readDocument(request.sourceToken);
  const token = readDocument(request.token);
  const target = token?.actor;
  const gm = game.users.activeGM;
  if (vampireAttack(activity) !== "claws" || !sourceToken || sourceToken.actor?.uuid !== source.uuid
    || !target?.isOwner || !target.system.isCreature || !message.author
    || (gm ? gm.id !== game.user.id : message.author.id !== game.user.id)
    || (!message.author.isGM && !source.testUserPermission(message.author, "OWNER"))
    || !message.system.evaluatedTargets.some(hit => !hit.isMiss && hit.token === request.token && hit.actor === target.uuid)
    || token.parent !== sourceToken.parent
    || (!request.allowed || requirementMode(activity) !== "warn")
      && !passesRule(measureWithin(sourceToken, token, setting("grappleReach", activity)), activity)
    || grips(target).some(effect => effect.getFlag(MODULE, "vampireGrip").attack === message.id)) return;

  await target.createEmbeddedDocuments("ActiveEffect", [{
    ...nativeStatus("grappled"), name: local("VampireGrip"), origin: activity.item.uuid,
    flags: { [MODULE]: { vampireGrip: { attack: message.id, source: source.uuid,
      sourceToken: sourceToken.uuid, targetToken: token.uuid, initialDistance: measureDistance(sourceToken, token) } } }
  }]);
}

async function escapeGrip(actor) {
  const effects = grips(actor);
  if (!effects.length) return;
  const choice = await form(local("VampireEscape"), select("grip", local("VampireGrip"),
    effects.map(effect => [effect.id, readDocument(effect.getFlag(MODULE, "vampireGrip").source)?.name ?? effect.name]))
    + select("skill", local("VampireEscape"), [["ath", local("VampireAthletics")], ["acr", local("VampireAcrobatics")]]));
  const effect = effects.find(candidate => candidate.id === choice?.get("grip"));
  if (!effect) return;
  const grip = effect.getFlag(MODULE, "vampireGrip");
  const source = readDocument(effect.origin) ?? readDocument(grip.source);
  const dc = setting("escapeDC", source);
  const [roll] = requirementMode(source) === "effects" ? [{ total: dc }]
    : (await actor.rollSkill({ skill: choice.get("skill"), target: dc })) ?? [];
  if (roll?.total >= dc && actor.effects.has(effect.id)) {
    await actor.deleteEmbeddedDocuments("ActiveEffect", [effect.id]);
  }
}

function teleportMovement(move) {
  const waypoints = move?.passed?.waypoints?.length ? move.passed.waypoints : move?.pending?.waypoints;
  // Foundry marks forced displacement as teleport-like for movement costs, but a shove is still displacement.
  return waypoints?.some(({ action }) => !["displace", "fall"].includes(action)
    && (CONFIG.Token?.movement?.actions?.[action]?.teleport || ["blink", "teleport"].includes(action)));
}

function restrictGrappledMovement(token, move) {
  if (!["dragging", "keyboard"].includes(move.method) || teleportMovement(move) || !move.pending?.distance) return;
  if (move.pending.waypoints.length && move.pending.waypoints.every(waypoint =>
    ["displace", "fall"].includes(waypoint.action))) return;
  const effect = grips(token.actor).find(effect => {
    const grip = effect.getFlag(MODULE, "vampireGrip");
    return grip.targetToken === token.uuid && spawnAutomated(readDocument(grip.sourceToken)?.actor);
  });
  if (effect) return { key: "VampireGripMovement", document: readDocument(effect.origin) };
}

async function cleanGrips(scene, movement) {
  const actors = new Set([...scene.tokens].map(token => token.actor).filter(Boolean));
  for (const actor of actors) {
    if (!actor.isOwner) continue;
    const released = [];
    for (const effect of grips(actor)) {
      const grip = effect.getFlag(MODULE, "vampireGrip");
      const source = readDocument(grip.sourceToken);
      const target = readDocument(grip.targetToken);
      if (!source?.actor || !target || source.parent !== target.parent
        || !source.actor.system.attributes.hp.value || hasStatus(source.actor, [...INCAPACITATED, "dead"])) {
        released.push(effect.id);
        continue;
      }
      const moved = movement?.token;
      const isSource = moved?.uuid === source.uuid;
      const isTarget = moved?.uuid === target.uuid;
      if (grip.initialDistance !== undefined && !isSource && !isTarget) continue;
      if ((isSource || isTarget) && teleportMovement(movement.move)) {
        released.push(effect.id);
        continue;
      }
      const origin = movement?.move.origin;
      const initialDistance = grip.initialDistance ?? measureDistance(source, target, {
        from: isSource ? origin : undefined, to: isTarget ? origin : undefined
      });
      const threshold = toSceneDistance(scene.grid, setting("grappleBreakDistance", readDocument(effect.origin) ?? source.actor));
      const positions = movement?.move.passed?.waypoints?.length ? movement.move.passed.waypoints : [undefined];
      const separated = positions.some(position => {
        const distance = measureDistance(source, target, {
          from: isSource ? position : undefined, to: isTarget ? position : undefined
        }) - initialDistance;
        return distance > 0 && distance + 1e-6 >= threshold;
      });
      if (separated) released.push(effect.id);
      else if (grip.initialDistance === undefined) await effect.setFlag(MODULE, "vampireGrip", { ...grip, initialDistance });
    }
    if (released.length) await actor.deleteEmbeddedDocuments("ActiveEffect", released);
  }
}

function biteSource(message) {
  if (message?.type !== "damage") return;
  const parent = message.getOriginatingMessage?.();
  const activity = message.getAssociatedActivity?.() ?? parent?.getAssociatedActivity?.();
  if (vampireAttack(activity) !== "bite") return;
  const actor = message.getAssociatedActor?.() ?? parent?.getAssociatedActor?.() ?? activity.actor;
  if (actor?.uuid === activity.actor.uuid) return actor;
}

function rememberDamage(targetActor, parts, options) {
  const origin = options.originatingMessage ?? options.origin;
  const amount = type => Math.trunc(parts.filter(part => part.type === type && part.value > 0)
    .reduce((sum, part) => sum + part.value, 0));
  const holyWater = ["holy-water", "flask-of-holy-water"].includes(origin?.getAssociatedItem?.()?.system.identifier);
  const necrotic = amount("necrotic");
  const source = necrotic && biteSource(origin);
  const biteDocument = origin?.getAssociatedActivity?.()?.item ?? source;
  options[DAMAGE] = {
    suppressRegeneration: amount("radiant") > 0 && setting("radiantSuppresses", targetActor)
      || holyWater && setting("holyWaterSuppresses", targetActor) && parts.some(part => part.value > 0),
    bite: source && origin.id ? { id: origin.id, source: source.uuid, amount: necrotic,
      drain: Math.trunc(necrotic * setting("biteDrainPercent", biteDocument) / 100),
      healing: Math.trunc(necrotic * setting("biteHealingPercent", biteDocument) / 100) } : null
  };
}

function prepareVampireDamage(actor, amount, changes, options) {
  const data = options[DAMAGE];
  const turn = options[TURN];
  if (options[HEAL]) changes[`flags.${MODULE}.biteHealing.${options[HEAL]}`] = true;
  if (turn) {
    changes[`flags.${MODULE}.${turn.phase}`] = turn.key;
    if (turn.phase === "vampireStart") changes[`flags.${MODULE}.regenerationBlocked`] = null;
  }
  if (!data || amount <= 0) return;
  if (data.suppressRegeneration && spawnAutomated(actor)) {
    changes[`flags.${MODULE}.regenerationBlocked`] = {
      combat: game.combats.active?.id ?? null, time: game.time.worldTime
    };
  }
  const bite = data.bite;
  if (!bite) return;
  if (actor.getFlag(MODULE, `biteDrains.${bite.id}`)) return false;
  const hp = actor.system.attributes.hp;
  const tempMax = "system.attributes.hp.tempmax";
  const hpValue = "system.attributes.hp.value";
  let killed = false;
  const drain = bite.drain;
  if (drain && !options.dlaPaladinProtectMaximum) {
    changes[tempMax] = (changes[tempMax] ?? hp.tempmax ?? 0) - drain;
    changes[`flags.${MODULE}.biteReduction`] = (actor.getFlag(MODULE, "biteReduction") ?? 0) + drain;
    const maximum = Math.max(0, hp.max + changes[tempMax]);
    changes[hpValue] = Math.min(changes[hpValue] ?? hp.value, maximum);
    killed = maximum === 0;
  }
  changes[`flags.${MODULE}.biteDrains.${bite.id}`] = {
    source: bite.source, amount: bite.amount, healing: bite.healing, killed
  };
}

async function finishBite(victim, id, source) {
  const receipt = victim.getFlag(MODULE, `biteDrains.${id}`);
  if (!receipt || receipt.source !== source.uuid || !Number.isSafeInteger(receipt.amount) || receipt.amount < 1) return;
  if (receipt.killed && victim.isOwner && !victim.statuses.has("dead")
    && victim.system.attributes.hp.effectiveMax === 0) {
    await victim.toggleStatusEffect("dead", { active: true });
  }
  const key = `biteHealing.${id}`;
  if (!source.isOwner || source.getFlag(MODULE, key)) return;
  const hp = source.system.attributes.hp;
  const healing = Math.max(0, Math.min(receipt.healing ?? receipt.amount, (hp.effectiveMax ?? hp.max) - hp.value));
  if (!healing || hp.value <= 0 || source.statuses.has("dead")) return source.setFlag(MODULE, key, true);
  return source.applyDamage([{ type: "healing", value: healing }], { isDelta: true, [HEAL]: id });
}

function restoreBiteReduction(actor, result, config) {
  const reduction = actor.getFlag(MODULE, "biteReduction");
  if (config.type !== "long" || !reduction) return;
  const hp = actor.system.attributes.hp;
  const changes = result.updateData;
  if (!("system.attributes.hp.tempmax" in changes)) {
    changes["system.attributes.hp.tempmax"] = (actor.system._source?.attributes.hp.tempmax ?? hp.tempmax) + reduction;
    if ("system.attributes.hp.value" in changes) {
      const restored = Math.max(0, hp.max + changes["system.attributes.hp.tempmax"]);
      result.deltas.hitPoints += restored - changes["system.attributes.hp.value"];
      result.dhp = result.deltas.hitPoints;
      changes["system.attributes.hp.value"] = restored;
    }
  }
  changes[`flags.${MODULE}.biteReduction`] = 0;
}

async function activityDamage(activity, token) {
  const field = activity.id === REGENERATE ? "regeneration" : activity.id === SUNLIGHT ? "sunlightDamage" : "waterDamage";
  const formula = setting(field, activity);
  if (formula) {
    const roll = await new Roll(formula, activity.getRollData()).evaluate();
    const type = activity.healing?.types?.first() ?? activity.damage?.parts?.[0]?.types?.first()
      ?? (activity.id === REGENERATE ? "healing" : activity.id === SUNLIGHT ? "radiant" : "acid");
    return [{ type, value: roll.total, properties: new Set() }];
  }
  const rolls = await activity.rollDamage({}, { configure: false }, { create: false, data: {
    speaker: ChatMessage.getSpeaker({ actor: token?.actor ?? activity.actor, token, scene: token?.parent }),
    system: { targets: [] }
  } });
  return (rolls ?? []).map(roll => ({
    type: roll.options.type, value: roll.total, properties: new Set(roll.options.properties ?? [])
  }));
}

async function encounterTurn(combat, state, phase) {
  const combatant = combat.combatants.get(state?.combatantId);
  const actor = combatant?.actor;
  if (!state?.round || !spawnAutomated(actor)) return;
  const key = turnKey(combat, state, combatant);
  const marker = `vampire${phase}`;
  if (actor.getFlag(MODULE, marker) === key) return;

  const token = combatant.token;
  const sunlight = isInSunlight(token);
  const water = isInRunningWater(token);
  const hp = actor.system.attributes.hp;
  const dead = actor.statuses.has("dead");
  const activation = `turn${phase}`;
  const blocked = actor.getFlag(MODULE, "regenerationBlocked");
  const suppressed = blocked && (blocked.combat === combat.id || game.time.worldTime - blocked.time <= 6);
  const regeneration = featureActivity(actor, "regeneration", REGENERATE, "heal");
  const recovery = activation === "turnStart" && regeneration?.activation.type === activation
    && canRegenerate(hp, { dead, sunlight: sunlight && !setting("regenerationInSunlight", regeneration),
      water: water && !setting("regenerationInWater", regeneration), suppressed });
  if (recovery) {
    const healing = await activityDamage(regeneration, token);
    if (healing.length) await actor.applyDamage(healing, { isDelta: true, [TURN]: { phase: marker, key } });
  }
  if (hp.value > 0 && !dead) {
    const hazards = [
      sunlight && featureActivity(actor, WEAKNESSES, SUNLIGHT, "damage"),
      water && featureActivity(actor, WEAKNESSES, RUNNING_WATER, "damage")
    ].filter(activity => activity?.activation?.type === activation);
    if (hazards.length) {
      const damage = (await Promise.all(hazards.map(activity => activityDamage(activity, token)))).flat();
      if (damage.length) return actor.applyDamage(damage, { isDelta: true, [TURN]: { phase: marker, key } });
    }
  }
  if (phase === "End") return actor.setFlag(MODULE, marker, key);

  if (recovery && actor.getFlag(MODULE, marker) === key) return;
  await actor.update({
    [`flags.${MODULE}.regenerationBlocked`]: null,
    [`flags.${MODULE}.${marker}`]: key
  });
}

function blockResidence(token, move) {
  const item = feature(token.actor, WEAKNESSES);
  if (!spawnAutomated(token.actor) || !item || !setting("requireInvitation", item)
    || !token.parent?.regions) return;
  const invitations = token.actor.getFlag(MODULE, "vampireInvitations") ?? [];
  const waypoints = [move.origin, ...move.pending.waypoints, move.destination];
  const canEnter = region => zoneKind(region) !== "residence" || invitations.includes(region.uuid)
    || !token.segmentizeRegionMovementPath(region, waypoints)
      .some(segment => segment.type === CONST.REGION_MOVEMENT_SEGMENTS.ENTER);
  if (!token.parent.regions.every(canEnter)) return { key: "VampireInvitationNeeded", document: item };
}

async function vampireControls(actor) {
  const token = activeToken(actor);
  if (!token) return warn("InvalidTarget");
  const regions = token.parent.regions.filter(region => zoneKind(region) === "residence");
  const held = [...token.parent.tokens].flatMap(target => grips(target.actor).filter(effect =>
    effect.getFlag(MODULE, "vampireGrip").sourceToken === token.uuid));
  const weaknesses = feature(actor, WEAKNESSES);
  const choices = feature(actor, "regeneration") ? [["block", local("VampireBlockRegeneration")]] : [];
  if (weaknesses && regions.length) choices.push(["invite", local("VampireInvite")]);
  if (held.length) choices.push(["release", local("VampireRelease")]);
  if (weaknesses && hasStatus(actor, INCAPACITATED) && regionsAt(token, "resting-place").length) {
    choices.push(["stake", local("VampireStake")]);
  }
  if (!choices.length) return;
  const result = await form(local("VampireControls"), select("action", local("Confirm"), choices));
  switch (result?.get("action")) {
    case "block":
      return actor.setFlag(MODULE, "regenerationBlocked", {
        combat: game.combats.active?.id ?? null, time: game.time.worldTime
      });
    case "release": {
      const release = await form(local("VampireRelease"), select("grip", local("Target"),
        held.map(effect => [effect.uuid, effect.parent.name])));
      const effect = held.find(entry => entry.uuid === release?.get("grip"));
      if (effect?.parent.isOwner) return effect.parent.deleteEmbeddedDocuments("ActiveEffect", [effect.id]);
      break;
    }
    case "invite": {
      const current = actor.getFlag(MODULE, "vampireInvitations") ?? [];
      const invite = await form(local("VampireInvite"), select("residence", local("VampireInvite"),
        regions.map(region => [region.uuid, `${region.name}${current.includes(region.uuid) ? " ✓" : ""}`])));
      const region = regions.find(entry => entry.uuid === invite?.get("residence"));
      if (region) return actor.setFlag(MODULE, "vampireInvitations", current.includes(region.uuid)
        ? current.filter(uuid => uuid !== region.uuid) : [...current, region.uuid]);
      break;
    }
    case "stake":
      await actor.update({ "system.attributes.hp.value": 0 });
      return actor.toggleStatusEffect("dead", { active: true });
  }
}

function sheetButton(html, key, label, action) {
  if (!html?.querySelector || html.querySelector(`[data-dla-vampire="${key}"]`)) return;
  const button = document.createElement("button");
  button.type = "button";
  button.dataset.dlaVampire = key;
  button.textContent = local(label);
  button.addEventListener("click", () => void runOnce(key, action));
  (html.querySelector(".sheet-header") ?? html).append(button);
}

export function registerVampireHooks(supported, waitForAttack) {
  Hooks.once?.("setup", () => installAttackCheck(supported));
  const turns = new Map();
  const healing = new Map();
  const gripUpdates = new Map();
  Hooks.on("combatTurnChange", (combat, previous, current) => {
    if (!supported() || !game.user.isActiveGM
      || (previous?.combatantId === current?.combatantId && previous?.round === current?.round)) return;
    void enqueue(turns, combat.id, () => runOnce(`${combat.id}.vampire-turn`, async () => {
      await encounterTurn(combat, previous, "End");
      await encounterTurn(combat, current, "Start");
    }));
  });
  Hooks.on("dnd5e.preUseActivity", (activity, usage) => {
    if (!supported() || !spawnAutomated(activity.actor) || !automationEnabled("vampire", activity)) return;
    if (activity.item.system.identifier === "multiattack") {
      void runOnce(`${activity.actor.uuid}.multiattack`, () => multiattack(activity.actor, waitForAttack, activity.item));
      return false;
    }
    if (vampireAttack(activity) !== "bite") return;
    const targets = currentTargets();
    if (targets.length === 1 && !canBite(activity.actor, targets[0]) && requirementMode(activity) === "strict") {
      void runOnce(`${activity.actor.uuid}.willing-bite`, () => biteWilling(activity, targets[0], usage.event));
      return false;
    }
  });
  Hooks.on("dnd5e.preRollAttackV2", (config, ...args) => {
    if (!supported()) return;
    rollDisadvantage(config);
    return configureAttack(config, ...args);
  });
  for (const hook of ["dnd5e.preRollAbilityCheckV2", "dnd5e.preRollSkillV2", "dnd5e.preRollToolCheckV2"]) {
    Hooks.on(hook, config => { if (supported()) rollDisadvantage(config); });
  }
  Hooks.on("dnd5e.preConfigureInitiative", (actor, roll) => {
    if (supported()) rollDisadvantage({ subject: actor, rolls: [roll] });
  });
  Hooks.on("dnd5e.calculateDamage", (...args) => { if (supported()) rememberDamage(...args); });
  Hooks.on("dnd5e.preApplyDamage", (...args) => { if (supported()) return prepareVampireDamage(...args); });
  Hooks.on("dnd5e.preRestCompleted", (actor, result, config) => {
    if (supported()) restoreBiteReduction(actor, result, config);
  });
  registerMovementRule(supported, blockResidence);
  registerMovementRule(supported, restrictGrappledMovement);
  Hooks.on("updateChatMessage", (message, changes) => {
    if (supported() && changes.flags?.[MODULE]?.vampireGrapple) {
      void runOnce(`${message.id}.vampire-grip`, () => applyGrip(message));
    }
  });
  const releaseBrokenGrips = (scene, movement) => {
    if (scene && supported() && game.user.isActiveGM) {
      void enqueue(gripUpdates, scene.id, () => runOnce(`${scene.id}.vampire-grips`, () => cleanGrips(scene, movement)));
    }
  };
  Hooks.on("moveToken", (token, move) => releaseBrokenGrips(token.parent, { token, move }));
  Hooks.on("deleteToken", token => releaseBrokenGrips(token.parent));
  Hooks.on("updateActor", (actor, changes, _options, userId) => {
    if (!supported()) return;
    const gm = game.users.activeGM;
    for (const id of Object.keys(changes?.flags?.[MODULE]?.biteDrains ?? {})) {
      const message = game.messages.get(id);
      const source = biteSource(message);
      const responsible = gm?.id ?? (message?.author?.active ? message.author.id : userId);
      if (!source || responsible !== game.user.id) {
        continue;
      }
      void enqueue(healing, source.uuid, () => runOnce(`${actor.uuid}.${id}.bite-heal`,
        () => finishBite(actor, id, source)));
    }
    if (isVampireSpawn(actor) && (!actor.system.attributes.hp.value || hasStatus(actor, [...INCAPACITATED, "dead"]))) {
      releaseBrokenGrips(activeToken(actor)?.parent);
    }
  });
  Hooks.on("createActiveEffect", effect => {
    if (isVampireSpawn(effect.parent)) releaseBrokenGrips(activeToken(effect.parent)?.parent);
  });
  for (const hook of ["renderCharacterActorSheet", "renderNPCActorSheet"]) {
    Hooks.on(hook, (sheet, html) => {
      const actor = sheet.actor;
      if (!supported() || !actor?.isOwner) return;
      if (grips(actor).length) sheetButton(html, `${actor.uuid}.escape-grip`, "VampireEscape", () => escapeGrip(actor));
      if (isVampireSpawn(actor) && game.user.isGM) {
        sheetButton(html, `${actor.uuid}.vampire-controls`, "VampireControls", () => vampireControls(actor));
      }
    });
  }
}
