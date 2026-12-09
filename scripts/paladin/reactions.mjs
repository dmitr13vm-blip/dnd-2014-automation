import { guardWithFeat } from "../feats/hits.mjs";
import { inheritedRollMode } from "../chat-mode.mjs";
import { tryBeastTail } from "../barbarian/path-combat.mjs";
import { resolveMonkMiss } from "../monk/strikes.mjs";
import { redirectMonkMiss } from "../monk/reactions.mjs";
import { measureWithin, toSceneDistance } from "../geometry.mjs";
import { reactionAvailable, reserveReaction } from "./combat.mjs";
import { chooseFor } from "./decisions.mjs";
import { activeToken, availableUses, escape, form, local, noTotalCover, paladinSaveDC, readDocument,
  runOnce, select, sendNotice, targetDescriptor, warn } from "./foundry.mjs";
import { payloadSource, sourcesInRange } from "./high-level.mjs";
import { activePower, canAct, lateFeature, lateRule } from "./progression.mjs";
import { isMeleeWeapon, legacyFeature, MODULE, paladinLevel } from "./rules.mjs";

const HANDLED = Symbol("paladinDamageHandled");
const SENTINEL = Symbol("undyingSentinel");
const RAW_DAMAGE = Symbol("paladinRawDamage");
const OFFERING = Symbol("paladinDamageOffer");

function hpOf(actor) {
  return actor.system.attributes?.hp;
}

function watchKey() {
  const combat = game.combats.active;
  return combat?.started ? `${combat.id}.${combat.round}.${combat.turn}` : `outside.${Math.floor(game.time.worldTime / 6)}`;
}

function canSee(source, target) {
  return noTotalCover(source, target) && !source.actor.statuses.has("blinded") && !target.actor.statuses.has("invisible");
}

function counterWeapons(source, target, meleeOnly) {
  if (!source || !target || source.parent !== target.parent || !noTotalCover(source, target)) return [];
  return source.actor.itemTypes.weapon.flatMap(item => {
    if (!item.system.equipped || !item.system.quantity || (meleeOnly && !isMeleeWeapon(item))) return [];
    const range = item.system.range;
    const reach = isMeleeWeapon(item) ? (range?.reach || 5) : (range?.long ?? range?.value);
    const feet = range?.units === "m" ? reach / 0.3 : reach;
    if (!feet || !measureWithin(source, target, feet)) return [];
    return [...item.system.activities].filter(activity => activity.type === "attack");
  });
}

export async function rollCounter(actor, activityUuid, targetUuid) {
  const activity = readDocument(activityUuid);
  const target = readDocument(targetUuid);
  if (!actor.isOwner || !activity || activity.actor?.uuid !== actor.uuid || !target?.actor
    || !counterWeapons(activeToken(actor), target, false).includes(activity)) return;
  await activity.rollAttack({ target: target.actor.system.attributes.ac.value }, {}, { data: {
    system: { targets: [targetDescriptor(target)] }, flags: { [MODULE]: { paladinCounter: true } }
  } });
}

async function counter(source, attacker, action) {
  const choices = counterWeapons(source, attacker, action === "soul-of-vengeance");
  if (!choices.length) return;
  await chooseFor(source.actor, action, { target: attacker.name, token: attacker.uuid }, {
    reaction: action === "soul-of-vengeance",
    choices: choices.map(activity => ({ id: activity.uuid, name: activity.item.name }))
  });
}

async function moveAfterOpportunity(source) {
  if (!source || source.parent !== canvas?.scene || !source.isOwner || !canvas.stage) return;
  const movement = source.actor.system.attributes.movement;
  const speed = Number(movement.speeds.walk);
  if (!speed) return;
  const scale = movement.units === "m" ? speed / 0.3 : speed;
  if (!await chooseFor(source.actor, "relentless-avenger", { distance: Math.floor(speed / 2) })) return;
  ui.notifications.info(local("ClickRelentlessDestination"));
  const point = await new Promise(resolve => {
    const pick = event => {
      clearTimeout(timer);
      resolve(event.getLocalPosition(canvas.tokens));
    };
    const timer = setTimeout(() => {
      canvas.stage.off("pointerdown", pick);
      resolve(null);
    }, 30000);
    canvas.stage.once("pointerdown", pick);
  });
  if (!point) return;
  const size = source.getSize();
  const destination = source.getSnappedPosition({ x: point.x - size.width / 2, y: point.y - size.height / 2,
    elevation: source.elevation });
  const a = { x: source.x, y: source.y, elevation: source.elevation };
  const b = { ...destination, elevation: source.elevation };
  if (source.parent.grid.measurePath([a, b]).distance > toSceneDistance(source.parent.grid, scale / 2)) {
    return warn("RelentlessOutOfRange");
  }
  await source.move(b);
}

