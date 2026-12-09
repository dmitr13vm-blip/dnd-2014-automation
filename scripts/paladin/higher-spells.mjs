import { automationEnabled, ruleValue } from "../rule-config.mjs";
import { toSceneDistance } from "../geometry.mjs";
import { activeToken, form, local, noTotalCover, readDocument, runOnce, select, targetTokens, warn } from "./foundry.mjs";
import { isPaladinSpell } from "./progression.mjs";
import { payloadSource, sourcesInRange } from "./high-level.mjs";
import { MODULE } from "./rules.mjs";

const AURAS = new Set(["aura-of-vitality", "aura-of-life", "aura-of-purity", "circle-of-power", "crusaders-mantle"]);
const ENCHANTS = new Set(["elemental-weapon", "holy-weapon"]);
const ELEMENTS = ["acid", "cold", "fire", "lightning", "thunder"];
const PURITY = ["blinded", "charmed", "deafened", "frightened", "paralyzed", "poisoned", "stunned"];

export function tierSpell(actor, id) {
  return actor?.effects?.find(effect => {
    const data = effect.getFlag(MODULE, "tierSpell");
    return data?.spell === id && automationEnabled("spells", readDocument(data.item) ?? actor) && !effect.disabled && !effect.isSuppressed && !effect.system?.expired;
  });
}

function auraSources(actor, key) {
  const target = activeToken(actor);
  const radius = source => {
    const item = effectItem(tierSpell(source, key));
    const native = item?.system.target?.template?.size ?? item?.system.range?.value;
    return ruleValue(key, "radius", item ?? source, Number(native) || 30) ?? 30;
  };
  return sourcesInRange(target, radius, source => tierSpell(source.actor, key)
    && (source === target || source.disposition === target.disposition));
}

function effectItem(effect) {
  return readDocument(effect?.getFlag(MODULE, "tierSpell")?.item);
}

function receives(actor, key) {
  return tierSpell(actor, key) ?? tierSpell(auraSources(actor, key)[0]?.actor, key);
}

function originatingSpell(config, message) {
  const origin = message?.data?.system?.origin ?? config.origin;
  const source = payloadSource(typeof origin === "string" ? game.messages.get(origin) : origin);
  return source.item;
}

function wardSaves(config, _dialog, message) {
  const actor = config.subject;
  if (!actor || !config.rolls?.length) return;
  const spell = originatingSpell(config, message);
  if (!spell) return;
  const circle = spell.type === "spell" && receives(actor, "circle-of-power");
  const conditions = [...(spell.effects ?? [])].flatMap(effect => [...effect.statuses]);
  const purity = conditions.some(status => PURITY.includes(status)) && receives(actor, "aura-of-purity");
  if (circle || purity) for (const roll of config.rolls) (roll.options ??= {}).advantage = true;
}

function halve(summary, type) {
  if (!summary?.amount) return;
  for (const part of summary) {
    if (part.type !== type || part.value <= 0) continue;
    const active = part.active;
    const modifiers = [active.type, ...Object.values(active.special ?? {})];
    if (modifiers.some(rule => rule?.resistance)) continue;
    const vulnerability = modifiers.some(rule => rule?.vulnerability) ? 2 : 1;
    const next = Math.trunc(part.value / vulnerability / 2) * vulnerability;
    summary.amount -= part.value - next;
    part.value = next;
    (active.type ??= {}).resistance = true;
    active.multiplier /= 2;
  }
}

function auraProtection(actor, damages, options) {
  if (options.ignore === true || options.ignore?.resistance === true) return;
  if (receives(actor, "aura-of-life")) halve(damages, "necrotic");
  if (receives(actor, "aura-of-purity")) halve(damages, "poison");
}

function preventsMaxLoss(actor, _amount, changes, options) {
  if (!receives(actor, "aura-of-life")) return;
  options.dlaPaladinProtectMaximum = true;
  const key = "system.attributes.hp.tempmax";
  if (changes[key] < (actor.system.attributes.hp.tempmax ?? 0)) changes[key] = actor.system.attributes.hp.tempmax;
}

