import { requirementMode } from "../rule-config.mjs";
import { measureWithin } from "../geometry.mjs";
import { activeToken, availableUses, escape, form, noTotalCover, readDocument, sendNotice, spendUses } from "../paladin/foundry.mjs";
import { MODULE } from "../paladin/rules.mjs";
import { rollSpellSave } from "../paladin/spell-saves.mjs";
import { chooseFor } from "../paladin/decisions.mjs";
import {
  barbarianSave, chooseTarget, chooseTargets, chooseValue, damageRoll, featRollMark, planMovement, rollMelee, targetsFor, temporaryHP
} from "./effects.mjs";
import { lastFailedSave } from "./combat.mjs";
import { addFeature, grantRitual } from "./progression.mjs";
import { attainedRageState } from "./rage.mjs";
import {
  add, barbarianLevel, feature, hasHeavyArmor, override, rageEffect, rageState, rule,
  saveDC, setting, statusEffect, turnKey
} from "./rules.mjs";

const ENVIRONMENTS = ["desert", "sea", "tundra"];
const ELEMENTS = ["acid", "cold", "fire", "lightning", "thunder"];
const STORM_TYPE = { desert: "fire", sea: "lightning", tundra: "cold" };
const FORM = "barbarianForm";
const SIZES = ["tiny", "sm", "med", "lg", "huge", "grg"];
const marks = ["barbarianAncestors", "barbarianPresence", "barbarianStormSlow", "barbarianIntimidation", "barbarianHunt", "barbarianWildBlind"];

function options(group, values) {
  return values.map(value => [value, setting(`${group}.${value}`)]);
}

function damageTypes(values) {
  return values.map(type => [type, CONFIG.DND5E.damageTypes[type].label]);
}

function heldWeapons(actor, { melee=false }={}) {
  return actor.itemTypes.weapon.filter(item => item.system.equipped
    && (!melee || item.system.activities.some(activity => activity.type === "attack" && activity.getActionType() === "mwak")));
}

async function ask(item, label) {
  return !!await form(item.name, `<p>${escape(setting(label))}</p>`, { modal: true });
}

function notify(actor, key, data) {
  return sendNotice(actor, `<p>${escape(setting(key, data))}</p>`);
}

export async function chooseWeaponAttack(item, token, identity, extra={}) {
  const weapons = heldWeapons(item.actor, { melee: extra.dlaMelee === true })
    .filter(weapon => identity ? weapon.system.identifier === identity : weapon.system.identifier !== "armor-spikes");
  const values = weapons.flatMap(weapon => weapon.system.activities.filter(activity => activity.type === "attack"
    && (!extra.dlaMelee || activity.getActionType() === "mwak")));
  if (!values.length) return;
  const choice = values.length === 1 ? values[0].uuid
    : await chooseValue(item.name, values.map(activity => [activity.uuid, activity.item.name]));
  const activity = values.find(row => row.uuid === choice);
  return activity && rollMelee(item, activity, token, extra);
}

async function setPathEffect(actor, item, key, value, changes) {
  const effect = actor.effects.find(active => active.getFlag(MODULE, key));
  const data = statusEffect(item.name, item.img, key, { value }, { changes });
  data.origin = item.uuid;
  if (effect) await effect.update({ name: data.name, "system.changes": changes, [`flags.${MODULE}.${key}`]: { value } });
  else await actor.createEmbeddedDocuments("ActiveEffect", [data]);
}

async function setEnvironment(actor) {
  const item = feature(actor, "storm-aura");
  if (!item) return;
  const level = barbarianLevel(actor);
  const old = actor.getFlag(MODULE, "stormEnvironment");
  if (old?.level === level && old.key) return old.key;
  const key = await chooseValue(item.name, options("Environment", ENVIRONMENTS)) ?? old?.key;
  if (!key) return;
  if (key !== old?.key || level !== old.level) await actor.setFlag(MODULE, "stormEnvironment", { key, level });
  await syncStormSoul(actor, key);
  return key;
}