export async function opportunityAttack(actor) {
  const source = activeToken(actor);
  if (!source) return warn("SelectPaladin");
  const targets = [...game.user.targets].map(token => token.document ?? token);
  if (targets.length !== 1) return warn("OneWeaponTarget");
  const [target] = targets;
  const attacks = counterWeapons(source, target, true);
  if (!attacks.length) return warn("NoWeapon");
  const choice = await form(local("Late.relentless-avenger"), select("attack", local("Weapon"),
    attacks.map(activity => [activity.uuid, activity.item.name])));
  const attack = attacks.find(activity => activity.uuid === choice?.get("attack"));
  if (!attack || !await reserveReaction(source)) return;
  await attack.rollAttack({ target: target.actor.system.attributes.ac.value }, {}, {
    data: { system: { targets: [targetDescriptor(target)] }, flags: { [MODULE]: { paladinOpportunity: true } } }
  });
}

export async function adjustAttack(attack, activity) {
  if (!activity?.actor || !attack.isContentVisible || attack.getFlag(MODULE, "paladinAttackResolution")) return;
  const actor = activity.actor;
  const source = activeToken(actor);
  const records = attack.system.evaluatedTargets ?? [];
  if (!records.length || !source) return;
  const total = attack.rolls[0]?.total;
  const critical = attack.rolls[0]?.isCritical;
  const hits = [], misses = [];
  hits.push(...await resolveMonkMiss(attack, activity, records, total));
  if (attack.getFlag(MODULE, "monkReplacedAttack")) return;
  await redirectMonkMiss(attack, activity, records.filter(record => !hits.includes(record.token)));
  const legend = activePower(actor, "living-legend");
  if (legend && activity.item.type === "weapon" && game.combats.active?.combatant?.actor?.uuid === actor.uuid
    && actor.getFlag(MODULE, "livingLegendHit") !== watchKey()) {
    const missed = records.filter(record => record.isMiss && record.ac !== null);
    if (missed.length) {
      const chosen = await chooseFor(actor, "living-legend", { target: missed[0].name }, {
        choices: missed.map(record => ({ id: record.token, name: record.name }))
      });
      if (chosen) {
        hits.push(chosen);
        await actor.setFlag(MODULE, "livingLegendHit", watchKey());
      }
    }
  }

  for (const record of records) {
    if (record.isMiss && !hits.includes(record.token)) continue;
    const target = readDocument(record.token);
    if (!target?.actor || target.parent !== source.parent || !noTotalCover(source, target)) continue;
    if (!critical && !hits.includes(record.token)) {
      if (await guardWithFeat(attack, activity, source, target, record) || await tryBeastTail(attack, target, source, record)) {
        misses.push(record.token);
        continue;
      }
      const defenders = sourcesInRange(target, owner => lateRule(owner, "glorious-defense", "radius"),
        token => lateFeature(token.actor, "glorious-defense")
        && canAct(token.actor) && canSee(token, target) && reactionAvailable(token)
        && availableUses(lateFeature(token.actor, "glorious-defense")));
      for (const defender of defenders) {
        const bonus = Math.max(1, defender.actor.system.abilities.cha.mod);
        const guard = await chooseFor(defender.actor, "glorious-defense", { target: target.name, bonus }, {
          spend: "glorious-defense", reaction: true
        });
        if (!guard) continue;
        if (total < record.ac + bonus) {
          misses.push(record.token);
          void counter(defender, source, "glorious-counter").catch(error => Hooks.onError(MODULE, error, { log: "error" }));
        }
        break;
      }
    }
    if (misses.includes(record.token)) continue;

    if (lateFeature(target.actor, "scornful-rebuke") && canAct(target.actor) && actor.isOwner) {
      await actor.applyDamage([{ type: "psychic", value: Math.max(1, target.actor.system.abilities.cha.mod) }], { isDelta: true });
    }
  }

  if (hits.length || misses.length) {
    await attack.setFlag(MODULE, "paladinAttackResolution", { hits, misses });
  }
  if (lateFeature(actor, "relentless-avenger") && attack.getFlag(MODULE, "paladinOpportunity")
    && records.some(record => !record.isMiss && !misses.includes(record.token))) {
    void runOnce(`${actor.uuid}.relentless-move`, () => moveAfterOpportunity(source));
  }
}

