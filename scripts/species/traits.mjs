import { featRollMark, planMovement, targetsFor } from "../barbarian/effects.mjs";
import { measureWithin } from "../geometry.mjs";
import { inheritedRollMode } from "../chat-mode.mjs";
import { reactionAvailable, reserveReaction } from "../paladin/combat.mjs";
import { activeToken, availableUses, escape, form, readDocument, runOnce, select, spendUses } from "../paladin/foundry.mjs";
import { rollSpellSave } from "../paladin/spell-saves.mjs";
import { automationEnabled, MODULE, ruleValue } from "../rule-config.mjs";
import { edition, tr } from "./choices.mjs";

const RAW = Symbol("species damage parts");
const MODS = Symbol("species damage modifications");
const PENDING = Symbol("species damage pending");
const mental = ["int", "wis", "cha"];
const incapacitated = ["unconscious", "incapacitated", "dead", "stunned", "paralyzed", "petrified"];
const option = actor => actor?.itemTypes?.race?.[0]?.getFlag(MODULE, "speciesChoices");
const profile = actor => edition(actor?.itemTypes?.race?.[0]);
const origins = actor => actor?.itemTypes?.feat?.filter(item => item.getFlag?.(MODULE, "speciesFamily")
  && automationEnabled("origins", item)) ?? [];
export const speciesTrait = (actor, trait) => origins(actor).find(item => item.getFlag(MODULE, "speciesTrait") === trait);
const notDisabled = actor => actor && !incapacitated.some(status => actor.statuses.has(status));
const isActive = effect => !effect.disabled && !effect.isSuppressed && !effect.system?.expired;
const run = (item, action, fn) => runOnce(`${item.uuid}.species-${action}`, fn);
const views = actor => actor?.itemTypes?.race?.[0];
const diceModifier = part => part?.parts?.[0]?.match(/^(\d+)?d(\d+)/i);

function magicSource(config, message) {
  const ref = message?.data?.flags?.[MODULE]?.spellSave?.item;
  const origin = message?.data?.system?.origin ?? config.origin;
  const chat = typeof origin === "string" ? game.messages?.get(origin) : origin;
  return chat?.getAssociatedItem?.() ?? readDocument(ref);
}

function saveRules(config, _dialog, message) {
  const actor = config.subject;
  const protections = origins(actor).map(item => item.getFlag(MODULE, "speciesSave")).filter(Boolean);
  if (!protections.length && !(profile(actor)?.traits?.fearAdvantage)) return;
  const item = magicSource(config, message);
  const statuses = new Set(Array.from(item?.effects ?? []).flatMap(effect => [...effect.statuses]));
  if (item?.system?.identifier === "command") statuses.delete("charmed");
  const magical = item?.type === "spell" || item?.system.properties?.has("mgc");
  const spell = item?.type === "spell";
  const tag = item?.system?.school;
  for (const roll of config.rolls ?? []) {
    const ability = roll.options?.ability ?? config.ability;
    const valid = protections.some(rule => {
      if (rule.againstSpell && !spell || rule.againstMagic && !magical) return false;
      if (rule.abilities?.length && !rule.abilities.includes(ability)) return false;
      if (rule.illusions && tag === "ill") return true;
      return !rule.statuses || rule.statuses.some(status => statuses.has(status));
    }) || profile(actor)?.traits?.fearAdvantage && statuses.has("frightened");
    if (valid) (roll.options ??= {}).advantage = true;
  }
}

const intuitions = {
  "deductive-intuition": ["inv", "ins"], "windwright-s-intuition": ["acr"],
  "medical-intuition": ["med"], "wild-intuition": ["ani", "nat"], "hunter-s-intuition": ["prc", "sur"],
  "warder-s-intuition": ["inv"], "cunning-intuition": ["prf", "ste"], "artisan-s-intuition": ["arc"],
  "gifted-scribe": ["his"], "intuitive-motion": ["acr"], "sentinel-s-intuition": ["ins", "prc"], "ever-hospitable": ["per"]
};
function skillRules(process, roll) {
  const actor = process.subject;
  const skill = roll.options?.skill ?? process.skill;
  for (const [trait, skills] of Object.entries(intuitions)) {
    if (skills.includes(skill) && speciesTrait(actor, trait)) roll.parts.push("1d4");
  }
  if (["inv", "ins"].includes(skill) && origins(actor).some(item => item.system.identifier.endsWith("-incisive-sense"))) {
    (roll.options ??= {}).advantage = true;
  }
}

