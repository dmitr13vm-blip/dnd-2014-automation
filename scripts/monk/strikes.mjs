import { chooseValue } from "../barbarian/effects.mjs";
import { inheritedRollMode } from "../chat-mode.mjs";
import { escape, readDocument, runOnce } from "../paladin/foundry.mjs";
import { rollSpellSave } from "../paladin/spell-saves.mjs";
import { deal, shove, visibleAdjacent } from "./effects.mjs";
import { activeToken, effectOn, feature, flag, hasEffect, isOwnTurn, kensei, kiAvailable, kiCost, maDie, MODULE,
  monkEffects, monkLevel, monkRollData, monkRule, monkSave, monkText, optional, spendKi, statusChange, turnKey, unarmed, useMartialArts } from "./rules.mjs";

const DRAGON_TYPES = ["acid","cold","fire","lightning","poison"];
const flags = context => ({ [MODULE]: { monkAttack: context } });

export function recordMonkAttack(attack, activity) {
  const actor = activity?.actor;
  if (!feature(actor, "martial-arts") || !isOwnTurn(actor)) return;
  const context = attack.getFlag(MODULE, "monkAttack");
  const action = context?.activation ?? (attack.getFlag(MODULE, "paladinCounter") || attack.getFlag(MODULE, "paladinOpportunity") ? "reaction" : "action");
  if (action !== "action") return;
  const turn = turnKey(actor, attack.getAssociatedToken?.() ?? activeToken(actor));
  const old = actor.getFlag(MODULE, "monkAttackAction");
  const qualifies = useMartialArts(actor, activity.item);
  const solar = activity.item.system.identifier === "radiant-bolt";
  const record = { turn, martial: qualifies || (old?.turn === turn && old.martial), solar: solar || (old?.turn === turn && old.solar) };
  void runOnce(`${actor.uuid}.monk-attack-action`, async () => {
    await actor.setFlag(MODULE, "monkAttackAction", record);
    const parry = feature(actor, "path-of-the-kensei");
    if (!parry || !unarmed(activity.item) || !actor.itemTypes.weapon.some(item => item.system.equipped
      && item.system.type.value.endsWith("M") && kensei(actor, item))) return;
    await effectOn(actor, parry, "agile-parry", { phase: "start", seconds: 6,
      changes: [statusChange("system.attributes.ac.bonus", monkRule(parry, "ac"))] });
  });
}

function extraAttackAbilities(activity) {
  const { actor, item } = activity;
  if (!feature(actor, "martial-arts") || !item || activity.attack.ability === "none") return [];
  const key = item.system.identifier;
  if (key === "astral-arms-strike" && hasEffect(actor, "astral-arms")) return ["str", "dex"];
  if (key === "radiant-bolt" && feature(actor, "radiant-sun-bolt")) return ["dex"];
  const configured = activity.attack.ability;
  if (activity.attack.type.classification !== "weapon" || (configured && !["str", "dex"].includes(configured))) return [];
  return useMartialArts(actor, item) ? ["dex"] : [];
}

function attackAbilityOrder(actor, left, right) {
  return (actor.system.abilities[right]?.mod ?? 0) - (actor.system.abilities[left]?.mod ?? 0);
}

function wrapAttackGetter(prototype, field, wrap) {
  let base = prototype;
  while (base && !Object.hasOwn(base, field)) base = Object.getPrototypeOf(base);
  const getter = base && Object.getOwnPropertyDescriptor(base, field)?.get;
  if (getter) Object.defineProperty(prototype, field, { configurable: true, get() {
    return wrap(this, getter.call(this));
  } });
}