async function syncStormSoul(actor, key) {
  const soul = feature(actor, "storm-soul");
  if (!soul || !key) return;
  const changes = [add("system.traits.dr.value", STORM_TYPE[key])];
  if (key === "sea") changes.push({ key: "system.attributes.movement.swim", type: "upgrade", value: 30 });
  await setPathEffect(actor, soul, "barbarianStormSoul", key, changes);
}

export async function bestialSoul(actor) {
  const item = feature(actor, "bestial-soul");
  if (!item) return;
  const mode = await chooseValue(item.name, options("Adaptation", ["climb", "swim", "jump"]));
  if (!mode) return;
  const changes = mode === "jump" ? [] : [override(`system.attributes.movement.${mode}`, "@attributes.movement.walk")];
  await setPathEffect(actor, item, "barbarianBestial", mode, changes);
  await actor.setFlag(MODULE, "barbarianAdaptation", mode);
}

async function divineFury(actor) {
  const item = feature(actor, "divine-fury");
  if (!item || actor.getFlag(MODULE, "barbarianRadiance")) return;
  const type = await chooseValue(item.name, damageTypes(["radiant", "necrotic"]));
  if (type) await actor.setFlag(MODULE, "barbarianRadiance", type);
}

async function giantPower(actor) {
  const item = feature(actor, "giant-power");
  if (!item || actor.getFlag(MODULE, "barbarianGiantPower")) return;
  const spoken = actor.system.traits.languages.value;
  const language = spoken.has("giant") ? await chooseValue(item.name, Object.entries(CONFIG.DND5E.languages)
    .flatMap(([key, data]) => data.children ? Object.entries(data.children) : [[key, data]])
    .filter(([key]) => !spoken.has(key)).map(([key, data]) => [key, data.label ?? data])) : "giant";
  const cantrip = await chooseValue(item.name, options("Cantrip", ["druidcraft", "thaumaturgy"]));
  if (!cantrip) return;
  if (language) await actor.update({ "system.traits.languages.value": [...spoken, language] });
  await grantRitual(actor, cantrip);
  await actor.setFlag(MODULE, "barbarianGiantPower", { language, cantrip });
}

export async function chooseDevelopment(actor) {
  await divineFury(actor);
  await giantPower(actor);
  await setEnvironment(actor);
  if (feature(actor, "bestial-soul") && !actor.getFlag(MODULE, "barbarianAdaptation")) await bestialSoul(actor);
}

async function grow(actor) {
  const item = feature(actor, "giant-havoc");
  if (!item || SIZES.indexOf(actor.system.traits.size) >= SIZES.indexOf("huge")) return;
  const maximum = feature(actor, "demiurgic-colossus");
  const values = maximum ? ["keep", "lg", "huge"] : ["keep", "lg"];
  const allowed = values.filter(size => size === "keep" || SIZES.indexOf(size) > SIZES.indexOf(actor.system.traits.size));
  const size = await chooseValue(item.name, options("GiantSize", allowed));
  return size !== "keep" ? size : undefined;
}

async function chooseCleaver(actor) {
  const item = feature(actor, "elemental-cleaver");
  if (!item) return {};
  const weapon = await chooseValue(item.name, heldWeapons(actor).map(item => [item.id, item.name]));
  if (!weapon) return {};
  const element = await chooseValue(item.name, damageTypes(ELEMENTS));
  return element ? { weapon, element } : {};
}

export async function configurePath(actor, state) {
  const frenzy = feature(actor, "frenzy");
  if (frenzy && await ask(frenzy, "FrenzyPrompt")) state.frenzy = true;
  const beast = feature(actor, "form-of-the-beast");
  if (beast) state.form = await chooseValue(beast.name, options("Form", ["bite", "claws", "tail"])) ?? "claws";
  if (feature(actor, "storm-aura")) state.environment = (await setEnvironment(actor)) ?? "desert";
  if (feature(actor, "divine-fury")) {
    await divineFury(actor);
    state.divine = actor.getFlag(MODULE, "barbarianRadiance");
  }
  state.size = await grow(actor);
  Object.assign(state, await chooseCleaver(actor));
  return state;
}