function toolRules(process, roll) {
  const item = process.subject;
  const actor = item?.actor ?? item;
  const tool = item?.system?.type?.baseItem ?? roll.options?.tool ?? process.tool;
  const matching = {
    "navg": "windwright-s-intuition", "herb": "medical-intuition", "thief": "warder-s-intuition",
    "calligrapher": "gifted-scribe", "cook": "ever-hospitable", "brewer": "ever-hospitable", "land": "intuitive-motion"
  };
  if (matching[tool] && speciesTrait(actor, matching[tool])) roll.parts.push("1d4");
}

export function markerSunlight(token) {
  return token && [...(token.parent?.regions ?? [])].some(region => /\[sunlight\]/i.test(region.name)
    && (region.includedInLevel?.(token.level) ?? true) && region.testPoint(token.getCenterPoint()));
}

function attacks(config, _dialog, card) {
  const activity = config.subject;
  if (!activity?.actor) return;
  const hp = activity.actor.system.attributes.hp;
  if (activity.item.getFlag(MODULE, "speciesActivity") === "dhampir-bite" && hp.value < (hp.effectiveMax ?? hp.max) / 2) {
    for (const roll of config.rolls) (roll.options ??= {}).advantage = true;
  }
  const source = activeToken(activity.actor);
  const target = readDocument(card.data?.system?.targets?.[0]?.token);
  if (!source || !target || source.parent !== target.parent) return;
  const pact = speciesTrait(activity.actor, "pack-tactics") && [...source.parent.tokens].some(ally =>
    ally !== source && ally.disposition === source.disposition && notDisabled(ally.actor) && measureWithin(ally, target, 5));
  const cry = target.actor.effects.some(e => e.getFlag(MODULE, "speciesDraconicCry") && isActive(e));
  const sunlight = speciesTrait(activity.actor, "sunlight-sensitivity") && (markerSunlight(source) || markerSunlight(target));
  const taunted = activity.actor.effects.find(e => e.getFlag(MODULE, "speciesTaunt") && isActive(e));
  for (const roll of config.rolls) {
    if (pact || cry) (roll.options ??= {}).advantage = true;
    if (sunlight || taunted && taunted.getFlag(MODULE, "speciesTaunt").source !== target.actor.uuid) {
      (roll.options ??= {}).disadvantage = true;
    }
  }
}

function precalc(actor, parts, options) {
  if (options[MODS] || options.ignore === true || !Array.isArray(parts) || !actor.isOwner) return;
  if (speciesTrait(actor, "relentless-endurance") || speciesTrait(actor, "stone-s-endurance") || speciesTrait(actor, "hadozee-dodge")) {
    options[RAW] = parts.map(part => ({ ...part, properties: new Set(part.properties ?? []) }));
  }
}

function calculated(_actor, damages, options) {
  const mod = options[MODS];
  if (!mod?.reduction || damages.amount <= 0) return;
  let left = Math.min(damages.amount, mod.reduction);
  damages.amount -= left;
  for (const damage of damages) {
    if (damage.value <= 0 || !left) continue;
    const reduction = Math.min(left, damage.value);
    damage.value -= reduction;
    left -= reduction;
  }
}

async function protect(actor, amount, options) {
  const token = activeToken(actor);
  const mod = { reduction: 0 };
  for (const [key, formula] of [["stone-s-endurance", "1d12 + @abilities.con.mod"], ["hadozee-dodge", "1d6 + @prof"]]) {
    const item = speciesTrait(actor, key);
    if (!item || !availableUses(item) || !reactionAvailable(token)) continue;
    const response = await form(item.name, `<p>${escape(tr(`Use a reaction against ${amount} damage?`,
      `Потратить реакцию против ${amount} урона?`))}</p>`, { modal: true, cancelLabel: tr("Take damage", "Получить урон") });
    if (!response || !await reserveReaction(token, item) || !await spendUses(item, 1)) continue;
    const reduction = await new Roll(formula, actor.getRollData()).evaluate();
    await reduction.toMessage({ flavor: item.name, speaker: ChatMessage.getSpeaker({ actor }) },
      { messageMode: inheritedRollMode(options.originatingMessage) });
    mod.reduction = Math.max(0, reduction.total);
    break;
  }
  const hp = actor.system.attributes.hp;
  const endurance = speciesTrait(actor, "relentless-endurance");
  const remaining = amount - mod.reduction;
  if (endurance && hp.value > 0 && availableUses(endurance) && remaining >= hp.value + hp.temp
    && remaining < hp.value + hp.temp + (hp.effectiveMax ?? hp.max)
    && await form(endurance.name, `<p>${tr("Stay at 1 hit point?", "Остаться с 1 хитом?")}</p>`,
      { modal: true, cancelLabel: tr("Take damage", "Получить урон") }) && await spendUses(endurance, 1)) mod.endurance = true;
  await actor.applyDamage(options[RAW], { ...options, [MODS]: mod });
}