function offeredProtection(source, target) {
  const actor = source.actor;
  const divine = "divine-allegiance";
  if (lateFeature(actor, divine) && measureWithin(source, target, lateRule(actor, divine, "radius"))) return divine;
  const guardian = "aura-of-the-guardian";
  const size = paladinLevel(actor) >= 18 ? "greaterRadius" : "radius";
  if (lateFeature(actor, guardian) && measureWithin(source, target, lateRule(actor, guardian, size))) return guardian;
}

function coveringPaladins(actor) {
  const token = activeToken(actor);
  if (!token?.parent) return [];
  return [...token.parent.tokens].flatMap(source => {
    if (source === token || !canAct(source.actor) || !reactionAvailable(source)) return [];
    const feature = offeredProtection(source, token);
    return feature ? [{ source, feature }] : [];
  });
}

function couldStayStanding(actor, amount) {
  const hp = hpOf(actor);
  const item = lateFeature(actor, "undying-sentinel");
  return hp?.value > 0 && item && availableUses(item) && amount >= hp.value + hp.temp
    && amount < hp.value + hp.temp + (hp.effectiveMax ?? hp.max);
}

export async function applyDamageWithChoices(actor, damages, options={}) {
  if (options[HANDLED] || options.ignore === true || options.dlaRedemptionReturn) return actor.applyDamage(damages, options);
  const guards = coveringPaladins(actor);
  const sentinel = lateFeature(actor, "undying-sentinel");
  if (!guards.length && !sentinel) return actor.applyDamage(damages, { ...options, [HANDLED]: true });
  const amount = actor.calculateDamage(damages, { ...options, [HANDLED]: true })?.amount ?? 0;
  if (amount > 0) {
    for (const { source: guard, feature } of guards) {
      const chosen = await chooseFor(guard.actor, feature, { target: actor.name, amount }, { reaction: true });
      if (!chosen) continue;
      await guard.actor.applyDamage(amount, { ignore: true, isDelta: true, [HANDLED]: true });
      return actor.applyDamage([{ type: "untyped", value: 0 }], { ...options, [HANDLED]: true });
    }
    if (couldStayStanding(actor, amount) && await chooseFor(actor, "undying-sentinel", { amount },
      { spend: "undying-sentinel" })) {
      return actor.applyDamage(damages, { ...options, [HANDLED]: true, [SENTINEL]: true });
    }
  }
  return actor.applyDamage(damages, { ...options, [HANDLED]: true });
}

function manualDamageChoices(actor, amount, changes, options) {
  if (options[SENTINEL]) {
    changes["system.attributes.hp.value"] = Math.max(1, changes["system.attributes.hp.value"]);
  }
  if (options[HANDLED] || options.ignore === true || options.dlaRedemptionReturn || amount <= 0
    || !options[RAW_DAMAGE] || (!couldStayStanding(actor, amount) && !coveringPaladins(actor).length)) return;
  if (!options[OFFERING]) {
    options[OFFERING] = true;
    void runOnce(`${actor.uuid}.manual-paladin-damage`, () => applyDamageWithChoices(actor, options[RAW_DAMAGE], options));
  }
  return false;
}

async function savingChoices(message) {
  if (!message.isContentVisible) return;
  const actor = message.getAssociatedActor();
  const roll = message.rolls[0];
  const dc = roll?.options.target;
  const ability = message.system.ability;
  if (!actor || !Number.isFinite(dc) || !ability) return;
  const actorToken = activeToken(actor);
  if (roll.total < dc && !message.getFlag(MODULE, "livingLegendReroll")
    && message.author?.id === game.user.id && activePower(actor, "living-legend")
    && await chooseFor(actor, "living-legend-save", { dc }, { reaction: true })) {
    const [replacement] = await actor.rollSavingThrow({ ability, target: dc }, {}, {
      rollMode: inheritedRollMode(message), data: { system: { origin: message.system.origin },
        flags: { [MODULE]: { livingLegendReroll: true } } }
    }) ?? [];
    if (replacement && message.isOwner) {
      await message.update({ rolls: [replacement.toJSON()] });
    }
  }
  if (roll.total < dc || !["int", "wis", "cha"].includes(ability) || !game.user.isActiveGM || !actorToken) return;
  const from = payloadSource(game.messages.get(message.system.origin));
  if (!from.actor?.isOwner || from.actor === actor) return;
  for (const watcher of sourcesInRange(actorToken, owner => lateRule(owner, "vigilant-rebuke", "radius"),
    token => lateFeature(token.actor, "vigilant-rebuke")
    && canSee(token, actorToken) && reactionAvailable(token))) {
    if (!await chooseFor(watcher.actor, "vigilant-rebuke", { target: from.actor.name }, { reaction: true })) continue;
    const mod = watcher.actor.system.abilities.cha.mod;
    const damage = await new Roll(lateRule(watcher.actor, "vigilant-rebuke", "damage"), { ...watcher.actor.getRollData(), mod }).evaluate();
    await from.actor.applyDamage([{ type: "force", value: Math.max(0, damage.total) }], { isDelta: true });
  }
}