export function installMartialArts(Attack, supported) {
  const prototype = Attack?.prototype;
  if (!prototype) return;
  const extra = activity => supported() ? extraAttackAbilities(activity) : [];
  wrapAttackGetter(prototype, "availableAbilities", (activity, native) => {
    const additional = extra(activity);
    return additional.length ? new Set([...(native ?? []), ...additional]) : native;
  });
  wrapAttackGetter(prototype, "ability", (activity, native) => {
    if (activity.attack.ability || !extra(activity).length) return native;
    return [...activity.availableAbilities].sort((a, b) => attackAbilityOrder(activity.actor, a, b))[0] ?? native;
  });

  const getOptions = prototype._getAbilityOptions;
  prototype._getAbilityOptions = function (...args) {
    const options = getOptions.apply(this, args);
    const additional = extra(this);
    if (!additional.length) return options;
    const choices = new Map(options.map(option => [option.value, option]));
    for (const value of additional) if (!choices.has(value)) choices.set(value, {
      value, label: CONFIG.DND5E.abilities[value].label
    });
    return [...choices.values()].sort((a, b) => attackAbilityOrder(this.actor, a.value, b.value));
  };

  const rollAttack = prototype.rollAttack;
  prototype.rollAttack = function (config={}, dialog={}, message={}) {
    if (config.ability == null && !this.attack.ability && extra(this).length) {
      // The weapon may still remember a Strength roll from before it became a monk weapon.
      config = { ...config, ability: this.ability };
    }
    return rollAttack.call(this, config, dialog, message);
  };
}

export function martialDamage(process, roll) {
  const activity = process.subject;
  const { actor, item } = activity ?? {};
  if (!actor || !item || !roll.base || !feature(actor, "martial-arts")) return;
  const key = item.system.identifier;
  const special = ["astral-arms-strike","radiant-bolt","deflected-missile"].includes(key);
  if (special || useMartialArts(actor, item)) {
    const die = maDie(actor);
    const base = roll.parts[0];
    const existing = /^1d(\d+)\b/i.exec(base);
    if (existing && Number(existing[1]) < die) roll.parts[0] = base.replace(/^1d\d+/i, `1d${die}`);
    else if (unarmed(item) && /^1\s*\+\s*@mod$/.test(base)) roll.parts[0] = `1d${die} + @mod`;
    if (special && !roll.parts.some(part => part.includes("@mod"))) roll.parts.push("@mod");
  }
  const empowered = (unarmed(item) && feature(actor, "ki-empowered-strikes"))
    || (kensei(actor, item) && feature(actor, "one-with-the-blade"));
  if (empowered) roll.options.properties = [...new Set([...(roll.options.properties ?? []), "mgc"])];
  if (unarmed(item) && hasEffect(actor, "fire-fangs") && key !== "astral-arms-strike") {
    roll.options.type = "fire";
    roll.options.types = ["fire"];
  }
  if (process.dlaMonkDamageType && unarmed(item)) {
    roll.options.type = process.dlaMonkDamageType;
    roll.options.types = [process.dlaMonkDamageType];
  }
}

export function attackModifiers(config, _dialog, message) {
  const activity = config.subject;
  const actor = activity.actor;
  if (!actor) return;
  if (activity.item.system.identifier === "astral-arms-strike" && !hasEffect(actor, "astral-arms")) return false;
  const victims = (message.data?.system?.targets ?? []).map(row => readDocument(row.token));
  const source = activeToken(actor);
  const last = hasEffect(actor, "shadow-step");
  const monkMelee = activity.getActionType(config.attackMode)?.startsWith("m");
  const dodging = victims.length === 1 && hasEffect(victims[0]?.actor, "patient-defense") && source
    && !source.hidden && !source.actor.statuses.has("invisible") && visibleAdjacent(source, victims[0], Infinity)
    && !victims[0].actor.statuses.has("incapacitated") && !victims[0].actor.statuses.has("restrained");
  for (const roll of config.rolls ?? []) {
    if (last && monkMelee && flag(last).turn === turnKey(actor, source) && !flag(last).used) roll.options.advantage = true;
    if (dodging) roll.options.disadvantage = true;
  }
}

export function consumeShadowAdvantage(attack, activity) {
  const effect = hasEffect(activity?.actor, "shadow-step");
  if (effect?.isOwner && !flag(effect).used && activity.getActionType(attack.system.mode)?.startsWith("m")) {
    void effect.setFlag(MODULE, "monkEffect", { ...flag(effect), used: true });
  }
}