export async function enchantThrown(weapon, item, state, { light=false }={}) {
  if (!weapon?.isOwner) return;
  const current = weapon.effects.find(effect => effect.getFlag(MODULE, "barbarianInfusion"));
  if (current) await current.delete();
  const data = statusEffect(item.name, item.img, "barbarianInfusion", state.id, { changes: [
    add("system.properties", "thr"), add("system.properties", "ret"),
    override("system.range.value", 20), override("system.range.long", 60),
    ...(light ? [add("system.properties", "lgt")] : [])
  ] });
  data.type = "enchantment";
  data.origin = item.uuid;
  await weapon.createEmbeddedDocuments("ActiveEffect", [data]);
}

async function enlargeReach(actor, state) {
  const giant = feature(actor, "giant-havoc");
  if (!giant) return;
  const reach = feature(actor, "demiurgic-colossus") ? 10 : 5;
  for (const weapon of heldWeapons(actor, { melee: true })) {
    const base = weapon.system.range.reach || (weapon.system.properties.has("rch") ? 10 : 5);
    const data = statusEffect(giant.name, giant.img, "barbarianGiantReach", state.id,
      { changes: [override("system.range.reach", Number(base) + reach)] });
    data.type = "enchantment";
    data.origin = giant.uuid;
    await weapon.createEmbeddedDocuments("ActiveEffect", [data]);
  }
}

async function callHunt(item) {
  const actor = item.actor;
  const source = activeToken(actor);
  const rage = rageEffect(actor);
  const state = rageState(actor);
  if (!source || !state || rage.getFlag(MODULE, "huntOffered") || !availableUses(item)) return;
  await rage.setFlag(MODULE, "huntOffered", true);
  const cap = Math.max(1, actor.system.abilities.con.mod);
  const choices = await chooseTargets(item, targetsFor(actor, 30, token => token !== source), cap);
  const willing = [];
  for (const token of choices) {
    if (await chooseFor(token.actor, "barbarian-hunt-consent", { caster: actor.name, target: token.name })) willing.push(token);
  }
  if (!willing.length || !await spendUses(item, 1)) return;
  await temporaryHP(actor, willing.length * rule(item, "barbarian-paths", "huntTemp", 5));
  for (const token of willing) if (token.actor.isOwner) {
    await featRollMark(item, token, "barbarianHunt", { rage: state.id }, [], [], Math.max(1, state.expires - game.time.worldTime));
  }
}

export async function activatePath(actor, state, wildSurge) {
  const token = activeToken(actor);
  if (state.form) {
    const weapon = await addFeature(actor, `beast-${state.form}`, { [FORM]: state.id });
    if (weapon && feature(actor, "bestial-soul")) await weapon.update({ "system.properties": [...weapon.system.properties, "mgc"] });
  }
  if (state.weapon) await enchantThrown(actor.items.get(state.weapon), feature(actor, "elemental-cleaver"), state);
  await enlargeReach(actor, state);
  if (state.environment && token) await stormPulse(feature(actor, "storm-aura"), state.environment);
  const hunt = feature(actor, "call-the-hunt");
  if (hunt) await callHunt(hunt);
  if (feature(actor, "wild-surge")) await wildSurge(actor);
  const pounce = feature(actor, "instinctive-pounce");
  if (token && pounce && await ask(pounce, "PouncePrompt")) await planMovement(token, actor.system.attributes.movement.walk / 2);
}

export async function syncSpikes(actor) {
  const path = feature(actor, "battlerager-armor");
  const wielding = path && actor.itemTypes.equipment?.some(item => item.system.equipped && item.system.identifier === "spiked-armor");
  const spikes = actor.itemTypes.weapon.find(item => item.getFlag(MODULE, "barbarianSpikes"));
  if (wielding && !spikes) await addFeature(actor, "armor-spikes", { barbarianSpikes: true });
  if (!wielding && spikes) await spikes.delete();
}

