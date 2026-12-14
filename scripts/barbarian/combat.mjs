import { afterDamage, deferDamage } from "../damage.mjs";
import { measureWithin } from "../geometry.mjs";
import { activeToken, form, escape, noTotalCover, readDocument, runOnce } from "../paladin/foundry.mjs";
import { MODULE, isMeleeWeapon } from "../paladin/rules.mjs";
import { rollSpellSave } from "../paladin/spell-saves.mjs";
import { temporaryHP } from "./effects.mjs";
import { rageEvidence } from "./rage.mjs";
import {
  damageBonus, feature, hasRageBenefit, isFoe, isIncapacitated,
  isOwnTurn, rageEffect, rageState, RECKLESS_STATUS, rule, setting, statusEffect, turnKey
} from "./rules.mjs";

const RECKLESS = "barbarianReckless";
const FIRST_ATTACK = "barbarianFirstAttack";
const RAW_DAMAGE = Symbol("barbarianDamage");
const RELENTLESS = Symbol("relentlessRage");
const failedSaves = new WeakSet();

function canReckless(activity, config={}) {
  const item = activity.item;
  if (item.type !== "weapon" || !isMeleeWeapon(item)) return false;
  const mode = config.attackMode ?? item.system.attackModes?.[0]?.value;
  const ability = config.ability ?? activity._getAbilityOptions?.()[0]?.value;
  return ability === "str" && activity.getActionType(mode) === "mwak";
}

function recklessEffect(actor) {
  return actor.effects?.find(effect => effect.getFlag(MODULE, RECKLESS) && !effect.duration?.expired && !effect.disabled);
}

function activeMarks(actor, key) {
  return actor?.effects?.filter(effect => !effect.disabled && !effect.isSuppressed && !effect.duration?.expired
    && effect.getFlag(MODULE, key)) ?? [];
}

function hasBarbarianAdvantage(actor) {
  return activeMarks(actor, "barbarianPresence").length > 0;
}

async function markReckless(actor, activity, token, decided) {
  const turn = turnKey(actor, token);
  if (!isOwnTurn(actor, token) || actor.getFlag(MODULE, FIRST_ATTACK) === turn) return;
  await actor.setFlag(MODULE, FIRST_ATTACK, turn);
  if (!decided || !feature(actor, "reckless-attack")) return;
  const data = statusEffect(setting("Reckless"), activity.item.img, RECKLESS, { turn },
    { statuses: [RECKLESS_STATUS], duration: { value: 6, units: "seconds", expiry: "turnStart" } });
  await actor.createEmbeddedDocuments("ActiveEffect", [data]);
  if (rageEffect(actor) && feature(actor, "reckless-abandon")) {
    await temporaryHP(actor, Math.max(1, actor.system.abilities.con.mod), rageEffect(actor));
  }
}

export function recordFirstAttack(attack, activity) {
  const actor = activity.actor;
  if (!actor?.isOwner || !feature(actor, "rage")) return;
  const origin = attack.getAssociatedToken?.() ?? activeToken(actor);
  const records = attack.system.targets ?? [];
  if (!records.length || records.some(entry => isFoe(origin, readDocument(entry.token)))) {
    void runOnce(`${actor.uuid}.rage-evidence`, () => rageEvidence(actor));
  }
  if (feature(actor, "reckless-attack")) {
    void runOnce(`${actor.uuid}.reckless`,
      () => markReckless(actor, activity, origin, attack.getFlag(MODULE, "recklessDecision")));
  }
  if (rageState(actor)?.form === "claws" && activity.item.getFlag(MODULE, "barbarianWeapon") === "beast-claws"
    && isOwnTurn(actor, origin)) {
    void actor.setFlag(MODULE, "barbarianClawTrigger", { turn: turnKey(actor, origin), token: records[0]?.token });
  }
}

export function installReckless(Attack, supported) {
  const roll = Attack.prototype.rollAttack;
  Attack.prototype.rollAttack = async function (config={}, dialog={}, chat={}) {
    const actor = this.actor;
    const token = actor && activeToken(actor);
    const item = feature(actor, "reckless-attack");
    if (supported() && item && !config.dlaRecklessChecked && !isIncapacitated(actor) && canReckless(this, config)
      && isOwnTurn(actor, token) && actor.getFlag(MODULE, FIRST_ATTACK) !== turnKey(actor, token)) {
      const use = await form(item.name, `<p>${escape(setting("RecklessPrompt"))}</p>`, { modal: true });
      config = { ...config, dlaRecklessChecked: true, dlaReckless: !!use };
      if (use) {
        chat = foundry.utils.mergeObject(chat, { data: { flags: { [MODULE]: { recklessDecision: true } } } }, { inplace: false });
      }
    }
    return roll.call(this, config, dialog, chat);
  };
}