function statusProtection(effect) {
  if (effect.parent?.documentName !== "Actor" || !effect.statuses.has("diseased")) return;
  if (receives(effect.parent, "aura-of-purity")) return false;
}

function enchantment(item) {
  const data = item?.getFlag(MODULE, "tierEnchantment");
  if (!data || !automationEnabled("spells", readDocument(data.item) ?? item)) return;
  const caster = readDocument(data.caster);
  return caster?.effects.has(data.concentration) ? data : null;
}

function enchantedAttack(process, roll) {
  const data = enchantment(process.subject?.item);
  if (!data?.bonus) return;
  roll.data.dlaElementalAttack = data.bonus;
  roll.parts.push("@dlaElementalAttack");
}

function extraRoll(type, formula, key) {
  return { parts: [formula], data: {}, options: { type, types: [type], properties: ["mgc"], [key]: true } };
}

function addSpellRolls(config) {
  const item = config.subject?.item;
  if (item?.type !== "weapon" || !config.subject.actor || !config.rolls?.length) return;
  const data = enchantment(item);
  if (data?.dice && !config.rolls.some(roll => roll.options.dlaTierEnchant)) {
    config.rolls.push(extraRoll(data.element, data.dice, "dlaTierEnchant"));
  }
  const mantle = receives(config.subject.actor, "crusaders-mantle");
  if (mantle && !config.rolls.some(roll => roll.options?.dlaMantle)) {
    const roll = extraRoll("radiant", ruleValue("crusaders-mantle", "bonus", effectItem(mantle)), "dlaMantle");
    roll.data = mantle.parent?.getRollData?.() ?? {};
    config.rolls.push(roll);
  }
}

function elementalDamage(process, roll) {
  const data = enchantment(process.subject?.item);
  if (!roll.base || !data) return;
  if (data.bonus) {
    roll.data.dlaElementalDamage = data.bonus;
    roll.parts.push("@dlaElementalDamage");
  }
  roll.options.properties = [...new Set([...(roll.options?.properties ?? []), "mgc"])];
}

async function applyEnchantment(actor, item, effect, scaling) {
  const token = activeToken(actor);
  const sceneTargets = token ? targetTokens(token, 5, target => target.actor.isOwner && noTotalCover(token, target))
    .map(target => target.actor) : [];
  const choices = [...new Set([actor, ...sceneTargets])].flatMap(owner => owner.itemTypes.weapon
    .filter(weapon => !enchantment(weapon) && (item.system.identifier === "holy-weapon"
      || !weapon.system.properties.has("mgc"))));
  if (!choices.length) return warn("NoWeapon");
  const holy = item.system.identifier === "holy-weapon";
  const content = select("weapon", local("Weapon"), choices.map(weapon => [weapon.uuid, `${weapon.actor.name} · ${weapon.name}`]))
    + (holy ? "" : select("element", local("DamageType"), ELEMENTS.map(element => [element, CONFIG.DND5E.damageTypes[element].label])));
  const chosen = await form(item.name, content);
  const weapon = choices.find(entry => entry.uuid === chosen?.get("weapon"));
  if (!weapon?.isOwner || !actor.effects.has(effect.id)) return;
  const element = holy ? "radiant" : chosen.get("element");
  if (!holy && !ELEMENTS.includes(element)) return;
  const tier = scaling >= 4 ? 3 : scaling >= 2 ? 2 : 1;
  const bonus = holy ? 0 : tier + Math.trunc(ruleValue("elemental-weapon", "bonusOffset", item));
  const dice = holy ? ruleValue("holy-weapon", "damage", item) : bonus > 0 ? `${bonus}d4` : null;
  await weapon.setFlag(MODULE, "tierEnchantment", {
    caster: actor.uuid, item: item.uuid, concentration: effect.id, element, bonus, dice
  });
  const held = activeToken(weapon.actor);
  if (holy && held?.isOwner) {
    const previous = { bright: held.light.bright, dim: held.light.dim };
    const radius = ruleValue("holy-weapon", "light", item);
    const next = { bright: Math.max(previous.bright, toSceneDistance(held.parent.grid, radius)),
      dim: Math.max(previous.dim, toSceneDistance(held.parent.grid, radius * 2)) };
    await effect.setFlag(MODULE, "tierEnchantedLight", { token: held.uuid, previous, next });
    await held.update({ "light.bright": next.bright, "light.dim": next.dim });
  }
}

