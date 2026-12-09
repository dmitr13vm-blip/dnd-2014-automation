import { measureDistance, measureWithin, toSceneDistance } from "../geometry.mjs";
import { activeInvocation } from "./invocations.mjs";
import { featRollMark } from "../barbarian/effects.mjs";
import { reactionAvailable } from "../paladin/combat.mjs";
import { chooseFor } from "../paladin/decisions.mjs";
import { activeToken, form, noTotalCover, readDocument, runOnce, select, targetDescriptor, teleportMovement } from "../paladin/foundry.mjs";
import { isMeleeWeapon } from "../paladin/rules.mjs";
import { MODULE } from "../rule-config.mjs";
import { feat, identifier, text } from "./data.mjs";

const currentTurn = () => {
  const combat = game.combats.active;
  return combat?.started ? `${combat.id}.${combat.round}.${combat.turn}` : null;
};
const ready = (item, key) => item && (!currentTurn() || item.getFlag(MODULE, key) !== currentTurn());
const noteUse = async (item, key) => {
  const turn = currentTurn();
  if (turn) await item.setFlag(MODULE, key, turn);
};
const rollOrigin = message => game.messages?.get(message?.data?.system?.origin);
const incap = ["dead", "unconscious", "incapacitated", "petrified", "stunned", "paralyzed"];
const polearms = new Set(["glaive", "halberd", "quarterstaff", "pike", "spear"]);

export function damageRerolls(config) {
  const { item, actor } = config.subject ?? {};
  if (!actor || item?.type !== "weapon") return;
  const base = config.rolls.find(roll => roll.base);
  if (!base) return;
  const type = base.options.type ?? base.options.types?.[0];
  const polearm = base.parts[0];
  if (!polearm?.match(/\d*d\d+/i)) return;
  base.options.featWeaponDie = { type, item: item.id, formula: polearm };
  if (type === "piercing" && feat(actor, "piercer")) {
    base.options.critical ??= {};
    base.options.critical.bonusDice = Number(base.options.critical.bonusDice ?? 0) + 1;
  }
}

async function rerollDice(roll, dice, selected) {
  for (const id of selected) {
    const { die, result } = dice[id];
    const replacement = await new Roll(`1d${die.faces}`).evaluate();
    result.active = false;
    die.results.push({ result: replacement.total, active: true });
  }
  roll._total = roll._evaluateTotal();
}

function installDice(supported) {
  const Damage = CONFIG.Dice.DamageRoll;
  const previous = Damage.buildEvaluate;
  Damage.buildEvaluate = async function (rolls, config, message) {
    await previous.call(this, rolls, config, message);
    if (!supported()) return;
    const { actor, item } = config.subject ?? {};
    const roll = rolls.find(roll => roll.options.featWeaponDie?.item === item?.id);
    if (!actor?.isOwner || !roll) return;
    const die = roll.dice[0];
    const regular = die?.results.filter(result => result.active).slice(0, parseInt(roll.options.featWeaponDie.formula, 10) || 1)
      .map(result => ({ die, result }));
    if (!regular?.length) return;
    const savage = feat(actor, "savage-attacker");
    const action = config.subject.getActionType(config.attackMode);
    if (ready(savage, "savageAttackTurn") && action === "mwak" && await form(savage.name,
      `<p>${text("Reroll the weapon dice and choose a total?", "Перебросить кости оружия и выбрать итог?")}</p>`, { modal: true })) {
      const alternate = await Promise.all(regular.map(() => new Roll(`1d${die.faces}`).evaluate()));
      const total = regular.reduce((sum, { result }) => sum + result.result, 0);
      const alternative = alternate.reduce((sum, rolled) => sum + rolled.total, 0);
      const result = await form(savage.name, select("dice", text("Weapon dice", "Кости оружия"),
        [["keep", String(total)], ["use", String(alternative)]]), { modal: true });
      if (result?.get("dice") === "use") {
        for (const [index, { result }] of regular.entries()) {
          result.active = false;
          die.results.push({ result: alternate[index].total, active: true });
        }
        roll._total = roll._evaluateTotal();
      }
      await noteUse(savage, "savageAttackTurn");
    }
    const piercer = feat(actor, "piercer");
    if (roll.options.featWeaponDie.type !== "piercing" || !ready(piercer, "piercerTurn")) return;
    const dice = roll.dice.flatMap(die => die.results.filter(result => result.active).map(result => ({ die, result })));
    const response = await form(piercer.name, select("die", text("Reroll one damage die", "Перебросить одну кость урона"),
      [["", text("Keep dice", "Оставить бросок")], ...dice.map(({ die, result }, index) =>
        [String(index), `d${die.faces} · ${result.result}`])]), { modal: true });
    const index = response?.get("die");
    if (!index || !dice[index]) return;
    await rerollDice(roll, dice, [index]);
    await noteUse(piercer, "piercerTurn");
  };
}

