import { optionAllowed, sourceAllowed } from "../sources.mjs";
import { noteSpent } from "./turn-actions.mjs";
import { requirementMode, ruleValue } from "../rule-config.mjs";
import { styleItem, MODULE, equipped, legacyFeature, paladinLevel } from "./rules.mjs";
import { reserveReaction } from "./combat.mjs";
import {
  activeToken, confirmRule, availableUses, escape, form, local, noTotalCover,
  paladinDocuments, readDocument, select, targetTokens, warn
} from "./foundry.mjs";

export function paladinOptions() {
  return optionAllowed("paladin");
}

const spellPack = () => game.packs.get(`${MODULE}.paladin-spells-2014`);

export async function blessedWarrior(actor) {
  if (!optionAllowed("paladin", "blessed-warrior")) return;
  const documents = (await spellPack()?.getDocuments() ?? []).filter(spell => sourceAllowed(spell) && spell.getFlag(MODULE, "blessedWarriorSpell"));
  const old = actor.itemTypes.spell.filter(spell => spell.getFlag(MODULE, "blessedWarriorPrepared"));
  const existing = new Set(old.map(spell => spell.system.identifier));
  const level = paladinLevel(actor);
  if (existing.size === 2 && actor.getFlag(MODULE, "blessedWarriorLevel") === level) return warn("CantripsAlreadySelected");
  const switches = documents.map(spell => `<label class="form-group">
    <input type="checkbox" name="spell" value="${escape(spell.id)}" ${existing.has(spell.system.identifier) ? "checked" : ""}>
    ${escape(spell.name)}</label>`).join("");
  const choice = await form(local("Style.blessed-warrior"), switches);
  if (!choice) return;
  const ids = new Set(choice.getAll("spell"));
  const selected = documents.filter(spell => ids.has(spell.id));
  if (selected.length !== 2) return warn("TwoCantrips");
  const keep = new Set(selected.map(spell => spell.system.identifier));
  const added = selected.filter(spell => !existing.has(spell.system.identifier)).map(spell => {
    const data = spell.toObject();
    delete data._id;
    data._stats = { compendiumSource: spell.uuid };
    Object.assign(data.system, { prepared: 2, ability: "cha", sourceItem: "class:paladin", method: "spell" });
    data.flags[MODULE].blessedWarriorPrepared = true;
    return data;
  });
  if (existing.size === 2 && added.length > 1) return warn("OneCantripReplacement");
  const removed = old.filter(spell => !keep.has(spell.system.identifier));
  if (added.length) await actor.createEmbeddedDocuments("Item", added);
  if (removed.length) await actor.deleteEmbeddedDocuments("Item", removed.map(spell => spell.id));
  if (added.length || removed.length) await actor.setFlag(MODULE, "blessedWarriorLevel", level);
}

export async function ensureHarness(actor) {
  if (!optionAllowed("paladin", "harness-divine-power") || !actor.isOwner || paladinLevel(actor) < 3 || legacyFeature(actor, "harness-divine-power")) return;
  const documents = await paladinDocuments({ type: "feat" });
  const feature = documents.find(item => item.system.identifier === "harness-divine-power");
  if (!feature) return;
  const data = feature.toObject();
  delete data._id;
  data._stats = { compendiumSource: feature.uuid };
  await actor.createEmbeddedDocuments("Item", [data]);
}

export async function offerTashaOptions(actor, replaceStyle) {
  if (!paladinOptions() || !actor.isOwner) return;
  const level = paladinLevel(actor);
  if (optionAllowed("paladin", "additional-spells") && level >= 2 && actor.getFlag(MODULE, "tashaExpandedSpells") === undefined) {
    const accepted = await form(local("TashaExpanded"), `<p>${escape(local("TashaExpandedPrompt"))}</p>`,
      { modal: true, cancelLabel: local("SkipChoice") });
    await actor.setFlag(MODULE, "tashaExpandedSpells", !!accepted);
  }

  if (optionAllowed("paladin", "harness-divine-power") && level >= 3 && !legacyFeature(actor, "harness-divine-power") && actor.getFlag(MODULE, "tashaHarness") === undefined) {
    const accepted = await form(local("HarnessDivinePower"), `<p>${escape(local("HarnessChoice"))}</p>`,
      { modal: true, cancelLabel: local("SkipChoice") });
    if (accepted) await ensureHarness(actor);
    await actor.setFlag(MODULE, "tashaHarness", !!accepted);
  }

  if (actor.itemTypes.feat.some(item => item.getFlag(MODULE, "paladinStyle") === "blessed-warrior")
    && actor.getFlag(MODULE, "blessedWarriorLevel") !== level) await blessedWarrior(actor);

  const styles = actor.itemTypes.feat.some(item => item.getFlag(MODULE, "paladinStyle"));
  if (!optionAllowed("paladin", "martial-versatility") || ![4, 8, 12, 16, 19].includes(level) || !styles
    || (actor.getFlag(MODULE, "tashaVersatilityOffered") ?? []).includes(level)) return;
  await actor.setFlag(MODULE, "tashaVersatilityOffered", [...(actor.getFlag(MODULE, "tashaVersatilityOffered") ?? []), level]);
  const decision = await form(local("MartialVersatility"), `<p>${escape(local("MartialVersatilityPrompt"))}</p>`,
    { modal: true, cancelLabel: local("SkipChoice") });
  if (decision) await replaceStyle(actor);
}

