import { featRollMark, planMovement } from "../barbarian/effects.mjs";
import { measureWithin } from "../geometry.mjs";
import { reactionAvailable } from "../paladin/combat.mjs";
import { chooseFor } from "../paladin/decisions.mjs";
import { activeToken, availableUses, escape, form, readDocument, spendUses } from "../paladin/foundry.mjs";
import { isMeleeWeapon } from "../paladin/rules.mjs";
import { rollSpellSave } from "../paladin/spell-saves.mjs";
import { MODULE } from "../rule-config.mjs";
import { feat, giants, identifier, selected, text } from "./data.mjs";

const keyForTurn = () => {
  const combat = game.combats.active;
  return combat?.started ? `${combat.id}.${combat.round}.${combat.turn}` : null;
};
const current = item => item && (keyForTurn() === null || item.getFlag(MODULE, "featTurn") !== keyForTurn());
const used = async item => {
  const key = keyForTurn();
  if (key) await item.setFlag(MODULE, "featTurn", key);
};
const offer = (item, en, ru) => form(item.name, `<p>${escape(text(en, ru))}</p>`,
  { modal: true, cancelLabel: text("Skip", "Пропустить") });
const active = actor => !["incapacitated", "unconscious", "stunned", "petrified", "dead", "paralyzed"].some(id => actor.statuses.has(id));

export async function guardWithFeat(attack, activity, source, target, record) {
  if (attack.rolls[0].isCritical || !active(target.actor)) return false;
  const total = attack.rolls[0].total;
  const targetActor = target.actor;
  const melee = ["mwak", "msak"].includes(activity.getActionType(attack.system.mode));
  const duelist = feat(targetActor, "defensive-duelist");
  const finesse = targetActor.itemTypes.weapon?.some(weapon => weapon.system.equipped && weapon.system.properties.has("fin")
    && weapon.system.proficiency?.hasProficiency);
  const bonus = targetActor.system.attributes.prof;
  if (duelist && finesse && melee && total < record.ac + bonus && reactionAvailable(target)
    && await chooseFor(targetActor, "feat-defensive-duelist", { bonus }, { reaction: true })) return true;

  const options = [...target.parent.tokens].filter(token => token.actor && active(token.actor) && reactionAvailable(token)
    && (token.uuid === target.uuid || measureWithin(token, target, 5)) && !token.actor.statuses.has("blinded"));
  for (const token of options) {
    const owner = token.actor;
    const wings = feat(owner, "gift-of-metallic-dragon");
    const bonus = owner.system.attributes.prof;
    if (!wings?.isOwner || !availableUses(wings) || total >= record.ac + bonus) continue;
    if (await chooseFor(owner, "feat-metallic", { bonus }, { reaction: true }) && await spendUses(wings, 1)) return true;
  }

  const second = feat(targetActor, "second-chance");
  if (!second?.isOwner || !availableUses(second) || !reactionAvailable(target) || targetActor.statuses.has("blinded")
    || source.actor.statuses.has("invisible")) return false;
  if (!await chooseFor(targetActor, "feat-second-chance", {}, { reaction: true }) || !await spendUses(second, 1)) return false;
  const replacement = await attack.rolls[0].reroll();
  await replacement.toMessage({ flavor: second.name, speaker: attack.speaker });
  return replacement.isFumble || !replacement.isCritical && replacement.total < record.ac;
}

const rider = (formula, type) => ({ parts: [formula], data: {}, options: { type, types: [type], properties: [] } });
const hpDamage = async (item, value) => {
  if (value > 0) await item.actor.applyDamage([{ type: "healing", value }], { invertHealing: true });
};

function mainDamage(activity) {
  const parts = activity.damage?.parts ?? [];
  const first = parts[0] ?? activity.item.system.damage?.base;
  return [...(first?.types ?? [])][0] || "untyped";
}

async function afterGiant(item, key, target, attack) {
  const [, , , , ability] = giants[key];
  if (!ability || !target?.actor?.isOwner) return;
  const actor = item.actor;
  const dc = 8 + actor.system.attributes.prof + Math.max(actor.system.abilities.str.mod, actor.system.abilities.con.mod);
  const save = await rollSpellSave(target, { ability, dc, origin: attack, ruleDocument: item });
  if (!save || save.total >= dc) return;
  if (key === "hill") await target.actor.toggleStatusEffect("prone", { active: true });
  if (key === "stone") await planMovement(target, 10, { allowedActions: ["displace"], name: item.name });
  if (key === "cloud") {
    const source = activeToken(actor);
    if (source) await featRollMark(item, source, "featCloudStrike", { target: target.uuid }, [], [], 6);
  }
  if (key === "frost") await featRollMark(item, target, "featFrostStrike", {},
    [{ key: "system.attributes.movement.walk", value: "0", type: "override" }], [], 6);
  if (key === "storm") await featRollMark(item, target, "featStormStrike", {}, [], [], 6);
}