async function spellPostUse(activity, usage, results) {
  const { actor, item } = activity;
  const key = item.system.identifier;
  if (activity.id === "DlaTierHolyBurst") {
    const effect = tierSpell(actor, "holy-weapon");
    if (effect) await actor.endConcentration(effect.id);
    return;
  }
  if (!isPaladinSpell(item) || !automationEnabled("spells", item) || !actor.isOwner || (!AURAS.has(key) && !ENCHANTS.has(key))) return;
  const concentration = CONFIG.specialStatusEffects.CONCENTRATING;
  const effect = results.effects?.find(entry => entry.statuses.has(concentration));
  if (!effect) return;
  await effect.setFlag(MODULE, "tierSpell", { spell: key, actor: actor.uuid, item: item.uuid });
  if (ENCHANTS.has(key)) await applyEnchantment(actor, item, effect, Math.max(0, Number(usage.scaling) || 0));
}

async function lightEnded(effect, userId) {
  if (userId !== game.user.id) return;
  const light = effect.getFlag(MODULE, "tierEnchantedLight");
  if (!light) return;
  const target = readDocument(light.token);
  if (!target?.isOwner || target.light.bright !== light.next.bright || target.light.dim !== light.next.dim) return;
  await target.update({ "light.bright": light.previous.bright, "light.dim": light.previous.dim });
}

export function registerHigherSpellHooks(supported) {
  Hooks.on("dnd5e.postUseActivity", (activity, ...args) => {
    if (supported() && activity.item?.type === "spell") void runOnce(`${activity.uuid}.tier-spell`, () => spellPostUse(activity, ...args));
  });
  Hooks.on("dnd5e.preUseActivity", activity => {
    if (!supported() || !automationEnabled("spells", activity.item)) return;
    if (activity.id === "DlaTierAuraHeal1" && !tierSpell(activity.actor, "aura-of-vitality")) return warn("NeedSpellAura");
    if (activity.id === "DlaTierHolyBurst" && !tierSpell(activity.actor, "holy-weapon")) return warn("NeedSpellAura");
  });
  Hooks.on("dnd5e.preRollSavingThrowV2", (...args) => { if (supported()) wardSaves(...args); });
  Hooks.on("dnd5e.calculateDamage", (...args) => { if (supported()) auraProtection(...args); });
  Hooks.on("dnd5e.preApplyDamage", (...args) => { if (supported()) preventsMaxLoss(...args); });
  Hooks.on("preCreateActiveEffect", effect => { if (supported()) return statusProtection(effect); });
  Hooks.on("dnd5e.postBuildAttackRollConfig", (...args) => { if (supported()) enchantedAttack(...args); });
  Hooks.on("dnd5e.preRollDamageV2", config => { if (supported()) addSpellRolls(config); });
  Hooks.on("dnd5e.postBuildDamageRollConfig", (...args) => { if (supported()) elementalDamage(...args); });
  Hooks.on("deleteActiveEffect", (effect, _options, userId) => {
    if (supported()) void runOnce(`${effect.uuid}.tier-light`, () => lightEnded(effect, userId));
  });
  Hooks.on("combatTurnChange", (combat, previous, current) => {
    if (!supported() || !game.user.isActiveGM || !current?.round
      || (previous?.round === current.round && previous?.combatantId === current.combatantId)) return;
    const actor = combat.combatants.get(current.combatantId)?.actor;
    if (!actor || actor.system.attributes.hp?.value !== 0 || actor.statuses.has("dead")
      || ["construct", "undead"].includes(actor.system.details?.type?.value)) return;
    const aura = receives(actor, "aura-of-life");
    const value = aura && ruleValue("aura-of-life", "reviveHP", effectItem(aura));
    if (value > 0) void runOnce(`${actor.uuid}.life-aura`,
      () => actor.applyDamage([{ type: "healing", value }], { isDelta: true }));
  });
}
