import { activePower } from "./paladin/progression.mjs";
import { measureWithin } from "./geometry.mjs";
import { activeToken, enqueue, escape, form, local, noTotalCover, readDocument, runOnce, select, warn } from "./paladin/foundry.mjs";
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
const ESCAPE_DC = 13;
const INCAPACITATED = ["incapacitated", "paralyzed", "petrified", "stunned", "unconscious"];

export function isVampireSpawn(actor) {
  return actor?.getFlag?.(MODULE, "testEnemy") === "vampire-spawn"
    || actor?._stats?.compendiumSource?.includes(`${MODULE}.enemies-2014.Actor.${NPC_ID}`) === true;
}

export function vampireAttack(activity) {
  if (!isVampireSpawn(activity?.actor)) return;
  if (activity.id === CLAWS) return "claws";
  if (activity.id === BITE) return "bite";
}

function feature(actor, identifier) {
  return actor?.itemTypes?.feat?.find(item => item.system.identifier === identifier);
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
  if (!isVampireSpawn(actor) || !featureActivity(actor, WEAKNESSES, SUNLIGHT, "damage")
    || !isInSunlight(activeToken(actor))) return;
  for (const roll of config.rolls ?? []) {
    roll.options ??= {};
    roll.options.disadvantage = true;
  }
}

function configureAttack(config, dialog, message) {
  const activity = config.subject;
  const kind = vampireAttack(activity);
  if (!kind) return;
  const targets = message.data?.system?.targets ?? [];
  if (targets.length !== 1) return warn("VampireChooseTarget");
  const target = readDocument(targets[0].token);
  const source = activeToken(activity.actor);
  if (source && target && (source.parent !== target.parent || !measureWithin(source, target, 5))) {
    return warn("InvalidTarget");
  }
  if (source && target && !noTotalCover(source, target)) return warn("TargetHasCover");
  if (kind === "bite") {
    const willing = message.data.flags?.[MODULE]?.willingBite === target?.uuid;
    if (!target?.actor || hasStatus(target.actor, ["dead"]) || (!willing && !canBite(activity.actor, target))) {
      return warn("VampireBiteTarget");
    }
  }
}

async function biteWilling(activity, target, event) {
  if (!target?.actor || hasStatus(target.actor, ["dead"])) return warn("VampireBiteTarget");
  const consent = await form(local("VampireBite"), `<p>${escape(local("VampireAskWilling", { target: target.name }))}</p>`);
  if (!consent || currentTargets()[0]?.uuid !== target.uuid) return;
  return activity.rollAttack({ event }, {}, { data: { flags: { [MODULE]: { willingBite: target.uuid } } } });
}

async function multiattack(actor, waitForAttack) {
  const attacks = actor.itemTypes.weapon.flatMap(item => [...item.system.activities].filter(vampireAttack));
  let usedBite = false;
  for (const step of [1, 2]) {
    const choices = attacks.filter(activity => !usedBite || vampireAttack(activity) !== "bite");
    const selection = await form(local("VampireMultiattack", { step }), select("attack", local("Weapon"),
      choices.map(activity => [activity.id, local(vampireAttack(activity) === "bite" ? "VampireBite" : "VampireClaws")])));
    const activity = choices.find(candidate => candidate.id === selection?.get("attack"));
    if (!activity) return;
    if (currentTargets().length !== 1) return warn("VampireChooseTarget");
    const target = currentTargets()[0];
    const bite = vampireAttack(activity) === "bite";
    const rolls = bite && !canBite(actor, target)
      ? await biteWilling(activity, target) : await activity.rollAttack();
    if (!rolls?.length) return;
    await waitForAttack(rolls[0].parent);
    usedBite ||= bite;
  }
}

