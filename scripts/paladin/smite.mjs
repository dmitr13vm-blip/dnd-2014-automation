import { automationEnabled, requirementMode, ruleValue } from "../rule-config.mjs";
import { confirmRule, escape, form, local, readDocument, select, warn } from "./foundry.mjs";
import { creatureKind, isMeleeWeapon, MODULE, paladinLevel, smiteDice, spellSlots } from "./rules.mjs";

export function attackModeOf(attack) {
  const modes = [attack.rolls?.[0]?.options?.attackMode, attack.system?.mode];
  return modes.find(mode => typeof mode === "string" && (mode === "ranged" || mode.startsWith("thrown")))
    ?? modes.find(Boolean);
}

export function isRangedAttack(attack, activity) {
  const mode = attackModeOf(attack);
  return mode === "ranged" || mode?.startsWith("thrown") || activity.getActionType(mode)?.startsWith("r");
}

export async function offerDivineSmite(attack, activity, targets, { untargeted=false }={}) {
  const actor = activity.actor ?? attack.getAssociatedActor?.();
  const feature = actor?.itemTypes?.feat?.find(item => item.system.identifier === "divine-smite");
  const document = feature ?? actor;
  if (!actor?.isOwner || !automationEnabled("paladin", document) || !paladinLevel(actor) || !attack.isContentVisible
    || (!targets.length && !untargeted) || attack.getFlag(MODULE, "smiteUsed")) return;
  const rule = field => ruleValue("divine-smite", field, document);
  const mode = requirementMode(document);
  const unarmed = activity.item?.type === "weapon" && (activity.item.system.identifier === "unarmed-strike"
    || ["natural", "unarmed"].includes(activity.item.system.type?.value));
  const ranged = isRangedAttack(attack, activity);
  if (ranged && !rule("allowRanged")) return;
  const isMelee = !ranged && activity.getActionType(attack.system.mode) === "mwak";
  const allowedWeapon = (isMelee && isMeleeWeapon(activity.item)) || (isMelee && unarmed && rule("allowUnarmed"))
    || (!isMelee && activity.item?.type === "weapon" && rule("allowRanged"));
  const qualified = paladinLevel(actor) >= rule("minimumLevel");
  const slots = spellSlots(actor);
  if (mode === "strict" && (!qualified || !allowedWeapon || !slots.length)) return;
  const choices = slots.length ? slots : [{ key: "", level: Math.trunc(rule("freeSlotLevel")), value: 0 }];

  const critical = Boolean(attack.rolls[0]?.isCritical);
  const sides = Math.trunc(rule("die"));
  const damageType = rule("damageType");
  const damageLabel = globalThis.CONFIG?.DND5E?.damageTypes?.[damageType]?.label ?? damageType;
  const targetKinds = new Map(targets.map(target => [target.token, creatureKind(
    readDocument(target.token)?.actor ?? readDocument(target.actor))]));
  const [first] = targets;
  const detail = `<p>${escape(first ? local("SmitePrompt", { target: first.name }) : local("SmiteNoTarget"))}</p>`;
  const targetField = targets.length > 1
    ? select("target", local("Target"), targets.map(target => [target.token, target.name])) : "";
  const choice = await form(local("DivineSmite"), detail + targetField + select("slot", local("Slot"),
    choices.map(slot => {
      const label = slot.key === "pact" ? local("PactSlot") : slot.key ? local("Slot") : local("SmiteWithoutSlot");
      const dice = smiteDice(slot.level, targetKinds.get(first?.token), document) * (critical ? 2 : 1);
      const preview = targets.length < 2 ? ` · ${local("SmiteDice", { dice, sides, type: damageLabel })}` : "";
      return [slot.key, `${label} ${slot.level}${slot.key ? ` · ${slot.value}` : ""}${preview}`];
    })), { cancelLabel: local("SkipSmite"), modal: true });
  if (!choice) return;
  if (!await confirmRule(qualified, "WrongLevel", undefined, document)
    || !await confirmRule(allowedWeapon, "SmiteWeaponRequirement", undefined, document)) return;

  const target = targets.length === 1 ? first : targets.find(candidate => candidate.token === choice.get("target"));
  const selection = choices.find(candidate => candidate.key === choice.get("slot"));
  const slot = spellSlots(actor).find(value => value.key === selection?.key);
  if (!selection || (!target && !untargeted) || attack.getFlag(MODULE, "smiteUsed")) {
    warn("SmiteUnavailable");
    return;
  }
  if (!await confirmRule(!!slot, "SmiteUnavailable", undefined, document)) return;

  const dice = smiteDice(selection.level, targetKinds.get(target?.token), document);
  if (!dice) return;
  const combat = game.combats.active;
  return {
    actor, slot, target,
    roll: {
      parts: [`${dice}d${sides}`],
      data: {}, options: { type: damageType, types: [damageType], properties: ["mgc"] }
    },
    receipt: { actor: actor.uuid, time: game.time.worldTime, combat: combat?.id ?? null,
      round: combat?.round, turn: combat?.turn }
  };
}