function totemAttackAdvantage(source, victim, melee) {
  if (!source || !victim || source.parent !== victim.parent) return {};
  const nearby = [...source.parent.tokens].filter(token => token.actor && rageEffect(token.actor));
  return {
    advantage: melee && nearby.some(wolf => wolf !== source && feature(wolf.actor, "totem-3-wolf")
      && wolf.disposition === source.disposition && isFoe(wolf, victim) && measureWithin(wolf, victim, 5)),
    disadvantage: nearby.some(bear => bear !== victim && feature(bear.actor, "totem-14-bear")
      && isFoe(bear, source) && measureWithin(bear, source, 5) && noTotalCover(bear, source)
      && !source.actor.system.traits.ci?.value.has("frightened"))
  };
}

function configureAttack(process, _dialog, chat) {
  const activity = process.subject;
  const actor = activity.actor;
  if (!actor) return;
  const records = chat.data?.system?.targets ?? [];
  const source = activeToken(actor);
  const victim = records.length === 1 ? readDocument(records[0].token) : null;
  const melee = activity.getActionType(process.attackMode)?.startsWith("m");
  const existing = recklessEffect(actor)?.getFlag(MODULE, RECKLESS);
  const reckless = canReckless(activity, process) && (process.dlaReckless || existing && existing.turn === turnKey(actor, source));
  const protectors = activeMarks(actor, "barbarianAncestors").some(effect => {
    const data = effect.getFlag(MODULE, "barbarianAncestors");
    return victim && victim.actor?.uuid !== data.sourceActor && rageState(readDocument(data.sourceActor))?.id === data.rage;
  });
  const totem = totemAttackAdvantage(source, victim, melee);
  const opportunity = process.dlaOpportunity === true || chat.data?.flags?.[MODULE]?.paladinOpportunity;
  const ragingEagle = victim && opportunity && hasRageBenefit(victim.actor) && feature(victim.actor, "totem-3-eagle");
  for (const { options } of process.rolls) {
    if (reckless || recklessEffect(victim?.actor) || totem.advantage || hasBarbarianAdvantage(actor)) options.advantage = true;
    if (protectors || totem.disadvantage || ragingEagle) options.disadvantage = true;
  }
}

function boostStrength(config, isSave) {
  const actor = config.subject;
  if (!actor) return;
  const strength = config.ability === "str";
  for (const roll of config.rolls ?? []) {
    if ((strength && hasRageBenefit(actor)) || (isSave && hasBarbarianAdvantage(actor))) roll.options.advantage = true;
    if (isSave && config.dlaDangerVisible) roll.options.advantage = true;
    if (!isSave && strength && feature(actor, "indomitable-might")) roll.options.dlaStrengthFloor = actor.system.abilities.str.value;
  }
}

function advantageRolls(configuration) {
  const base = configuration.rolls ?? [];
  const roll = base[0] ?? {};
  return [{ ...roll, options: { ...roll.options, advantage: true } }, ...base.slice(1)];
}

export function installTests(Actor, D20, supported) {
  const save = Actor.prototype.rollSavingThrow;
  Actor.prototype.rollSavingThrow = async function (config={}, dialog={}, chat={}) {
    const danger = config.ability === "dex" && supported() && feature(this, "danger-sense")
      && !isIncapacitated(this) && !this.statuses.has("blinded") && !this.statuses.has("deafened");
    if (danger) {
      const source = activeToken(this);
      const casting = game.messages.get(chat.data?.system?.origin)?.getAssociatedToken?.();
      const visible = config.dlaDangerVisible ?? (casting && source && casting.parent === source.parent
        ? !casting.hidden && !casting.actor?.statuses.has("invisible") && noTotalCover(source, casting) : undefined);
      if (visible ?? (dialog.configure !== false && !!await form(danger.name, `<p>${escape(setting("DangerPrompt"))}</p>`, { modal: true }))) {
        config = { ...config, rolls: advantageRolls(config) };
      }
    }
    const original = { ...config, ...(config.rolls ? { rolls: [...config.rolls] } : {}) };
    const rolls = await save.call(this, config, dialog, chat);
    const rage = rageEffect(this);
    if (!supported() || !rage || !rolls?.[0]?.isFailure) return rolls;
    const state = rage.getFlag(MODULE, "barbarianRage");
    failedSaves.add(this);
    const focus = feature(this, "fanatical-focus");
    if (!focus || rage.getFlag(MODULE, "fanaticalFocus") || original.dlaFocusReroll) return rolls;
    const choice = await form(focus.name, `<p>${escape(setting("FanaticalPrompt"))}</p>`, { modal: true });
    if (!choice || rageState(this)?.id !== state.id) return rolls;
    const retry = await save.call(this, { ...original, dlaFocusReroll: true, event: null }, dialog, chat);
    if (!retry?.length) return rolls;
    await rage.setFlag(MODULE, "fanaticalFocus", true);
    return retry;
  };

  const total = D20.prototype._evaluateTotal;
  D20.prototype._evaluateTotal = function (...args) {
    const result = total.apply(this, args);
    return Number.isFinite(this.options.dlaStrengthFloor) ? Math.max(this.options.dlaStrengthFloor, result) : result;
  };
}