export async function resolveMonkMiss(attack, activity, records, total) {
  const actor = activity.actor;
  if (!feature(actor, "martial-arts") || attack.getFlag(MODULE, "monkReplacedAttack")) return [];
  const natural = attack.rolls[0]?.d20?.total ?? attack.rolls[0]?.dice?.[0]?.total;
  const misses = records.filter(record => record.isMiss && Number.isFinite(record.ac));
  if (!misses.length) return [];
  const context = attack.getFlag(MODULE, "monkAttack") ?? {};
  const turn = turnKey(actor);
  const accuracy = feature(actor, "unerring-accuracy");
  if (accuracy && !context.rerolled && !unarmed(activity.item) && useMartialArts(actor, activity.item)
    && isOwnTurn(actor) && actor.getFlag(MODULE, "monkAccuracyTurn") !== turn && await optional(accuracy, "RerollMiss")) {
    await attack.setFlag(MODULE, "monkReplacedAttack", true);
    const result = await activity.rollAttack({ ability: attack.system.ability, attackMode: attack.system.mode },
      {}, { rollMode: inheritedRollMode(attack), data: { system: { targets: attack.system.targets },
        flags: flags({ ...context, rerolled: true }) } });
    if (result?.length) await actor.setFlag(MODULE, "monkAccuracyTurn", turn);
    else await attack.unsetFlag(MODULE, "monkReplacedAttack");
    if (result?.length) return [];
  }
  const focus = feature(actor, "focused-aim");
  const pool = Math.min(monkRule(focus, "maxKi", 3), kiAvailable(actor));
  const bonus = monkRule(focus, "bonus", 2);
  if (!focus || !pool || natural === 1) return [];
  const amount = Number(await chooseValue(focus.name, Array.from({ length: pool }, (_, i) =>
    [String(i+1), monkText("FocusChoice", { cost:i+1, bonus:bonus*(i+1), total:total+bonus*(i+1) })])));
  if (!amount || !await spendKi(actor, amount, context.activation ?? "action")) return [];
  const hits = misses.filter(row => total + bonus*amount >= row.ac).map(row => row.token);
  await attack.setFlag(MODULE, "monkFocus", { amount, total: total + bonus*amount });
  return hits;
}

function rider(formula, type, properties=[], data={}) {
  return { parts: [formula], data, options: { type, types: [type], properties } };
}