async function mortalBanish(actor, amount, options) {
  const from = payloadSource(options.originatingMessage ?? options.origin);
  const source = from.actor;
  if (amount <= 0 || !source || source === actor || !from.activity || from.activity.type !== "attack"
    || !activePower(source, "mortal-bulwark")) return;
  const token = activeToken(actor);
  const key = `mortalBulwarkSave.${source.uuid.replaceAll(".", "_")}`;
  if (!token?.isOwner || actor.getFlag(MODULE, key) > game.time.worldTime) return;
  if (!await chooseFor(source, "mortal-bulwark", { target: actor.name })) return;
  const dc = paladinSaveDC(source);
  const [roll] = await actor.rollSavingThrow({ ability: "cha", target: dc }) ?? [];
  if (!roll) return;
  if (roll.total >= dc) {
    await actor.setFlag(MODULE, key, game.time.worldTime + 86400);
  } else if (await chooseFor(actor, "mortal-plane", { target: actor.name })) {
    await token.update({ hidden: true, [`flags.${MODULE}.banished`]: true });
  }
}

async function violentRebuke(victim, damage, options) {
  const { actor: attacker, activity, token } = payloadSource(options.originatingMessage ?? options.origin);
  if (!attacker?.isOwner || damage <= 0 || !token || activity?.type !== "attack") return;
  const candidates = sourcesInRange(token, 30, source => source.actor !== victim && source.actor !== attacker
    && canAct(source.actor) && reactionAvailable(source) && paladinLevel(source.actor) >= 3
    && source.actor.itemTypes.feat.some(item => item.getFlag(MODULE, "paladinChannel") === "rebuke-the-violent")
    && availableUses(legacyFeature(source.actor, "channel-divinity")));
  for (const source of candidates) {
    if (!await chooseFor(source.actor, "rebuke-the-violent", { target: attacker.name, amount: damage },
      { reaction: true, spend: "channel-divinity" })) continue;
    const dc = paladinSaveDC(source.actor);
    const [save] = await attacker.rollSavingThrow({ ability: "wis", target: dc }) ?? [];
    if (!save) continue;
    const amount = save.total >= dc ? Math.floor(damage / 2) : damage;
    if (amount) await attacker.applyDamage([{ type: "radiant", value: amount }], { isDelta: true });
  }
}

export function registerLateReactions(supported) {
  Hooks.on("dnd5e.preCalculateDamage", (_actor, damages, options) => {
    if (supported() && !options[HANDLED]) options[RAW_DAMAGE] = damages.map(part => ({ ...part }));
  });
  Hooks.on("dnd5e.preApplyDamage", (...args) => { if (supported()) return manualDamageChoices(...args); });
  Hooks.on("dnd5e.applyDamage", (actor, amount, options) => {
    if (!supported() || !actor.isOwner || amount <= 0) return;
    void runOnce(`${actor.uuid}.mortal-banish`, () => mortalBanish(actor, amount, options));
    if (game.user.isActiveGM) void runOnce(`${actor.uuid}.violent-rebuke`, () => violentRebuke(actor, amount, options));
  });
  Hooks.on("createChatMessage", message => {
    if (!supported()) return;
    if (message.type === "save") void runOnce(`${message.id}.paladin-save-choice`, () => savingChoices(message));
    if (message.type !== "attack" || !game.user.isActiveGM || !message.isContentVisible) return;
    const { token } = payloadSource(message);
    if (!token) return;
    const avengers = sourcesInRange(token, 30, source => lateFeature(source.actor, "soul-of-vengeance")
      && canAct(source.actor) && reactionAvailable(source)
      && source.actor.effects.some(effect => {
        const data = effect.getFlag(MODULE, "oath");
        return data?.key === "vow-of-enmity" && data.expires > game.time.worldTime && data.target === token.uuid;
      }));
    for (const source of avengers) void runOnce(`${message.id}.${source.uuid}.vengeance`, () =>
      counter(source, token, "soul-of-vengeance"));
  });
  Hooks.on("renderChatMessageHTML", (message, html) => {
    if (!supported() || !message.isContentVisible || !html?.querySelector) return;
    const record = message.getFlag(MODULE, "paladinAttackResolution");
    if (record?.hits.length || record?.misses.length) {
      const note = document.createElement("p");
      note.textContent = local(record.hits.length ? "LegendHit" : "GloriousMiss");
      (html.querySelector(".message-content") ?? html).append(note);
    }
  });
}