export function addRageDamage(process, roll) {
  const { actor, item } = process.subject ?? {};
  if (!actor || !roll.base || !item || item.type !== "weapon") return;
  const state = rageState(actor);
  if (!state) return;
  const mode = process.attackMode ?? item.system.attackModes?.[0]?.value;
  const action = process.subject.getActionType(mode);
  const strength = process.ability === "str" || !process.ability && roll.data.ability === "str";
  const cleaver = state.weapon === item.id && item.system.equipped && state.element;
  const melee = action === "mwak" && item.system.identifier !== "unarmed-strike";
  if (strength && hasRageBenefit(actor) && melee) {
    roll.data.dlaRage = rule(feature(actor, "rage"), "barbarian-rage", "damageBonus", damageBonus(actor));
    roll.parts.push("@dlaRage");
  }
  if (cleaver || state.surge === 4 && state.wildWeapon === item.id) {
    const type = cleaver || "force";
    roll.options.type = type;
    roll.options.types = [type];
    if (cleaver) roll.parts.push(feature(actor, "demiurgic-colossus") ? "2d6" : "1d6");
  }
}

async function relentless(actor, amount, options, changes) {
  const item = feature(actor, "relentless-rage");
  const rage = rageEffect(actor);
  const hp = actor.system.attributes.hp;
  if (!item || !rage || !actor.isOwner || hp.value <= 0 || !options[RAW_DAMAGE] || changes["system.attributes.hp.value"] !== 0
    || amount >= hp.value + hp.temp + (hp.effectiveMax ?? hp.max)) return;
  const dc = actor.getFlag(MODULE, "relentlessDC") ?? rule(item, "barbarian-rage", "relentlessDC", 10);
  const token = activeToken(actor);
  const roll = token
    ? await rollSpellSave(token, { ability: "con", dc, phase: `relentless.${actor.uuid}.${dc}` })
    : (await actor.rollSavingThrow({ ability: "con", target: dc }, { configure: true }))?.[0];
  if (roll) await actor.setFlag(MODULE, "relentlessDC", dc + rule(item, "barbarian-rage", "relentlessStep", 5));
  await actor.applyDamage(options[RAW_DAMAGE], { ...options, [RELENTLESS]: roll?.total >= dc ? "success" : "failed" });
}

export function maintainInitiative(Actor, supported) {
  const configure = Actor.prototype.getInitiativeRollConfig;
  Actor.prototype.getInitiativeRollConfig = function (...args) {
    const data = configure.apply(this, args);
    if (supported() && feature(this, "feral-instinct")) {
      data.options.advantage = true;
      if (this.statuses.has("surprised") && !isIncapacitated(this)) data.options.disadvantage = false;
    }
    return data;
  };
}

export function registerCombat(supported, { damaged, spellSlotReset }) {
  Hooks.on("dnd5e.preRollAttackV2", (...args) => { if (supported()) configureAttack(...args); });
  Hooks.on("dnd5e.preRollAbilityCheckV2", config => { if (supported()) boostStrength(config, false); });
  Hooks.on("dnd5e.preRollSavingThrowV2", config => { if (supported()) boostStrength(config, true); });
  Hooks.on("dnd5e.preRollSkillV2", config => { if (supported()) boostStrength(config, false); });
  Hooks.on("dnd5e.postBuildDamageRollConfig", (...args) => { if (supported()) addRageDamage(...args); });
  Hooks.on("dnd5e.preCalculateDamage", (actor, parts, options) => {
    if (!supported()) return;
    if (!options[RELENTLESS] && feature(actor, "relentless-rage") && rageEffect(actor)) options[RAW_DAMAGE] = parts.map(part => ({ ...part }));
  });
  Hooks.on("dnd5e.preApplyDamage", (actor, amount, changes, options) => {
    if (!supported()) return;
    if (options[RELENTLESS] === "success") changes["system.attributes.hp.value"] = 1;
    if (options[RELENTLESS] || amount <= 0 || !options[RAW_DAMAGE] || changes["system.attributes.hp.value"] !== 0) return;
    const hp = actor.system.attributes.hp;
    if (!actor.isOwner || hp.value <= 0 || amount >= hp.value + hp.temp + (hp.effectiveMax ?? hp.max)) return;
    return deferDamage(actor, options, () => relentless(actor, amount, options, changes));
  });
  Hooks.on("dnd5e.applyDamage", (actor, amount, options) => {
    if (!supported() || amount <= 0) return;
    void runOnce(`${actor.uuid}.rage-evidence`, () => rageEvidence(actor));
    if (game.user.isActiveGM) afterDamage(actor, "barbarian-damaged", () => damaged(actor, amount, options));
  });
  Hooks.on("dnd5e.restCompleted", (actor, result) => {
    if (!supported() || !actor.isOwner) return;
    if (actor.getFlag(MODULE, "relentlessDC")) void actor.unsetFlag(MODULE, "relentlessDC");
    if (result.longRest) void spellSlotReset(actor);
  });
}

export function lastFailedSave(actor) {
  return failedSaves.has(actor);
}
