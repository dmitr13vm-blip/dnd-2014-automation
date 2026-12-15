import { styleKnown } from "../classes/passives.mjs";
import { measureWithin } from "../geometry.mjs";
import { automationEnabled, MODULE, ruleValue } from "../rule-config.mjs";
import { activeToken, availableUses, escape, form, readDocument, runOnce, spendUses } from "../paladin/foundry.mjs";
import { isMeleeWeapon } from "../paladin/rules.mjs";
import { grappleAdvantage } from "./hits.mjs";
import { activeInvocation } from "./invocations.mjs";
import { feat, identifier, selected, text } from "./data.mjs";

const classStyleId = { thrown:"thrown-weapon-fighting", "two-weapon":"two-weapon-fighting", unarmed:"unarmed-fighting" };
const bps = new Set(["bludgeoning", "piercing", "slashing"]);
const equippedAt = (actor, type) => actor.itemTypes.equipment?.some(item => item.system.equipped && item.system.type.value === type);
const held = actor => actor.itemTypes.weapon?.filter(item => item.system.equipped && isMeleeWeapon(item)
  && !["natural", "unarmed"].includes(item.system.type.value) && identifier(item) !== "unarmed-strike") ?? [];
const origin = message => game.messages.get(message.data?.system?.origin);
const damageSpell = message => message.getAssociatedItem?.() ?? message.getOriginatingMessage?.()?.getAssociatedItem?.();
const rollsOf = process => process.rolls ?? [];
const has = (actor, key) => !!feat(actor, key);
const damageTypes = roll => new Set([roll.options?.type, ...(roll.options?.types ?? [])].filter(Boolean));

export function adeptDice(formula, modifier) {
  return formula.replace(/(^|[^\w@.])(\d*d\d+)(?![a-z0-9])/gi, `$1$2${modifier}`);
}

function elementalAdept(actor) {
  return actor?.itemTypes?.feat?.filter(item => identifier(item) === "elemental-adept" && automationEnabled("feats", item))
    .filter(item => selected(item)?.element) ?? [];
}

function modifyDamage(process, _dialog, message) {
  const { actor, item } = process.subject ?? {};
  if (!actor || !item) return;
  const base = rollsOf(process).find(roll => roll.base);
  const attack = origin(message);
  const power = attack?.getFlag(MODULE, "featPowerAttack");
  if (base && attack?.getFlag(MODULE, "featPolearm")) {
    base.parts[0] = "1d4";
    base.options.type = "bludgeoning";
    base.options.types = ["bludgeoning"];
  }
  if (base && power?.item === item.id && feat(actor, power.feat)) base.parts.push(String(power.damage));
  const selectedStyle = selected(feat(actor, "fighting-initiate"))?.style;
  const knows = key => selectedStyle===key || styleKnown(actor, classStyleId[key] ?? key);
  if (base && knows("dueling") && process.attackMode !== "twoHanded" && held(actor).length === 1 && held(actor)[0].id === item.id) {
    base.parts.push("2");
  }
  if (base && knows("great-weapon-fighting") && process.attackMode === "twoHanded" && isMeleeWeapon(item)) {
    base.parts[0] = adeptDice(base.parts[0], "ro<=2");
  }
  if (base && knows("thrown") && process.attackMode?.startsWith("thrown")) base.parts.push("2");
  if (base && knows("two-weapon") && process.attackMode?.endsWith("offhand") && base.data.mod > 0
    && !base.parts.some(part => part.includes("@mod"))) base.parts.push("@mod");
  if (base && activeInvocation(actor, "agonizing-blast") && identifier(item) === "eldritch-blast") base.parts.push("@abilities.cha.mod");
  if (base && has(actor, "tavern-brawler") && identifier(item) === "unarmed-strike" && !actor.classes?.monk
    && !has(actor, "dragon-hide") && !knows("unarmed")) base.parts[0] = "1d4";
  if (base && has(actor, "dragon-hide") && identifier(item) === "unarmed-strike" && !actor.classes?.monk) {
    base.parts[0] = "1d4";
    base.options.type = "slashing";
    base.options.types = ["slashing"];
  }
  if (base && knows("unarmed") && identifier(item) === "unarmed-strike" && !actor.classes?.monk) {
    base.parts[0] = !held(actor).length && !equippedAt(actor, "shield") ? "1d8" : "1d6";
  }
  if (item.type !== "spell") return;
  const selection = elementalAdept(actor);
  for (const roll of rollsOf(process)) {
    const type = roll.options?.type ?? (roll.options?.types?.length === 1 ? roll.options.types[0] : "");
    const adept = selection.find(item => selected(item).element === type);
    const minimum = adept && Math.trunc(ruleValue("elemental-adept", "minimum", adept));
    if (minimum > 1) roll.parts = roll.parts.map(part => adeptDice(part, `min${minimum}`));
    if (type === "fire" && has(actor, "flames-of-phlegethos") && !adept) {
      roll.parts = roll.parts.map(part => adeptDice(part, "ro1"));
    }
  }
}