function saveBonuses(process, _dialog, message) {
  const actor = process.subject;
  const delver = feat(actor, "dungeon-delver");
  const slayer = feat(actor, "mage-slayer");
  const shield = feat(actor, "shield-master");
  const infernal = feat(actor, "infernal-constitution");
  if (!delver && !slayer && !shield && !infernal) return;
  const origin = rollOrigin(message);
  const source = origin?.getAssociatedToken?.();
  const target = activeToken(actor);
  const item = origin?.getAssociatedItem?.() ?? readDocument(message.data?.flags?.[MODULE]?.spellSave?.item);
  const trap = item?.getFlag?.(MODULE, "trap") || /\[trap\]/i.test(item?.name ?? "");
  const poison = item?.effects?.some(effect => effect.statuses.has("poisoned"));
  const single = !origin?.system.target?.template?.type && origin?.system.targets?.length === 1;
  const equippedShield = actor.itemTypes.equipment?.find(item => item.system.equipped && item.system.type.value === "shield");
  for (const config of process.rolls ?? []) {
    if (delver && trap || infernal && poison
      || slayer && item?.type === "spell" && source && target && measureWithin(source, target, 5)) {
      (config.options ??= {}).advantage = true;
    }
    if ((config.options?.ability ?? process.ability) === "dex" && shield && single && equippedShield) {
      const ac = actor.system.attributes.ac.shield;
      if (Number.isFinite(ac) && ac) config.parts.push(String(ac));
    }
  }
}

function weaponChoices(token, target, predicate=()=>true) {
  if (!token?.actor || token.parent !== target?.parent || !noTotalCover(token, target)) return [];
  return token.actor.itemTypes.weapon.flatMap(weapon => {
    if (!weapon.system.equipped || !weapon.system.quantity || !isMeleeWeapon(weapon) || !predicate(weapon)) return [];
    if (!measureWithin(token, target, weapon.system.range?.reach || (weapon.system.properties.has("rch") ? 10 : 5))) return [];
    return [...weapon.system.activities].filter(activity => activity.type === "attack");
  });
}

const observe = (source, target) => source?.actor && target?.actor && !target.hidden && !target.actor.statuses.has("invisible")
  && ![...incap, "blinded"].some(key => source.actor.statuses.has(key)) && noTotalCover(source, target);

async function counter(token, target, key, onlyPolearm=false) {
  if (!reactionAvailable(token) || !observe(token, target)) return;
  const mobile = target.actor.getFlag(MODULE, "featMobileAttacks");
  if (mobile?.turn === currentTurn() && mobile.targets.includes(token.uuid) && key === "feat-polearm") return;
  const attacks = weaponChoices(token, target, weapon => !onlyPolearm || polearms.has(identifier(weapon)));
  if (!attacks.length) return;
  await chooseFor(token.actor, key, { token: target.uuid, target: target.name }, {
    reaction: true, choices: attacks.map(a => ({ id: a.uuid, name: a.item.name }))
  });
}

export async function rollFeatCounter(actor, activityUuid, targetUuid, tag) {
  const target = readDocument(targetUuid);
  const source = activeToken(actor);
  const activity = weaponChoices(source, target).find(attack => attack.uuid === activityUuid);
  if (!actor.isOwner || !activity) return;
  await activity.rollAttack({}, {}, { data: { system: { targets: [targetDescriptor(target)] }, flags: { [MODULE]: {
    featActivation: "reaction", ...(tag === "feat-polearm" ? { paladinOpportunity: true } : {})
  } } } });
}

function monitorAttack(message, activity) {
  const source = message.getAssociatedToken?.() ?? activeToken(activity.actor);
  if (!source) return;
  const targets = message.system.evaluatedTargets ?? [];
  if (activity.getActionType(message.system.mode) === "mwak" && feat(source.actor, "mobile") && currentTurn()) {
    const value = source.actor.getFlag(MODULE, "featMobileAttacks");
    const ids = new Set(value?.turn === currentTurn() ? value.targets : []);
    for (const target of targets) ids.add(target.token);
    if (ids.size && source.actor.isOwner) void source.actor.setFlag(MODULE, "featMobileAttacks", { turn: currentTurn(), targets: [...ids] });
  }
  for (const token of source.parent.tokens) {
    if (!token.actor || !targets.length || token.uuid === source.uuid || !feat(token.actor, "sentinel")
      || !measureWithin(source, token, 5) || !targets.some(target =>
        target.token !== token.uuid && !feat(readDocument(target.token)?.actor, "sentinel"))) continue;
    void runOnce(`${message.id}.${token.id}.sentinel-response`, () => counter(token, source, "feat-sentinel"));
  }
}

