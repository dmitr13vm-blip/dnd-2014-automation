import { form, runOnce, select } from "../paladin/foundry.mjs";
import { isMeleeWeapon } from "../paladin/rules.mjs";
import { MODULE, requirementMode } from "../rule-config.mjs";
import { feat, identifier, text } from "./data.mjs";

function ownTurn(actor) {
  const combat = game.combats.active;
  return !combat?.started || combat.combatant?.actor?.uuid === actor.uuid;
}

const spentBonus = actor => actor.statuses.has("dlaBonusSpent");
const crossbows = new Set(["hand-crossbow", "light-crossbow", "heavy-crossbow"]);
const gun = weapon => ["firearm", "pistol", "musket"].includes(weapon.system.type.baseItem)
  || weapon.system.properties?.has("fir");

function stockAttack(item, predicate) {
  return item.actor.itemTypes.weapon.flatMap(weapon => {
    if (!weapon.system.equipped || !weapon.system.quantity || !predicate(weapon)) return [];
    return [...weapon.system.activities].filter(activity => activity.type === "attack");
  });
}

async function bonusAttack(item, predicate, label) {
  const { actor } = item;
  if (!ownTurn(actor) || spentBonus(actor) && requirementMode(item) === "strict") return;
  const attacks = stockAttack(item, predicate);
  if (!attacks.length) return;
  const choice = await form(item.name, select("attack", label, attacks.map(activity => [activity.uuid, activity.item.name])),
    { modal: true, cancelLabel: text("Skip", "Пропустить") });
  const attack = attacks.find(activity => activity.uuid === choice?.get("attack"));
  if (!attack) return;
  await attack.rollAttack({}, {}, { data: { flags: { [MODULE]: { featActivation: "bonus" } } } });
}

export function offerGreatWeapon(attack, activity, reason) {
  const actor = activity?.actor;
  const master = feat(actor, "great-weapon-master");
  if (!master?.isOwner || activity.item.type !== "weapon"
    || activity.getActionType(attack.system.mode) !== "mwak" || attack.getFlag(MODULE, "featGreatBonusOffered")) return;
  return runOnce(`${attack.id}.great-weapon-bonus`, async () => {
    if (!ownTurn(actor) || spentBonus(actor) || !attack.isOwner) return;
    await attack.setFlag(MODULE, "featGreatBonusOffered", reason);
    await bonusAttack(master, isMeleeWeapon, reason === "critical"
      ? text("Critical hit: Bonus attack", "Критическое попадание: бонусная атака")
      : text("Target dropped: Bonus attack", "Цель с 0 хитами: бонусная атака"));
  });
}

function loadingExemptions(attack) {
  const weapon = attack.parent;
  if (!weapon?.actor || weapon.type !== "weapon" || !attack.properties.has("lod")) return;
  const actor = weapon.actor;
  const id = identifier(weapon);
  if (crossbows.has(id) && feat(actor, "crossbow-expert") || gun(weapon) && feat(actor, "gunner")) {
    attack.properties.delete("lod");
  }
}

export function registerBonusAttacks(supported) {
  Hooks.once("setup", () => {
    const Model = CONFIG.Item?.dataModels?.weapon;
    const original = Model?.prototype.prepareDerivedData;
    if (!original) return;
    Model.prototype.prepareDerivedData = function (...args) {
      if (supported()) loadingExemptions(this);
      return original.apply(this, args);
    };
  });
  Hooks.on("dnd5e.postUseActivity", (activity, _usage, result) => {
    const item = activity.actor?.items.get(activity.item.id);
    if (!supported() || identifier(item) !== "crossbow-expert" || !feat(item.actor, "crossbow-expert") || !result.message) return;
    const eligible = [...game.messages].reverse().find(message => message.type === "attack"
      && message.getAssociatedActor()?.uuid === item.actor.uuid && message.timestamp <= result.message.timestamp
      && result.message.timestamp - message.timestamp < 120000 && message.getFlag(MODULE, "featActivation") !== "bonus"
      && message.getAssociatedItem()?.type === "weapon" && ["oneHanded", "thrown"].includes(message.system.mode));
    if (eligible || requirementMode(item) === "effects") {
      void runOnce(`${result.message.id}.hand-crossbow`, () =>
        bonusAttack(item, weapon => identifier(weapon) === "hand-crossbow", text("Hand crossbow attack", "Атака ручным арбалетом")));
    } else ui.notifications.warn(text("Attack with a one-handed weapon first.", "Сначала атакуйте одноручным оружием."));
  });
  Hooks.on("dnd5e.applyDamage", (actor, amount, options) => {
    if (!supported() || amount <= 0 || actor.system.attributes.hp.value > 0 || !options.featWasConscious) return;
    const origin = options.originatingMessage;
    const attack = origin?.getOriginatingMessage?.();
    if (attack?.type !== "attack" || attack.author?.id !== game.user.id) return;
    void offerGreatWeapon(attack, attack.getAssociatedActivity?.(), "zero");
  });
  Hooks.on("dnd5e.preApplyDamage", (actor, amount, _changes, options) => {
    if (supported() && amount > 0 && actor.system.attributes.hp.value > 0
      && feat(options.originatingMessage?.getAssociatedActor?.(), "great-weapon-master")) options.featWasConscious = true;
  });
}