function calculateDamage(actor, damages, options) {
  const message = options.originatingMessage;
  const attacker = message?.getAssociatedActor?.();
  const item = message && damageSpell(message);
  if (options.ignore !== true && options.ignore?.resistance !== true && attacker) {
    const bypass = item?.type === "spell" ? elementalAdept(attacker)
      .filter(feat => ruleValue("elemental-adept", "ignoreResistance", feat)).map(feat => selected(feat).element) : [];
    if (has(attacker, "poisoner")) bypass.push("poison");
    if (bypass.length) (options.ignore ??= {}).resistance = new Set([...(options.ignore?.resistance ?? []), ...bypass]);
  }
  const armorMaster = feat(actor, "heavy-armor-master");
  if (!armorMaster || !equippedAt(actor, "heavy") || item?.type !== "weapon") return;
  for (const damage of damages) {
    if (damage.value > 0 && bps.has(damage.type) && !damage.properties?.has?.("mgc")
      && !item.system.properties?.has("mgc")) damage.value = Math.max(0, damage.value - ruleValue("heavy-armor-master", "reduction", armorMaster));
  }
}

function configureAttack(config, _dialog, message) {
  const { actor, item } = config.subject ?? {};
  if (!actor || !item) return;
  grappleAdvantage(config, message);
  if (item.type==="weapon" && ["simpleR","martialR"].includes(item.system.type?.value)
    && styleKnown(actor,"archery") && selected(feat(actor,"fighting-initiate"))?.style!=="archery") {
    for (const roll of rollsOf(config)) roll.parts.push("2");
  }
  const power = message.data?.flags?.[MODULE]?.featPowerAttack;
  if (power?.item === item.id && feat(actor, power.feat)) for (const roll of rollsOf(config)) roll.parts.push(String(-power.penalty));
  const action = config.subject.getActionType?.(config.attackMode);
  const source = activeToken(actor);
  const targets = (message.data?.system?.targets ?? []).map(target => readDocument(target.token)).filter(Boolean);
  if (!source || targets.length !== 1) return;
  const target = targets[0];
  if (target.actor.effects.some(effect => effect.getFlag(MODULE, "featStormGiant") && !effect.disabled && !effect.system.expired)) {
    for (const roll of rollsOf(config)) roll.options.disadvantage = true;
  }
  if (actor.effects.some(effect => effect.getFlag(MODULE, "featCloudStrike")?.target === target.uuid)) {
    for (const roll of rollsOf(config)) roll.options.advantage = true;
  }
  if (has(target.actor, "alert") && !target.actor.statuses.has("unconscious") && actor.statuses.has("invisible")) {
    for (const roll of rollsOf(config)) if (!actor.statuses.has("hidden")) roll.options.advantage = false;
  }
  if (action === "rwak" && has(actor, "sharpshooter") || action === "rsak" && has(actor, "spell-sniper")) {
    const cover = target.actor.system.attributes.ac.cover;
    if ([2, 5].includes(cover)) {
      const descriptors = message.data.system.targets.map(descriptor =>
        descriptor.token === target.uuid ? { ...descriptor, ac: descriptor.ac - cover } : descriptor);
      foundry.utils.setProperty(message.data, "system.targets", descriptors);
    }
  }
  if (target.actor.effects.some(effect => effect.getFlag(MODULE, "featCrusher") && !effect.disabled && !effect.system.expired)) {
    for (const roll of rollsOf(config)) roll.options.advantage = true;
  }
  if (actor.effects.some(effect => (effect.getFlag(MODULE, "featSlasherCritical") || effect.getFlag(MODULE, "featStormStrike")) && !effect.disabled && !effect.system.expired)) {
    for (const roll of rollsOf(config)) roll.options.disadvantage = true;
  }
}

function installPowerAttack(supported) {
  const Attack = CONFIG.DND5E.activityTypes.attack.documentClass;
  const previous = Attack.prototype.rollAttack;
  Attack.prototype.rollAttack = async function (config={}, dialog={}, message={}) {
    if (!supported() || this.item.type !== "weapon" || config.dlaFeatAttack === false) return previous.call(this, config, dialog, message);
    const action = this.getActionType(config.attackMode);
    const isRangedWeapon = ["simpleR", "martialR"].includes(this.item.system.type.value);
    const proficient = this.item.system.proficiency?.hasProficiency ?? !!this.item.system.proficiency?.multiplier;
    const key = proficient && (isRangedWeapon && action === "rwak" ? "sharpshooter"
      : action === "mwak" && this.item.system.properties.has("hvy") ? "great-weapon-master" : "");
    const item = key && feat(this.actor, key);
    const penalty = item && ruleValue(key, "penalty", item);
    const damage = item && ruleValue(key, "damage", item);
    if (item && await form(item.name, `<p>${text(`Take −${penalty} to hit for +${damage} damage?`,
      `Получить −${penalty} к атаке за +${damage} урона?`)}</p>`,
      { modal: true, cancelLabel: text("Normal attack", "Обычная атака") })) {
      message = foundry.utils.mergeObject(message, { data: { flags: { [MODULE]: {
        featPowerAttack: { item: this.item.id, feat: key, penalty, damage }
      } } } });
    }
    return previous.call(this, config, dialog, message);
  };
}