export async function monkRiders(attack, activity, targets, untargeted) {
  const { actor, item } = activity;
  if (!feature(actor, "martial-arts") || (!targets.length && !untargeted)) return { rolls: [] };
  const context = attack.getFlag(MODULE, "monkAttack") ?? {};
  const turn = turnKey(actor);
  const rollData = monkRollData(actor);
  const isUnarmed = unarmed(item);
  const astral = item.system.identifier === "astral-arms-strike" && hasEffect(actor, "astral-arms");
  const magic = feature(actor, "ki-empowered-strikes") ? ["mgc"] : [];
  const rolls = [];
  let baseType = hasEffect(actor, "fire-fangs") && isUnarmed ? "fire" : item.system.damage?.base?.types?.first?.()
    ?? [...(item.system.damage?.base?.types ?? [])][0] ?? "bludgeoning";
  let replace;
  const dragon = feature(actor, "draconic-disciple");
  if (dragon && isUnarmed) {
    replace = await chooseValue(dragon.name, [[baseType, monkText("KeepDamage")],
      ...DRAGON_TYPES.filter(type => type !== baseType).map(type => [type, CONFIG.DND5E.damageTypes[type].label])]);
    if (replace) baseType = replace;
  }
  const keys = [];
  let charge = 0;
  let events = [];
  const eligible = key => actor.getFlag(MODULE, `monkOnce.${key}`) !== turn;
  const available = cost => kiAvailable(actor) >= charge + cost;
  const fangs = isUnarmed && feature(actor, "fangs-of-the-fire-snake");
  const fangsCost = monkRule(fangs, "extraCost", 1);
  if (fangs && hasEffect(actor, "fire-fangs") && available(fangsCost) && await optional(fangs, "ExtraFire")) {
    rolls.push(rider(monkRule(fangs,"damage"), monkRule(fangs,"damageType"), magic, rollData));
    charge += fangsCost;
  }
  if (kensei(actor, item) && activity.getActionType(attack.system.mode) === "rwak" && hasEffect(actor, "kensei-shot")) {
    rolls.push(rider(monkRule(feature(actor,"path-of-the-kensei"),"damage","1d4"), baseType, [], rollData));
  }
  const blade = feature(actor, "one-with-the-blade");
  const bladeCost = kiCost(blade, 1);
  if (blade && kensei(actor, item) && eligible("deft") && available(bladeCost) && await optional(blade, "Deft")) {
    rolls.push(rider(monkRule(blade,"damage"), baseType, ["mgc"], rollData));
    keys.push("deft");
    charge += bladeCost;
  }
  const body = feature(actor, "body-of-astral-self");
  if (astral && isOwnTurn(actor) && hasEffect(actor, "astral-visage") && body && eligible("astralBody")) {
    rolls.push(rider(monkRule(body,"damage"), monkRule(body,"damageType"), magic, rollData));
    keys.push("astralBody");
  }
  const harm = feature(actor, "hand-of-harm");
  const free = context.flurry && feature(actor, "flurry-of-healing-and-harm");
  const harmCost = kiCost(harm, 1);
  if (harm && isUnarmed && eligible("harm") && (free || available(harmCost)) && await optional(harm, "Harm")) {
    rolls.push(rider(monkRule(harm,"damage"), monkRule(harm,"damageType"), magic, rollData));
    keys.push("harm");
    if (!free) charge += harmCost;
    if (feature(actor, "physicians-touch") && targets[0]) events.push({ key: "mercy-poison", token: targets[0].token });
  }
  return { rolls, replace, async commit() {
    if (charge) await spendKi(actor, charge, context.activation ?? "action");
    if (keys.length) await actor.update(Object.fromEntries(keys.map(key => [`flags.${MODULE}.monkOnce.${key}`, turn])));
    if (events.length) await requestEffects(attack, events);
  } };
}

async function requestEffects(attack, events) {
  const old = attack.getFlag(MODULE, "monkHitEffects") ?? [];
  await attack.setFlag(MODULE, "monkHitEffects", [...old, ...events]);
}

export async function handleMonkHit(attack, activity, targets) {
  const actor = activity.actor;
  if (!targets.length || !feature(actor, "martial-arts")) return;
  const target = targets[0];
  const context = attack.getFlag(MODULE, "monkAttack") ?? {};
  const key = { token: target.token };
  const events = [];
  const stun = feature(actor, "stunning-strike");
  if (stun && activity.getActionType(attack.system.mode) === "mwak" && kiAvailable(actor)>=kiCost(stun)
    && await optional(stun, "StunTarget", { target: target.name }) && await spendKi(actor, kiCost(stun), context.activation ?? "action")) {
    events.push({ ...key, key: "stun" });
  }
  const palm = feature(actor, "quivering-palm");
  if (palm && unarmed(activity.item) && kiAvailable(actor)>=kiCost(palm) && await optional(palm, "MarkPalm", { target: target.name })
    && await spendKi(actor, kiCost(palm), context.activation ?? "action")) events.push({ ...key, key: "palm" });
  const technique = feature(actor, "open-hand-technique");
  if (technique && context.flurry) {
    const selected = await chooseValue(technique.name, ["prone","push","no-reactions"].map(key => [key, monkText(`OpenHand.${key}`)]));
    if (selected) events.push({ ...key, key: selected });
  }
  if (events.length) await requestEffects(attack, events);
  if (game.users.activeGM?.id === game.user.id || !game.users.activeGM) await processHitEffects(attack);
}