export async function featDamageRiders(attack, activity, targets, untargeted) {
  const actor = activity.actor;
  const action = activity.getActionType?.(attack.system.mode);
  if (!actor?.isOwner) return [];
  if (identifier(activity.item) === "keenness-of-the-stone-giant" && feat(actor, "keenness-of-the-stone-giant")) {
    const item = activity.item;
    const target = readDocument(targets[0]?.token);
    if (target?.actor.isOwner) {
      const dc = 8 + actor.system.attributes.prof + actor.system.abilities[selected(item)?.ability ?? "str"].mod;
      const roll = await rollSpellSave(target, { ability: "str", dc, origin: attack, ruleDocument: item });
      if (roll?.total < dc) await target.actor.toggleStatusEffect("prone", { active: true });
    }
    return [];
  }
  if (activity.item.type !== "weapon") return [];
  const target = readDocument(targets[0]?.token);
  const results = [];
  const type = mainDamage(activity);
  const critical = attack.rolls[0]?.isCritical;
  const giant = feat(actor, "strike-of-the-giants");
  const strike = selected(giant)?.giant;
  const eligible = action === "mwak" || attack.system.mode === "thrown";
  if (eligible && !untargeted && strike && current(giant) && availableUses(giant)
    && await offer(giant, "Add the selected giant strike to this hit?", "Применить выбранный удар великанов к попаданию?")) {
    const [, , formula, kind] = giants[strike];
    results.push({ roll: rider(formula, kind ?? type), commit: async () => {
      if (!await spendUses(giant, 1)) return;
      await used(giant);
      await afterGiant(giant, strike, target, attack);
    } });
  }
  const scion = feat(actor, "baleful-scion");
  if (current(scion) && availableUses(scion)
    && await offer(scion, "Add necrotic damage and restore hit points?", "Добавить некротический урон и восстановить хиты?")) {
    const result = { roll: rider("1d6", "necrotic"), commit: async roll => {
      if (await spendUses(scion, 1)) {
        await used(scion);
        await hpDamage(scion, roll?.total);
      }
    } };
    results.push(result);
  }
  const order = feat(actor, "agent-of-order");
  if (current(order) && availableUses(order) && target
    && await offer(order, "Use the Stasis Strike?", "Применить удерживающий удар?")) {
    results.push({ roll: rider("1d8", "force"), commit: async () => {
      if (!await spendUses(order, 1)) return;
      await used(order);
      const dc = 8 + actor.system.attributes.prof + actor.system.abilities[selected(order)?.ability ?? "str"].mod;
      const save = await rollSpellSave(target, { ability: "wis", dc, origin: attack, ruleDocument: order });
      if (target.actor.isOwner && save?.total < dc) await featRollMark(order, target, "featStasis", {}, [], ["restrained"], 6);
    } });
  }
  const fury = feat(actor, "orcish-fury");
  const die = activity.damage?.parts[0]?.denomination ?? activity.item.system.damage?.base?.denomination;
  if (fury && die && availableUses(fury) && await offer(fury, "Add one weapon die?", "Добавить одну кость оружия?")) {
    results.push({ roll: rider(`1d${die}`, type), commit: () => spendUses(fury, 1) });
  }
  if (target?.actor?.isOwner) {
    const crusher = feat(actor, "crusher");
    if (crusher && type === "bludgeoning" && critical) await featRollMark(crusher, target, "featCrusher", {}, [], [], 6);
    const slasher = feat(actor, "slasher");
    if (slasher && type === "slashing") {
      if (critical) await featRollMark(slasher, target, "featSlasherCritical", {}, [], [], 6);
      if (current(slasher) && await offer(slasher, "Reduce the target’s speed?", "Уменьшить скорость цели?")) {
        await used(slasher);
        const entries = ["walk", "fly", "swim", "climb", "burrow"]
          .map(speed => ({ key: `system.attributes.movement.${speed}`, type: "add", value: "-10" }));
        await featRollMark(slasher, target, "featSlasher", {}, entries, [], 6);
      }
    }
    const knight = feat(actor, "knight-of-the-sword");
    if (current(knight) && availableUses(knight) && await offer(knight, "Use Demoralizing Strike?", "Применить деморализующий удар?")
      && await spendUses(knight, 1)) {
      await used(knight);
      const dc = 8 + actor.system.attributes.prof + actor.system.abilities[selected(knight)?.ability ?? "cha"].mod;
      const save = await rollSpellSave(target, { ability: "wis", dc, origin: attack, ruleDocument: knight });
      if (save) await featRollMark(knight, target, "featKnightSword", {}, [], save.total < dc ? ["frightened"] : [], 12);
    }
    if (crusher && type === "bludgeoning" && current(crusher)) {
      const order = ["tiny", "sm", "med", "lg", "huge", "grg"];
      if (order.indexOf(target.actor.system.traits.size) - order.indexOf(actor.system.traits.size) <= 1
        && await offer(crusher, "Move the target 5 feet?", "Переместить цель на 5 футов?")) {
        if (await planMovement(target, 5, { allowedActions: ["displace"], name: crusher.name })) await used(crusher);
      }
    }
  }
  return results;
}

export function grappleAdvantage(process, message) {
  const source = activeToken(process.subject?.actor);
  if (!source || !feat(source.actor, "grappler")) return;
  const target = readDocument(message.data?.system?.targets?.[0]?.token);
  if (!target?.actor.effects.some(effect => effect.statuses.has("grappled") && (effect.getFlag(MODULE, "featGrapple")?.holder === source.uuid
      || effect.getFlag(MODULE, "barbarianGrapple")?.source === source.uuid))) return;
  for (const roll of process.rolls) roll.options.advantage = true;
}