export async function cleanPath(actor, state) {
  const items = actor.itemTypes.weapon.filter(item => item.getFlag(MODULE, FORM) === state.id);
  if (items.length) await actor.deleteEmbeddedDocuments("Item", items.map(item => item.id));
  for (const item of actor.itemTypes.weapon) {
    const effects = item.effects.filter(effect => ["barbarianInfusion", "barbarianGiantReach"]
      .some(key => effect.getFlag(MODULE, key) === state.id));
    if (effects.length) await item.deleteEmbeddedDocuments("ActiveEffect", effects.map(effect => effect.id));
  }
  if (actor.getFlag(MODULE, "barbarianTemp") === state.id) {
    await actor.update({ "system.attributes.hp.temp": 0, [`flags.${MODULE}.-=barbarianTemp`]: null }, { dlaBarbarianTemp: true });
  }
}

function nearbyStorm(actor) {
  const item = feature(actor, "storm-aura");
  return targetsFor(actor, rule(item, "barbarian-paths", "stormRadius", 10));
}

export function stormScaling(level, field) {
  if (field === "sea") return level >= 20 ? 4 : level >= 15 ? 3 : level >= 10 ? 2 : 1;
  return level >= 20 ? 6 : level >= 15 ? 5 : level >= 10 ? 4 : level >= 5 ? 3 : 2;
}

export async function stormPulse(item, key) {
  if (!item) return;
  const actor = item.actor;
  const state = rageState(actor);
  const source = activeToken(actor);
  if (!state || !source) return;
  const level = barbarianLevel(actor);
  const all = nearbyStorm(actor);
  const others = all.filter(t => t !== source);
  const selected = key !== "desert" && (key === "tundra"
    ? await chooseTargets(item, all, all.length) : [await chooseTarget(item, rule(item, "barbarian-paths", "stormRadius", 10), t => t !== source)].filter(Boolean));
  if (key === "desert") {
    for (const token of others) if (token.actor.isOwner) await damageRoll(item, token, String(stormScaling(level)), "fire", { group: "storm-desert" });
  } else if (key === "tundra") {
    for (const target of selected) await temporaryHP(target.actor, stormScaling(level));
  } else if (selected[0]?.actor.isOwner) {
    await damageRoll(item, selected[0], `${stormScaling(level, "sea")}d6`, "lightning", { save: "dex", half: true, group: "storm-sea" });
  }
  if (feature(actor, "shielding-storm")) {
    const guards = await chooseTargets(feature(actor, "shielding-storm"), others, others.length);
    await attainedRageState(actor, { stormGuards: guards.map(t => t.uuid) });
  }
  const raging = key === "tundra" && feature(actor, "raging-storm");
  if (raging) {
    const target = await chooseTarget(raging, rule(item, "barbarian-paths", "stormRadius", 10), token => token !== source);
    if (!target?.actor.isOwner) return;
    const { ability, dc } = barbarianSave(raging, "str", { group: "storm-tundra" });
    const save = await rollSpellSave(target, { ability, dc, ruleDocument: raging });
    if (save && save.total < dc) {
      await featRollMark(raging, target, "barbarianStormSlow", { rage: state.id },
        Object.keys(CONFIG.DND5E.movementTypes).map(type => override(`system.attributes.movement.${type}`, 0)));
    }
  }
}

async function intimidate(item, message) {
  const actor = item.actor;
  const target = await chooseTarget(item, 30, token => token.actor !== actor);
  if (!target?.actor.isOwner) return;
  const existing = target.actor.effects.find(effect => effect.getFlag(MODULE, "barbarianIntimidation")?.origin === actor.uuid);
  if (existing) {
    await existing.setFlag(MODULE, "barbarianIntimidation", { origin: actor.uuid, token: target.uuid, turn: turnKey(actor) });
    return;
  }
  const frightened = target.actor.getFlag(MODULE, "barbarianIntimidationImmune")?.[actor.id];
  if (frightened > game.time.worldTime) return notify(actor, "IntimidationImmune", { target: target.name });
  const { ability, dc } = barbarianSave(item, "wis", { dcAbility: "cha" });
  const save = await rollSpellSave(target, { ability, dc, origin: message, ruleDocument: item });
  if (!save) return;
  if (save.total < dc && !target.actor.system.traits.ci?.value.has("frightened")) {
    await featRollMark(item, target, "barbarianIntimidation", { turn: turnKey(actor) }, [], ["frightened"], 24);
  } else if (save.total >= dc) {
    await target.actor.setFlag(MODULE, `barbarianIntimidationImmune.${actor.id}`, game.time.worldTime + 86400);
  }
}