function installAttackRerolls(supported) {
  const D20 = CONFIG.Dice.D20Roll;
  const previous = D20.buildEvaluate;
  D20.buildEvaluate = async function (rolls, config, message) {
    await previous.call(this, rolls, config, message);
    const { actor } = config.subject ?? {};
    const ability = message.data?.system?.ability ?? config.ability ?? rolls[0]?.options?.ability;
    const accuracy = supported() && config.hookNames?.includes("attack") && feat(actor, "elven-accuracy");
    const roll = rolls[0];
    if (!accuracy || !["dex", "int", "wis", "cha"].includes(ability) || !roll?.hasAdvantage) return;
    if (!await form(accuracy.name, `<p>${text("Reroll the lower d20?", "Перебросить меньший к20?")}</p>`, { modal: true })) return;
    const d20 = roll.d20;
    const rolled = await new Roll("1d20").evaluate();
    if (rolled.total > d20.total) {
      for (const result of d20.results) result.active = false;
      d20.results.push({ result: rolled.total, active: true });
      roll._total = roll._evaluateTotal();
    } else d20.results.push({ result: rolled.total, active: false });
  };
}

function installArmor(supported) {
  const Model = CONFIG.Actor?.dataModels?.character;
  const original = Model?.prototype.prepareDerivedData;
  if (!original) return;
  Model.prototype.prepareDerivedData = function (...args) {
    const actor = this.parent;
    if (!supported()) return original.apply(this, args);
    const ac = this.attributes.ac;
    const selectedStyle = selected(feat(actor, "fighting-initiate"))?.style;
    const knows = key => selectedStyle===key || styleKnown(actor, classStyleId[key] ?? key);
    if (ac?.formulas && has(actor, "dragon-hide")) ac.formulas.push({
      formula: "13 + @abilities.dex.mod", armored: false, label: feat(actor, "dragon-hide").name
    });
    if (ac?.formulas && knows("defense")) ac.formulas.push({
      formula: "@attributes.ac.armor + @attributes.ac.clamped.dex + 1", armored: true,
      label: text("Fighting Style: Defense", "Боевой стиль «Оборона»")
    });
    const moderate = has(actor, "medium-armor-master") && equippedAt(actor, "medium");
    if (ac?.formulas && moderate) ac.formulas.push({
      formula: "@attributes.ac.armor + min(@abilities.dex.mod, 3)" + (knows("defense") ? " + 1" : ""),
      armored: true, label: feat(actor, "medium-armor-master").name
    });
    if (ac) {
      const hasDual = has(actor, "dual-wielder") && held(actor).filter(weapon => !weapon.system.properties.has("two")).length === 2;
      const hasRevenant = has(actor, "revenant-blade") && held(actor).some(weapon => identifier(weapon) === "double-bladed-scimitar");
      if (hasDual || hasRevenant) ac.bonus = [ac.bonus, String(Number(hasDual) + Number(hasRevenant))].filter(Boolean).join(" + ");
    }
    return original.apply(this, args);
  };
}

function conditionHitDie(process) {
  const actor = process.subject;
  if (!has(actor, "durable") && !has(actor, "vigor-of-the-hill-giant")) return;
  const con = actor.system.abilities.con.mod;
  if (has(actor, "durable") && process.rolls[0]?.parts[0]) {
    process.rolls[0].parts[0] = `max(${Math.max(con * 2, 2)}, ${process.rolls[0].parts[0]})`;
  }
  if (has(actor, "vigor-of-the-hill-giant") && process.rest && con > 0) process.rolls[0]?.parts.push(String(con));
}

export function registerFeatCombat(supported) {
  Hooks.once("setup", () => { installPowerAttack(supported); installAttackRerolls(supported); installArmor(supported); });
  Hooks.on("dnd5e.preRollDamageV2", (...args) => { if (supported()) modifyDamage(...args); });
  Hooks.on("dnd5e.preCalculateDamage", (...args) => { if (supported()) calculateDamage(...args); });
  Hooks.on("dnd5e.preRollAttackV2", (...args) => { if (supported()) configureAttack(...args); });
  Hooks.on("dnd5e.preRollHitDieV2", process => { if (supported()) conditionHitDie(process); });
  Hooks.on("dnd5e.preRollConcentrationV2", process => {
    if (!supported()) return;
    const actor = process.subject;
    if (has(actor, "war-caster") || activeInvocation(actor, "eldritch-mind")) {
      for (const roll of rollsOf(process)) (roll.options ??= {}).advantage = true;
    }
  });
  Hooks.on("dnd5e.preRollSkillV2", process => {
    if (!supported()) return;
    const actor = process.subject;
    if (process.skill === "ste" && has(actor, "medium-armor-master") && equippedAt(actor, "medium")) {
      for (const roll of rollsOf(process)) (roll.options ??= {}).disadvantage = false;
    }
  });
}