function damageGuard(actor, amount, changes, options) {
  if (options[MODS]) {
    if (options[MODS].endurance && changes["system.attributes.hp.value"] === 0) changes["system.attributes.hp.value"] = 1;
    return;
  }
  if (amount <= 0 || !options[RAW] || !actor.isOwner) return;
  const reaction = activeToken(actor);
  const end = speciesTrait(actor, "relentless-endurance");
  const hp = actor.system.attributes.hp;
  const lethal = hp.value > 0 && amount >= hp.value + hp.temp && amount < hp.value + hp.temp + hp.effectiveMax;
  const guard = ["stone-s-endurance", "hadozee-dodge"].some(key => availableUses(speciesTrait(actor, key)));
  if (!(guard && reactionAvailable(reaction)) && !(end && availableUses(end) && lethal)) return;
  if (!options[PENDING]) {
    options[PENDING] = true;
    void runOnce(`${actor.uuid}.species-damage`, () => protect(actor, amount, options));
  }
  return false;
}

async function status(item, target, key, data, changes=[], statuses=[], seconds=6) {
  if (!target.actor.isOwner) return;
  return featRollMark(item, target, key, data, changes, statuses, seconds);
}
const fixedMovement = (movement, formula) => ({ key: `system.attributes.movement.${movement}`, type: "override", value: formula });
const sceneMark = (key, value) => ({ key, type: "override", value });
async function move(item, source, move, max) {
  if (!source?.isOwner || !max) return;
  return planMovement(source, max, { allowedActions: [move], name: item.name });
}

async function fear(item, source, message, radius, ends) {
  const { actor } = item;
  const dc = 8 + actor.system.attributes.prof + actor.system.abilities[ends === "aasimar" ? "cha" : "con"].mod;
  for (const target of targetsFor(actor, radius, t => t !== source && t.disposition !== source.disposition)) {
    const saved = await rollSpellSave(target, { ability: ends === "aasimar" ? "cha" : "wis", dc, origin: message, ruleDocument: item });
    if (saved && saved.total < dc) await status(item, target, "speciesFear", {}, [], ["frightened"], ends === "aasimar" ? 6 : 12);
  }
}

async function teleport(item, source, message, trait) {
  const proof = await move(item, source, "teleport", ruleValue("ancestry", "teleportDistance", item));
  if (!proof) return;
  const { actor } = item;
  const level = Number(actor.system.details.level);
  if (level < 3) return;
  if (trait === "blessing-of-the-raven-queen") {
    return status(item, source, "speciesRaven", {}, Object.keys(CONFIG.DND5E.damageTypes)
      .map(value => ({ key: "system.traits.dr.value", value, type: "add" })));
  }
  if (trait !== "fey-step") return;
  const season = option(actor)?.season;
  const ability = option(actor)?.feyAbility ?? "cha";
  const dc = 8 + actor.system.attributes.prof + actor.system.abilities[ability].mod;
  if (season === "summer") {
    for (const target of targetsFor(actor, 5, entry => entry !== source && entry.disposition !== source.disposition && entry.actor.isOwner)) {
      await target.actor.applyDamage([{ type: "fire", value: profile(actor).book === "MPMM" ? actor.system.attributes.prof
        : Math.max(1, actor.system.abilities.cha.mod) }], { originatingMessage: message });
    }
  }
  if (season === "autumn" || season === "winter") {
    const choices = targetsFor(actor, 10, entry => entry !== source);
    if (!choices.length) return;
    const label = season === "autumn" ? tr("Charm", "Очаровать") : tr("Frighten", "Напугать");
    const result = await form(item.name, select("target", label, choices.map(t => [t.uuid,t.name])), { modal: true });
    const target = choices.find(t => t.uuid === result?.get("target"));
    if (!target) return;
    const saved = await rollSpellSave(target, { ability: "wis", dc, origin: message, ruleDocument: item });
    if (saved?.total < dc) await status(item, target, "speciesFeyStep", {}, [], [season === "autumn" ? "charmed" : "frightened"],
      season === "autumn" ? 60 : 6);
  }
}