const recognized = new Map([["stun","stunning-strike"],["palm","quivering-palm"],["mercy-poison","physicians-touch"],
  ["prone","open-hand-technique"],["push","open-hand-technique"],["no-reactions","open-hand-technique"]]);

async function processHitEffects(attack) {
  const activity = attack.getAssociatedActivity();
  const actor = activity?.actor;
  const source = attack.getAssociatedToken() ?? activeToken(actor);
  if (!actor || !source || !actor.testUserPermission(attack.author,"OWNER")) return;
  const valid = new Set((attack.system.evaluatedTargets ?? []).filter(row =>
    !attack.getFlag(MODULE,"paladinAttackResolution")?.misses.includes(row.token)
    && (!row.isMiss || attack.getFlag(MODULE,"paladinAttackResolution")?.hits.includes(row.token))).map(row => row.token));
  const todo = attack.getFlag(MODULE, "monkHitEffects");
  for (const { key, token } of todo ?? []) {
    if (!valid.has(token) || attack.getFlag(MODULE, `monkResolved.${key}`)) continue;
    const target = readDocument(token);
    const item = feature(actor, recognized.get(key));
    if (!item || !target?.actor?.isOwner || target.parent !== source.parent) continue;
    await attack.setFlag(MODULE, `monkResolved.${key}`, true);
    if (key === "palm") {
      const old = readDocument(actor.getFlag(MODULE, "monkPalm"));
      const prior = monkEffects(old?.actor, "quivering-palm").find(effect => flag(effect).source === actor.uuid);
      if (prior) await prior.delete();
      const mark = await effectOn(target.actor,item,"quivering-palm",{seconds:86400*monkLevel(actor),fields:{token}});
      if (mark) await actor.setFlag(MODULE, "monkPalm", target.uuid);
    } else if (key === "stun" || key === "prone" || key === "push") {
      const { ability, dc } = monkSave(item, key==="stun" ? "con" : key==="prone" ? "dex" : "str",
        { abilityField: key==="stun" ? "saveAbility" : `${key}Ability` });
      const save = await rollSpellSave(target, { ability, dc, origin:attack, ruleDocument:item });
      if (!save || save.total >= dc) continue;
      if (key === "push") await shove(source, target, monkRule(item,"distance"), false, item.name);
      else {
        const status = key==="stun" ? "stunned" : "prone";
        if (!target.actor.system.traits.ci.value.has(status)) {
          if (key === "stun") await effectOn(target.actor,item,"stunning-strike",{statuses:[status],phase:"nextEnd",seconds:12});
          else await target.actor.toggleStatusEffect(status,{active:true});
        }
      }
    } else if (key === "mercy-poison") {
      if (!target.actor.system.traits.ci.value.has("poisoned")) await effectOn(target.actor,item,key,{statuses:["poisoned"],phase:"nextEnd",seconds:12});
    } else await effectOn(target.actor,item,"open-hand-reactions",{statuses:["noReactions"],phase:"nextEnd",seconds:12});
  }
}

export function registerStrikes(supported) {
  Hooks.on("dnd5e.preRollAttackV2", (...args) => { if (supported()) return attackModifiers(...args); });
  Hooks.on("dnd5e.postBuildDamageRollConfig", (...args) => { if (supported()) martialDamage(...args); });
  Hooks.on("dnd5e.postRollAttack", (rolls,{subject}) => {
    const attack = rolls[0]?.parent;
    if (!supported() || !attack || attack.author?.id !== game.user.id) return;
    recordMonkAttack(attack, subject);
    consumeShadowAdvantage(attack, subject);
  });
  Hooks.on("updateChatMessage", (attack, changes) => {
    const update = changes.flags?.[MODULE]?.monkHitEffects ?? changes[`flags.${MODULE}.monkHitEffects`];
    if (supported() && attack.type === "attack" && update && game.user.isActiveGM) {
      void runOnce(`${attack.id}.monk-hit-effects`, () => processHitEffects(attack));
    }
  });
}