async function presence(item) {
  const choices = await chooseTargets(item, targetsFor(item.actor, 60, target => target.actor !== item.actor
    && !target.actor.statuses.has("deafened")), 10);
  for (const target of choices) if (target.actor.isOwner) await featRollMark(item, target, "barbarianPresence", {});
}

async function threatenGiant(item, message) {
  const actor = item.actor;
  const source = activeToken(actor);
  const height = feature(actor, "demiurgic-colossus");
  const target = await chooseTarget(item, height ? 15 : 10, token => token !== source
    && SIZES.indexOf(token.actor.system.traits.size) <= SIZES.indexOf(height ? "lg" : "med"));
  if (!target) return;
  const consent = await chooseFor(target.actor, "barbarian-impel-consent", { caster: actor.name, target: target.name });
  if (!consent) {
    const dc = saveDC(actor, "str");
    const check = await rollSpellSave(target, { ability: "str", dc, origin: message, ruleDocument: item });
    if (!check || check.total >= dc) return;
  }
  await planMovement(target, 30, { allowedActions: ["blink"], reference: source, name: item.name });
}

async function withRage(item, action) {
  const actor = item.actor;
  if (!rageEffect(actor)) {
    const mode = requirementMode(item);
    if (mode === "strict") return notify(actor, "NeedRage");
    if (mode === "warn" && !await ask(item, "NeedRageProceed")) return;
  }
  return action();
}

function recentHit(actor) {
  const turn = turnKey(actor);
  const hit = actor.getFlag(MODULE, "barbarianLastHit");
  return hit?.turn === turn ? readDocument(hit.token) : undefined;
}

async function knockDown(item, token, forced) {
  if (token?.actor?.isOwner && !token.actor.system.traits.ci.value.has("prone")
    && SIZES.indexOf(token.actor.system.traits.size) <= SIZES.indexOf("lg")) {
    if (!forced) return token.actor.toggleStatusEffect("prone", { active: true });
    const { ability, dc } = barbarianSave(item, "str", { dcAbility: "str" });
    const check = await rollSpellSave(token, { ability, dc, ruleDocument: item });
    if (check?.total < dc) {
      await token.actor.toggleStatusEffect("prone", { active: true });
      await damageRoll(item, token, "1d12 + @abilities.str.mod", "bludgeoning");
    }
  }
}

async function extraAttack(item, waitForAttack) {
  for (let i=0; i<2; i++) {
    const rolls = await chooseWeaponAttack(item);
    if (!rolls?.length) return;
    await waitForAttack(rolls[0].parent);
  }
}

