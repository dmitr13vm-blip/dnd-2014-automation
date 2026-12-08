import { escape, form, local, readDocument, select, warn } from "./foundry.mjs";
import { creatureKind, isMeleeWeapon, MODULE, paladinLevel, smiteDice, spellSlots } from "./rules.mjs";

export async function offerDivineSmite(attack, activity, targets) {
  const actor = activity.actor ?? attack.getAssociatedActor?.();
  if (!actor?.isOwner || paladinLevel(actor) < 2 || !attack.isContentVisible || !isMeleeWeapon(activity.item)
    || activity.getActionType(attack.system.mode) !== "mwak" || attack.getFlag(MODULE, "smiteUsed")) return;
  const slots = spellSlots(actor);
  if (!slots.length) return;

  const critical = Boolean(attack.rolls[0]?.isCritical);
  const targetKinds = new Map(targets.map(target => [target.token, creatureKind(
    readDocument(target.token)?.actor ?? readDocument(target.actor))]));
  const [first] = targets;
  const detail = `<p>${escape(local("SmitePrompt", { target: first.name }))}</p>`;
  const targetField = targets.length > 1
    ? select("target", local("Target"), targets.map(target => [target.token, target.name])) : "";
  const choice = await form(local("DivineSmite"), detail + targetField + select("slot", local("Slot"),
    slots.map(slot => {
      const label = slot.key === "pact" ? local("PactSlot") : local("Slot");
      const dice = smiteDice(slot.level, targetKinds.get(first.token)) * (critical ? 2 : 1);
      const preview = targets.length === 1 ? ` · ${local("SmiteDice", { dice })}` : "";
      return [slot.key, `${label} ${slot.level} · ${slot.value}${preview}`];
    })), { cancelLabel: local("SkipSmite"), modal: true });
  if (!choice) return;

  const target = targets.length === 1 ? first : targets.find(candidate => candidate.token === choice.get("target"));
  const slot = spellSlots(actor).find(value => value.key === choice.get("slot"));
  if (!slot || !target || attack.getFlag(MODULE, "smiteUsed")) {
    warn("SmiteUnavailable");
    return;
  }
  const combat = game.combats.active;
  return {
    actor, slot, target,
    roll: {
      parts: [`${smiteDice(slot.level, targetKinds.get(target.token))}d8`],
      data: {}, options: { type: "radiant", types: ["radiant"], properties: ["mgc"] }
    },
    receipt: { actor: actor.uuid, time: game.time.worldTime, combat: combat?.id ?? null,
      round: combat?.round, turn: combat?.turn }
  };
}