function spellAttackRange(activity) {
  const item = activity.item;
  const source = activity.range;
  if (item.type !== "spell" || activity.type !== "attack" || source?.units !== "ft" || !Number(source.value)
    || item.getFlag(MODULE, "featRangeAdjusted")) return;
  const spear = identifier(item) === "eldritch-blast" && activeInvocation(activity.actor, "eldritch-spear");
  const sniper = feat(activity.actor, "spell-sniper");
  if (!spear && !sniper) return;
  const distant = item.getFlag(MODULE, "metamagic")?.key === "distant";
  const value = String((spear ? (distant ? 600 : 300) : Number(source.value)) * (sniper ? 2 : 1));
  const key = Object.hasOwn(activity._source.range ?? {}, "override")
    ? `system.activities.${activity.id}.range` : "system.range";
  item.updateSource({ [key]: { ...source, value, override: true }, [`flags.${MODULE}.featRangeAdjusted`]: true });
}

function spellCast(result) {
  const source = result.message?.getAssociatedToken?.();
  if (!source) return;
  for (const token of source.parent.tokens) {
    if (token.uuid === source.uuid || !feat(token.actor, "mage-slayer") || !measureWithin(token, source, 5)) continue;
    void runOnce(`${result.message.id}.${token.id}.mage-slayer`, () => counter(token, source, "feat-mage-slayer"));
  }
}

export async function sentinelHit(attack, activity, targets) {
  const item = feat(activity.actor, "sentinel");
  if (!item || !attack.getFlag(MODULE, "paladinOpportunity")) return;
  for (const record of targets) {
    const token = readDocument(record.token);
    if (!token?.actor?.isOwner) continue;
    await featRollMark(item, token, "featSentinelStop", {}, ["walk", "fly", "swim", "climb", "burrow"]
      .map(speed => ({ key: `system.attributes.movement.${speed}`, type: "override", value: "0" })), [], 6);
  }
}

function polearmEntry(token, movement) {
  if (!game.user.isActiveGM || !token.actor || teleportMovement(movement)
    || !game.combats.active?.started || game.combats.active.scene && game.combats.active.scene !== token.parent) return;
  const path = movement.passed?.waypoints ?? [];
  if (path.length < 2 || path.slice(1).every(waypoint => ["displace", "fall"].includes(waypoint.action))) return;
  for (const source of token.parent.tokens) {
    if (source.uuid === token.uuid || source.disposition === token.disposition || !feat(source.actor, "polearm-master")) continue;
    const transition = weaponChoices(source, token, weapon => polearms.has(identifier(weapon))).some(attack => {
      const reach = attack.item.system.range.reach || (attack.item.system.properties.has("rch") ? 10 : 5);
      const limit = toSceneDistance(token.parent.grid, reach);
      return measureDistance(source, token, { to: path[0] }) > limit && measureWithin(source, token, reach);
    });
    if (transition) void runOnce(`${source.uuid}.${token.uuid}.reach-entry`, () => counter(source, token, "feat-polearm", true));
  }
}

function surprise(effect, data) {
  const actor = effect.parent;
  if (actor?.documentName !== "Actor" || actor.statuses?.has("unconscious") || !feat(actor, "alert")) return;
  const statuses = new Set(data.statuses ?? effect.statuses ?? []);
  if (statuses.has("surprised")) return false;
}

export function registerAdvancedFeatCombat(supported) {
  Hooks.once("setup", () => installDice(supported));
  Hooks.on("dnd5e.preRollDamageV2", process => { if (supported()) damageRerolls(process); });
  Hooks.on("dnd5e.preRollSavingThrowV2", (...args) => { if (supported()) saveBonuses(...args); });
  Hooks.on("moveToken", (token, movement) => { if (supported()) polearmEntry(token, movement); });
  Hooks.on("preCreateActiveEffect", (effect, data) => { if (supported()) return surprise(effect, data); });
  Hooks.on("dnd5e.postRollAttack", (rolls, { subject }) => {
    const chat = rolls[0]?.parent;
    if (supported() && chat?.author?.id === game.user.id && subject?.actor) monitorAttack(chat, subject);
  });
  Hooks.on("dnd5e.preUseActivity", activity => { if (supported()) spellAttackRange(activity); });
  Hooks.on("dnd5e.postUseActivity", (activity, _usage, result) => {
    if (supported() && activity.item.type === "spell") spellCast(result);
  });
  Hooks.on("dnd5e.preRollConcentrationV2", (process, _dialog, message) => {
    const attacker = rollOrigin(message)?.getAssociatedActor?.();
    if (!supported() || !feat(attacker, "mage-slayer")) return;
    for (const roll of process.rolls) (roll.options ??= {}).disadvantage = true;
  });
}