const actions = {
  "barbarian-extra-attack": (item, _message, waitForAttack) => extraAttack(item, waitForAttack),
  "frenzy": item => withRage(item, () => {
    if (rageState(item.actor)?.frenzy && rageState(item.actor).turn !== turnKey(item.actor)) {
      return chooseWeaponAttack(item, undefined, undefined, { dlaMelee: true, dlaActivation: "bonus" });
    }
  }),
  "intimidating-presence": intimidate,
  "retaliation": item => {
    const hit = item.actor.getFlag(MODULE, "barbarianLastDamage");
    const source = readDocument(hit?.source);
    const origin = activeToken(item.actor);
    if (origin && source && hit.turn === turnKey(item.actor) && measureWithin(origin, source, 5)) {
      return chooseWeaponAttack(item, source, undefined, { dlaMelee: true, dlaActivation: "reaction" });
    }
  },
  "totem-3-eagle": item => withRage(item, () => !hasHeavyArmor(item.actor)
    && planMovement(activeToken(item.actor), item.actor.system.attributes.movement.walk, { name: item.name })),
  "totem-14-wolf": item => withRage(item, () => knockDown(item, recentHit(item.actor), false)),
  "totem-14-elk": item => withRage(item, async () => knockDown(item, await chooseTarget(item, 5, token => token.actor !== item.actor), true)),
  "totem-14-tiger": item => withRage(item, () => {
    const target = recentHit(item.actor);
    if (target && item.actor.getFlag(MODULE, "barbarianLastHit")?.tiger) {
      return chooseWeaponAttack(item, target, undefined, { dlaMelee: true, dlaActivation: "bonus" });
    }
  }),
  "battlerager-spikes": item => withRage(item, async () => {
    await syncSpikes(item.actor);
    return chooseWeaponAttack(item, undefined, "armor-spikes", { dlaMelee: true, dlaActivation: "bonus" });
  }),
  "battlerager-charge": item => withRage(item, () => planMovement(activeToken(item.actor), item.actor.system.attributes.movement.walk, { name: item.name })),
  "consult-the-spirits": item => notify(item.actor, "UseGrantedSpells"),
  "storm-environment": item => setEnvironment(item.actor),
  "storm-aura": item => withRage(item, () => stormPulse(item, rageState(item.actor)?.environment)),
  "storm-soul": item => notify(item.actor, `StormSoul.${item.actor.getFlag(MODULE, "stormEnvironment")?.key}`),
  "divine-fury": item => divineFury(item.actor),
  "fanatical-focus": item => notify(item.actor, lastFailedSave(item.actor) ? "AutoFanatical" : "NoFailedSave"),
  "zealous-presence": presence,
  "bestial-soul": item => bestialSoul(item.actor),
  "bestial-jump": async item => {
    if (item.actor.getFlag(MODULE, "barbarianAdaptation") !== "jump") return;
    const key = turnKey(item.actor);
    if (item.actor.getFlag(MODULE, "barbarianJumpTurn") === key) return;
    const result = await item.actor.rollSkill({ skill: "ath" });
    if (result?.length) {
      await item.actor.setFlag(MODULE, "barbarianJumpTurn", key);
      await notify(item.actor, "JumpDistance", { distance: result[0].total });
    }
  },
  "call-the-hunt": callHunt,
  "giant-power": item => giantPower(item.actor),
  "elemental-cleaver": item => withRage(item, async () => {
    if (!rageState(item.actor)?.weapon) return;
    const element = await chooseValue(item.name, damageTypes(ELEMENTS));
    if (element) await attainedRageState(item.actor, { element });
  }),
  "mighty-impel": (item, message) => withRage(item, () => threatenGiant(item, message)),
  "instinctive-pounce": item => withRage(item, () => {
    const actor = item.actor;
    if (rageState(actor)?.turn === turnKey(actor)) return planMovement(activeToken(actor), actor.system.attributes.movement.walk / 2);
  })
};

export async function runPathAction(key, item, message, waitForAttack) {
  if (!Object.hasOwn(actions, key)) return false;
  await actions[key](item, message, waitForAttack);
  return true;
}

export async function applyTurnExpiry(source, actor, ended=false, currentTurn) {
  if (!source) return;
  for (const token of source.parent.tokens) {
    if (!token.actor?.isOwner) continue;
    const remove = token.actor.effects.filter(effect => {
      for (const key of marks) {
        const mark = effect.getFlag(MODULE, key);
        if (!mark) continue;
        if (key === "barbarianIntimidation") {
          const origin = activeToken(readDocument(mark.origin));
          return (ended && mark.origin === actor.uuid && mark.turn !== currentTurn)
            || (ended && token === source && (!origin || !measureWithin(origin, token, 60) || !noTotalCover(origin, token)));
        }
        if (key === "barbarianHunt") return rageState(readDocument(mark.origin))?.id !== mark.rage;
        return !ended && mark.origin === actor.uuid;
      }
      return false;
    });
    if (remove.length) await token.actor.deleteEmbeddedDocuments("ActiveEffect", remove.map(effect => effect.id));
  }
}