async function onUse(item, trait, message) {
  const { actor } = item;
  const source = message.getAssociatedToken?.() ?? activeToken(actor);
  if (!source || !actor.isOwner) return;
  const level = Number(actor.system.details.level);
  const mod = actor.system.attributes.prof;
  if (["fey-step", "blessing-of-the-raven-queen", "starlight-step"].includes(trait)) return teleport(item, source, message, trait);
  if (trait === "rabbit-hop") return move(item, source, "jump", 5 * mod);
  if (trait === "hidden-step") return status(item, source, "speciesHiddenStep", {}, [], ["invisible"]);
  if (trait === "adrenaline-rush") {
    await actor.update({ "system.attributes.hp.temp": Math.max(mod, actor.system.attributes.hp.temp) });
    return;
  }
  if (trait === "feline-agility") {
    if (actor.effects.some(effect => effect.getFlag(MODULE, "speciesFeline") && isActive(effect))) return;
    return status(item, source, "speciesFeline", {}, [{ key: "system.attributes.movement.multiplier", type: "multiply", value: "2" }]);
  }
  if (trait === "shell-defense") {
    const shell = actor.effects.find(e => e.getFlag(MODULE, "speciesShell") && isActive(e));
    if (shell) return shell.delete();
    return status(item, source, "speciesShell", {}, [
      { key: "system.attributes.ac.bonus", type: "add", value: "4" },
      ...["walk", "swim", "climb", "fly", "burrow"].map(key => fixedMovement(key, "0"))
    ], ["prone"], null);
  }
  if (trait === "gem-flight") return status(item, source, "speciesWings", {},
    [fixedMovement("fly", "@attributes.movement.walk"), sceneMark("system.attributes.movement.hover", "true")], [], 60);
  if (trait === "chromatic-warding") {
    const breath = origins(actor).map(entry => entry.getFlag(MODULE, "speciesBreath")).find(Boolean)
      ?? actor.itemTypes.feat.map(entry => entry.getFlag(MODULE, "speciesBreath")).find(Boolean);
    if (breath) await status(item, source, "speciesChromatic", {}, [{ key: "system.traits.di.value", type: "add", value: breath.damage }], [], 60);
    return;
  }
  if (trait === "draconic-cry") {
    for (const target of targetsFor(actor, 10, t => t !== source && t.disposition !== source.disposition && !t.actor.statuses.has("deafened"))) {
      await status(item, target, "speciesDraconicCry", {}, []);
    }
    return;
  }
  if (trait === "daunting-roar") return fear(item, source, message, 10, "leonin");
  if (trait === "taunt") {
    const targets = targetsFor(actor, 60, t => t !== source && !t.actor.statuses.has("deafened"));
    if (!targets.length) return;
    const pick = await form(item.name, select("target", tr("Target", "Цель"), targets.map(t => [t.uuid,t.name])), { modal: true });
    const target = targets.find(t => t.uuid === pick?.get("target"));
    const dc = 8 + mod + Math.max(...mental.map(id => actor.system.abilities[id].mod));
    if (!target) return;
    const save = await rollSpellSave(target, { ability: "wis", dc, origin: message, ruleDocument: item });
    if (save && save.total < dc) await status(item, target, "speciesTaunt", { source: actor.uuid });
    return;
  }
  if (trait === "shifting") {
    const modern = profile(actor).book === "MPMM";
    const form = profile(actor).traits.shifting;
    const additional = form === "beasthide";
    const bonus = additional ? (await new Roll("1d6").evaluate()).total : 0;
    const hp = (modern ? 2 * mod : Math.max(1, level + actor.system.abilities.con.mod)) + bonus;
    await actor.update({ "system.attributes.hp.temp": Math.max(hp, actor.system.attributes.hp.temp) });
    const changes = additional ? [{ key: "system.attributes.ac.bonus", type: "add", value: "1" }]
      : form === "swiftstride" ? [{ key: "system.attributes.movement.walk", type: "add", value: "10" }] : [];
    return status(item, source, "speciesShifted", { form }, changes, [], 60);
  }
  if (["celestial-revelation", "radiant-soul", "radiant-consumption", "necrotic-shroud"].includes(trait)) {
    const form = profile(actor).traits.revelation ?? trait;
    const changes = form === "radiant-soul" ? [fixedMovement("fly", profile(actor).book === "MPMM" ? "@attributes.movement.walk" : "30")] : [];
    await status(item, source, "speciesRevelation", { form }, changes, [], 60);
    if (form === "necrotic-shroud") await fear(item, source, message, 10, "aasimar");
  }
}