function spentSlots(actor) {
  const cap = Math.ceil(actor.system.attributes.prof / 2);
  return Object.entries(actor.system.spells ?? {}).flatMap(([key, slot]) => {
    const level = key === "pact" ? slot.level : Number(/^spell([1-9])$/.exec(key)?.[1]);
    return Number.isInteger(level) && level > 0 && level <= cap && slot.value < slot.max
      ? [{ key, level, value: slot.value }] : [];
  });
}

export async function harnessDivinePower(item) {
  const actor = item.actor;
  const pool = legacyFeature(actor, "channel-divinity");
  if (!pool || !availableUses(pool) || !availableUses(item)) return warn("NoUses");
  const choices = spentSlots(actor);
  if (!choices.length) return warn("NoRecoverableSlots");
  const result = await form(local("HarnessDivinePower"), select("slot", local("Slot"),
    choices.map(slot => [slot.key, `${slot.key === "pact" ? local("PactSlot") : local("Slot")} ${slot.level}`])));
  const selected = spentSlots(actor).find(value => value.key === result?.get("slot"));
  if (!selected || !availableUses(pool) || !availableUses(item)) return;

  // Commit both linked item counters together on the same actor.
  await actor.updateEmbeddedDocuments("Item", [item, pool].map(entry => ({
    _id: entry.id, "system.uses.spent": (entry.system.uses.spent ?? 0) + 1
  })));
  await actor.update({ [`system.spells.${selected.key}.value`]: selected.value + 1 });
  await noteSpent(actor, "bonus");
  ui.notifications.info(local("SlotRestored", { level: selected.level }));
}

function interceptionEquipped(actor) {
  return equipped(actor, ["shield"]) || actor.itemTypes.weapon?.some(item =>
    item.system.equipped && !["natural", "unarmed"].includes(item.system.type?.value));
}

function selectableDamage(message, source, style) {
  if (message.type !== "damage" || !message.isContentVisible) return [];
  const activity = message.getAssociatedActivity();
  if (activity?.type !== "attack") return [];
  const attacker = activeToken(message.getAssociatedActor());
  if (!attacker || attacker === source || attacker.parent !== source.parent || attacker.actor.statuses.has("invisible")
    || !noTotalCover(source, attacker) || source.actor.statuses.has("blinded")) return [];
  const uuidSet = new Set(message.system.targets.map(target => target.token));
  return targetTokens(source, requirementMode(style) === "strict" ? ruleValue("interception", "range", style, 5) : Infinity,
    token => token !== source && uuidSet.has(token.uuid));
}

export async function interception(actor) {
  const source = activeToken(actor);
  const style = styleItem(actor, "interception");
  if (!source || !style) return warn("InterceptionGear");
  if (!await confirmRule(interceptionEquipped(actor), "InterceptionGear", undefined, style)) return;
  const choices = game.messages.contents.slice(-25).flatMap(message =>
    selectableDamage(message, source, style).map(token => ({ message, token })));
  if (!choices.length) return warn("InterceptionDamage");
  const result = await form(local("Style.interception"), select("hit", local("InterceptionDamage"),
    choices.map(({ message, token }, index) => [index, `${token.name} · ${message.flavor}`])));
  if (!result) return;
  const choice = choices[Number(result.get("hit"))];
  if (!choice) return;
  const inRange = targetTokens(source, ruleValue("interception", "range", style, 5)).includes(choice.token);
  if (!await confirmRule(inRange, "InvalidTarget", undefined, style) || !await reserveReaction(source, style)) return;
  const roll = await new Roll(ruleValue("interception", "reduction", style), { ...actor.getRollData() }).evaluate();
  await actor.setFlag(MODULE, "interception", {
    id: foundry.utils.randomID(), damage: choice.message.id, target: choice.token.actor.uuid, amount: roll.total, override: !inRange
  });
  await roll.toMessage({ flavor: local("Style.interception"), speaker: ChatMessage.getSpeaker({ actor }) });
}

export function reduceInterceptedDamage(actor, damages, options) {
  const message = options.originatingMessage;
  if (!message || options.only === "healing" || !optionAllowed("paladin", "interception")) return;
  const token = readDocument(message.system.targets?.find(target => target.actor === actor.uuid)?.token);
  if (!token) return;

  for (const protector of token.parent.tokens) {
    if (protector === token || !protector.actor) continue;
    const style = styleItem(protector.actor, "interception");
    const marker = protector.actor.getFlag(MODULE, "interception");
    if (!style || marker?.damage !== message.id || marker.target !== actor.uuid || !Number.isSafeInteger(marker.amount)
      || actor.getFlag(MODULE, "interceptionsUsed")?.[marker.id]) continue;
    if (requirementMode(style) !== "effects" && !(marker.override && requirementMode(style) === "warn")
      && !targetTokens(token, ruleValue("interception", "range", style, 5)).includes(protector)) continue;
    let remaining = marker.amount;
    for (const damage of damages) {
      if (!(damage.type in CONFIG.DND5E.damageTypes)) continue;
      const used = Math.min(remaining, Math.max(0, damage.value));
      damage.value -= used;
      remaining -= used;
    }
    if (remaining < marker.amount) options.dlaInterception = marker.id;
    break;
  }
}