export async function offerClaws(attack, activity, target) {
  if (vampireAttack(activity) !== "claws" || !attack.isContentVisible) return false;
  const victim = readDocument(target.token);
  const source = activity.actor;
  const token = activeToken(source);
  if (!victim?.actor?.system.isCreature || !token || token.parent !== victim.parent
    || victim.actor.system.traits?.ci?.value?.has?.("grappled")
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
  await attack.setFlag(MODULE, "vampireGrapple", { token: target.token, sourceToken: token.uuid });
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
    || token.parent !== sourceToken.parent || !measureWithin(sourceToken, token, 5)
    || grips(target).some(effect => effect.getFlag(MODULE, "vampireGrip").attack === message.id)) return;

  await target.createEmbeddedDocuments("ActiveEffect", [{
    ...nativeStatus("grappled"), name: local("VampireGrip"), origin: activity.item.uuid,
    flags: { [MODULE]: { vampireGrip: { attack: message.id, source: source.uuid,
      sourceToken: sourceToken.uuid, targetToken: token.uuid } } }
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
  const [roll] = (await actor.rollSkill({ skill: choice.get("skill"), target: ESCAPE_DC })) ?? [];
  if (roll?.total >= ESCAPE_DC && actor.effects.has(effect.id)) {
    await actor.deleteEmbeddedDocuments("ActiveEffect", [effect.id]);
  }
}

async function cleanGrips(scene) {
  if (!game.user.isActiveGM || !scene) return;
  const actors = new Set([...scene.tokens].map(token => token.actor).filter(Boolean));
  for (const actor of actors) {
    const released = grips(actor).filter(effect => {
      const grip = effect.getFlag(MODULE, "vampireGrip");
      const source = readDocument(grip.sourceToken);
      const target = readDocument(grip.targetToken);
      return !source?.actor || !target || source.parent !== target.parent
        || !source.actor.system.attributes.hp.value || hasStatus(source.actor, [...INCAPACITATED, "dead"])
        || !measureWithin(source, target, 5);
    }).map(effect => effect.id);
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

function rememberDamage(_actor, parts, options) {
  const origin = options.originatingMessage ?? options.origin;
  const amount = type => Math.trunc(parts.filter(part => part.type === type && part.value > 0)
    .reduce((sum, part) => sum + part.value, 0));
  const holyWater = ["holy-water", "flask-of-holy-water"].includes(origin?.getAssociatedItem?.()?.system.identifier);
  const necrotic = amount("necrotic");
  const source = necrotic && biteSource(origin);
  options[DAMAGE] = {
    suppressRegeneration: amount("radiant") > 0 || (holyWater && parts.some(part => part.value > 0)),
    bite: source && origin.id ? { id: origin.id, source: source.uuid, amount: necrotic } : null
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
  if (data.suppressRegeneration && isVampireSpawn(actor)) {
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
  if (!options.dlaPaladinProtectMaximum) {
    changes[tempMax] = (changes[tempMax] ?? hp.tempmax ?? 0) - bite.amount;
    changes[`flags.${MODULE}.biteReduction`] = (actor.getFlag(MODULE, "biteReduction") ?? 0) + bite.amount;
    const maximum = Math.max(0, hp.max + changes[tempMax]);
    changes[hpValue] = Math.min(changes[hpValue] ?? hp.value, maximum);
    killed = maximum === 0;
  }
  changes[`flags.${MODULE}.biteDrains.${bite.id}`] = { source: bite.source, amount: bite.amount, killed };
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
  const healing = Math.max(0, Math.min(receipt.amount, (hp.effectiveMax ?? hp.max) - hp.value));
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
  if (!state?.round || !isVampireSpawn(actor)) return;
  const key = turnKey(combat, state, combatant);
  const marker = `vampire${phase}`;
  if (actor.getFlag(MODULE, marker) === key) return;

  const token = combatant.token;
  const sunlight = isInSunlight(token);
  const water = isInRunningWater(token);
  const hp = actor.system.attributes.hp;
  const dead = actor.statuses.has("dead");
  const activation = `turn${phase}`;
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

  const blocked = actor.getFlag(MODULE, "regenerationBlocked");
  const suppressed = blocked
    && (blocked.combat === combat.id || game.time.worldTime - blocked.time <= 6);
  const regeneration = featureActivity(actor, "regeneration", REGENERATE, "heal");
  if (regeneration?.activation.type === activation && canRegenerate(hp, { dead, sunlight, water, suppressed })) {
    const healing = await activityDamage(regeneration, token);
    if (healing.length) return actor.applyDamage(healing, { isDelta: true, [TURN]: { phase: marker, key } });
  }
  await actor.update({
    [`flags.${MODULE}.regenerationBlocked`]: null,
    [`flags.${MODULE}.${marker}`]: key
  });
}

function blockResidence(token, move) {
  if (!isVampireSpawn(token.actor) || !feature(token.actor, WEAKNESSES) || !token.parent?.regions) return;
  const invitations = token.actor.getFlag(MODULE, "vampireInvitations") ?? [];
  const waypoints = [move.origin, ...move.pending.waypoints, move.destination];
  const canEnter = region => zoneKind(region) !== "residence" || invitations.includes(region.uuid)
    || !token.segmentizeRegionMovementPath(region, waypoints)
      .some(segment => segment.type === CONST.REGION_MOVEMENT_SEGMENTS.ENTER);
  if (!token.parent.regions.every(canEnter)) return warn("VampireInvitationNeeded");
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
  const turns = new Map();
  const healing = new Map();
  Hooks.on("combatTurnChange", (combat, previous, current) => {
    if (!supported() || !game.user.isActiveGM
      || (previous?.combatantId === current?.combatantId && previous?.round === current?.round)) return;
    void enqueue(turns, combat.id, () => runOnce(`${combat.id}.vampire-turn`, async () => {
      await encounterTurn(combat, previous, "End");
      await encounterTurn(combat, current, "Start");
    }));
  });
  Hooks.on("dnd5e.preUseActivity", (activity, usage) => {
    if (!supported() || !isVampireSpawn(activity.actor)) return;
    if (activity.item.system.identifier === "multiattack") {
      void runOnce(`${activity.actor.uuid}.multiattack`, () => multiattack(activity.actor, waitForAttack));
      return false;
    }
    if (vampireAttack(activity) !== "bite") return;
    const targets = currentTargets();
    if (targets.length === 1 && !canBite(activity.actor, targets[0])) {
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
  Hooks.on("preMoveToken", (...args) => { if (supported()) return blockResidence(...args); });
  Hooks.on("updateChatMessage", (message, changes) => {
    if (supported() && changes.flags?.[MODULE]?.vampireGrapple) {
      void runOnce(`${message.id}.vampire-grip`, () => applyGrip(message));
    }
  });
  const releaseBrokenGrips = scene => {
    if (supported()) void runOnce(`${scene?.id}.vampire-grips`, () => cleanGrips(scene));
  };
  Hooks.on("updateToken", token => releaseBrokenGrips(token.parent));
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