function installActor(supported) {
  const Model = CONFIG.Actor?.dataModels?.character;
  const original = Model?.prototype.prepareDerivedData;
  if (!original) return;
  Model.prototype.prepareDerivedData = function (...args) {
    const actor = this.parent;
    if (!supported() || !automationEnabled("origins", actor)) return original.apply(this, args);
    const ac = this.attributes.ac;
    const wearingHeavy = actor.itemTypes.equipment?.some(item => item.system.equipped && item.system.type.value === "heavy");
    if (ac && !wearingHeavy && origins(actor).some(item => item.getFlag(MODULE, "speciesCarapace"))) {
      ac.bonus = [ac.bonus, "1"].filter(Boolean).join(" + ");
    }
    for (const item of origins(actor)) {
      const formula = item.getFlag(MODULE, "speciesAC");
      if (formula && ac?.formulas) ac.formulas.push({ ...formula, label: item.name });
    }
    const result = original.apply(this, args);
    const race = views(actor);
    const data = edition(race);
    const armor = ac?.equippedArmor?.system.type.value;
    if (data?.traits.flightArmor?.includes(armor) && race.system.movement.fly) {
      const movement = this.attributes.movement;
      movement.speeds.fly = 0;
      movement.max = Math.max(...Object.values(movement.speeds).filter(Number.isFinite));
    }
    return result;
  };
}

function applyBiteBonus(process, _dialog, message) {
  const actor = process.subject?.actor ?? process.subject;
  const value = actor?.getFlag?.(MODULE, "dhampirBiteBonus");
  if (!value || !actor.isOwner) return;
  for (const cfg of process.rolls) cfg.parts.push(String(value.amount));
  foundry.utils.setProperty(message.data, `flags.${MODULE}.speciesBiteReceipt`, { actor: actor.uuid, card: value.card });
}

export function registerSpeciesTraits(supported) {
  for (const kind of ["Attack", "Skill", "AbilityCheck", "ToolCheck"]) {
    Hooks.on(`dnd5e.preRoll${kind}V2`, (...args) => { if (supported()) applyBiteBonus(...args); });
  }
  Hooks.on("createChatMessage", card => {
    const value = card.getFlag?.(MODULE, "speciesBiteReceipt");
    if (!supported() || !value || card.author?.id !== game.user.id) return;
    const actor = card.getAssociatedActor?.();
    if (actor?.isOwner && actor.uuid === value.actor && actor.getFlag(MODULE, "dhampirBiteBonus")?.card === value.card) {
      void actor.unsetFlag(MODULE, "dhampirBiteBonus");
    }
  });
  Hooks.once("setup", () => installActor(supported));
  Hooks.on("dnd5e.preRollSavingThrowV2", (...args) => { if (supported()) saveRules(...args); });
  Hooks.on("dnd5e.postBuildSkillRollConfig", (...args) => { if (supported()) skillRules(...args); });
  Hooks.on("dnd5e.postBuildToolCheckRollConfig", (...args) => { if (supported()) toolRules(...args); });
  Hooks.on("dnd5e.preRollAttackV2", (...args) => { if (supported()) attacks(...args); });
  Hooks.on("dnd5e.preCalculateDamage", (...args) => { if (supported()) precalc(...args); });
  Hooks.on("dnd5e.calculateDamage", (...args) => { if (supported()) calculated(...args); });
  Hooks.on("dnd5e.preApplyDamage", (...args) => { if (supported()) return damageGuard(...args); });
  Hooks.on("dnd5e.postUseActivity", (activity, _usage, result) => {
    const item = activity.actor?.items.get(activity.item.id);
    const trait = item?.getFlag(MODULE, "speciesTrait");
    if (!supported() || !result.message || !trait || !automationEnabled("origins", item)) return;
    void run(item, "use", () => onUse(item, trait, result.message));
  });
  Hooks.on("dnd5e.postRollAttack", (rolls, { subject }) => {
    const actor = subject?.actor;
    if (!supported() || !actor?.isOwner || rolls[0]?.parent?.author?.id !== game.user.id) return;
    const ids = actor.effects.filter(e => e.getFlag(MODULE, "speciesHiddenStep")).map(e => e.id);
    if (ids.length) void actor.deleteEmbeddedDocuments("ActiveEffect", ids);
  });
  Hooks.on("dnd5e.postBuildDamageRollConfig", (process, roll) => {
    if (!supported() || !roll.base || !speciesTrait(process.subject?.actor, "savage-attacks")
      || process.subject.getActionType?.(process.attackMode) !== "mwak" || !diceModifier(roll)) return;
    roll.options.critical ??= {};
    roll.options.critical.bonusDice = Number(roll.options.critical.bonusDice ?? 0) + 1;
  });
}
