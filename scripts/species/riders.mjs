import { availableUses, escape, form, readDocument, select, spendUses } from "../paladin/foundry.mjs";
import { MODULE } from "../rule-config.mjs";
import { edition, tr } from "./choices.mjs";
import { speciesTrait } from "./traits.mjs";

const size = ["tiny", "sm", "med", "lg", "huge", "grg"];
const damageRoll = (formula, type) => ({ parts: [formula], options: { type, types: [type], properties: [] }, data: {} });
const level = actor => Number(actor.system.details?.level) || 1;
const species = actor => edition(actor.itemTypes?.race?.[0]);
const active = effect => !effect.disabled && !effect.isSuppressed && !effect.system?.expired;
const windowText = (item, english, russian) => form(item.name, `<p>${escape(tr(english, russian))}</p>`,
  { modal: true, cancelLabel: tr("Skip", "Пропустить") });

function turn() {
  const combat = game.combats.active;
  return combat?.started ? `${combat.id}.${combat.round}.${combat.turn}` : null;
}

function surprise(source, target) {
  const combat = game.combats.active;
  const item = speciesTrait(source, "surprise-attack");
  if (!item || !target || !combat?.started || combat.round !== 1) return;
  const sourcePos = combat.turns.findIndex(row => row.actor?.uuid === source.uuid);
  const targetPos = combat.turns.findIndex(row => row.actor?.uuid === target.uuid);
  if (sourcePos < 0 || targetPos < 0) return;
  const modern = species(source)?.book === "MPMM";
  if (modern && targetPos >= combat.turn) return { roll: damageRoll("2d6", "untyped") };
  if (!modern && sourcePos === combat.turn && target.statuses.has("surprised")
    && item.getFlag(MODULE, "speciesSurprise") !== combat.id) return { roll: damageRoll("2d6", "untyped"),
    commit: () => item.setFlag(MODULE, "speciesSurprise", combat.id) };
}

function damageType(activity) {
  const part = activity.item.system.damage?.base ?? activity.damage?.parts?.[0];
  return [...(part?.types ?? [])][0] ?? "untyped";
}

async function goblin(source, target, type) {
  if (!target || size.indexOf(source.system.traits.size) >= size.indexOf(target.system.traits.size)) return;
  const item = speciesTrait(source, "fury-of-the-small");
  if (!item || !availableUses(item) || !item.isOwner || (turn() && item.getFlag(MODULE, "speciesFuryTurn") === turn())) return;
  if (!await windowText(item, "Add Fury of the Small damage to the hit?", "Добавить урон «Ярости маленьких»?")) return;
  const modern = species(source)?.book === "MPMM";
  const amount = modern ? source.system.attributes.prof : level(source);
  return { roll: damageRoll(String(amount), type), commit: async () => {
    if (await spendUses(item, 1) && turn()) await item.setFlag(MODULE, "speciesFuryTurn", turn());
  } };
}

async function revelation(source, target) {
  if (!target) return;
  const mark = source.effects.find(effect => effect.getFlag(MODULE, "speciesRevelation") && active(effect));
  if (!mark?.isOwner || turn() && mark.getFlag(MODULE, "speciesRevelationTurn") === turn()) return;
  const form = mark.getFlag(MODULE, "speciesRevelation").form;
  const modern = species(source)?.book === "MPMM";
  const type = form === "necrotic-shroud" ? "necrotic" : "radiant";
  const amount = modern ? source.system.attributes.prof : level(source);
  if (!await windowText(mark, "Apply your transformation's bonus damage?", "Добавить урон от превращения?")) return;
  return { roll: damageRoll(String(amount), type), commit: async () => {
    if (turn()) await mark.setFlag(MODULE, "speciesRevelationTurn", turn());
  } };
}

export async function speciesRiders(activity, targets) {
  const actor = activity.actor;
  const actorType = activity.item.type;
  if (!actor?.isOwner || !["weapon", "spell", "feat"].includes(actorType)) return [];
  const target = readDocument(targets[0]?.token)?.actor;
  if (!target || !species(actor)) return [];
  const type = damageType(activity);
  const surpriseRider = surprise(actor, target);
  if (surpriseRider) surpriseRider.roll.options = { type, types: [type], properties: [] };
  return [surpriseRider, await goblin(actor, target, type), await revelation(actor, target)].filter(Boolean);
}

export async function empowerBite(attack, activity, targets, rolls) {
  const item = activity.item;
  if (item.getFlag(MODULE, "speciesActivity") !== "dhampir-bite" || !item.isOwner || !availableUses(item)) return;
  const actor = activity.actor;
  const token = readDocument(targets[0]?.token);
  const victim = token?.actor;
  if (!victim || ["construct", "undead"].includes(victim.system.details.type?.value)) return;
  const card = rolls[0]?.parent;
  const amount = rolls.filter(roll => roll.options.type === "piercing").reduce((sum, roll) => sum + roll.total, 0);
  if (!amount) return;
  const actual = victim.calculateDamage([{ type: "piercing", value: amount }], { originatingMessage: card })?.amount;
  if (!(actual > 0)) return;
  const response = await form(item.name, select("empower", tr("Empower the bite", "Усилить укус"), [
    ["skip", tr("Normal bite", "Обычный укус")], ["heal", tr(`Recover ${actual} HP`, `Восстановить ${actual} хитов`)],
    ["roll", tr(`Add ${actual} to the next attack or ability check`, `Добавить ${actual} к следующей атаке или проверке`)]
  ]), { modal: true });
  const result = response?.get("empower");
  if (!["heal", "roll"].includes(result) || !await spendUses(item, 1)) return;
  if (result === "heal") return actor.applyDamage([{ type: "healing", value: actual }], { invertHealing: true });
  await actor.setFlag(MODULE, "dhampirBiteBonus", { amount: actual, card: attack.id });
}
