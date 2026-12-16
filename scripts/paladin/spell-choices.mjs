import { revisedDocument } from "../sources.mjs";
import { automationEnabled, passesRule, ruleValue } from "../rule-config.mjs";
import { measureWithin } from "../geometry.mjs";
import { activeToken, escape, form, local, noTotalCover, readDocument, runOnce, select, sendNotice, warn } from "./foundry.mjs";
import { reactionAvailable, reserveReaction } from "./combat.mjs";
import { chooseFor } from "./decisions.mjs";
import { canAct } from "./progression.mjs";
import { MODULE, spellSlots } from "./rules.mjs";

const RITES = ["atonement", "bless-water", "coming-of-age", "dedication", "funeral-rite", "wedding"];
const PACK = `${MODULE}.equipment-2014`;
const FLAG = `flags.${MODULE}.spellChoice`;
const ORDERS = ["approach", "drop", "flee", "grovel", "halt", "other"];

function counterable(message, token) {
  if (!token || message.type !== "usage" || !message.isContentVisible || message.getFlag(MODULE, "spellResolved")
    || message.getFlag(MODULE, "countered") || message.getAssociatedItem()?.type !== "spell") return false;
  if (revisedDocument(message.getAssociatedItem()) || message.getAssociatedActivity?.()?.flags?.[MODULE]?.continuation) return false;
  if (message.timestamp && Date.now() - message.timestamp > 60000) return false;
  const source = message.getAssociatedToken?.();
  return source && source !== token && !source.hidden && !source.actor.statuses.has("invisible")
    && source.parent === token.parent && measureWithin(source, token, 60) && noTotalCover(source, token);
}

export async function collectSpellChoice(activity, usage, dialog, message) {
  const { actor, item } = activity;
  const key = item.system.identifier;
  const token = activeToken(actor);
  let entries;
  if (key === "ceremony") entries = RITES.map(rite => [rite, local(`Rite.${rite}`)]);
  else if (key === "command") entries = ORDERS.map(order => [order, local(`Order.${order}`)]);
  else {
    if (!token || !reactionAvailable(token)) return warn("ReactionSpent");
    entries = [...game.messages].reverse().filter(cast => counterable(cast, token)).slice(0, 10)
      .map(cast => [cast.id, `${cast.getAssociatedActor().name} · ${cast.getAssociatedItem().name}`]);
    if (!entries.length) return warn("NoCounterspell");
  }
  const text = key === "command" ? `<label class="form-group"><span>${escape(local("CommandWord"))}</span>
    <input name="word" maxlength="24"></label>` : "";
  const picked = await form(item.name, select("option", local("SpellOption"), entries) + text, { modal: true });
  const result = picked?.get("option");
  if (!entries.some(([id]) => id === result)) return;
  const value = result === "other" ? picked.get("word")?.trim() : result;
  if (!value || key === "command" && /\s/.test(value)) return warn("CommandWord");
  return activity.use({ ...usage, dlaSpellChoice: value }, dialog, message);
}

export function assignSpellChoice(activity, usage, dialog, message) {
  const key = activity.item.system.identifier;
  if (!["ceremony", "counterspell", "command"].includes(key)) return;
  if (!usage.dlaSpellChoice) {
    void runOnce(`${activity.uuid}.spell-option`, () => collectSpellChoice(activity, usage, dialog, message));
    return false;
  }
  if (key === "counterspell" && !counterable(game.messages.get(usage.dlaSpellChoice) ?? {}, activeToken(activity.actor))) {
    return warn("NoCounterspell");
  }
  foundry.utils.setProperty(message.data, FLAG, usage.dlaSpellChoice);
}

export async function resolveCounterspell(activity, message, choice) {
  const { actor } = activity;
  const token = activeToken(actor);
  const target = game.messages.get(choice);
  if (!token || !target || !counterable(target, token) || !(await reserveReaction(token))) return;
  return counter(target, actor, activity.item, message.system.level, message.whisper);
}

async function counter(target, actor, item, slot, whisper) {
  const level = Number(target.system.level ?? target.getAssociatedItem().system.level);
  let success = level <= slot;
  if (!success) {
    const ability = item.system.ability || "cha";
    const [roll] = await actor.rollAbilityCheck({ ability, target: 10 + level }, { configure: false }) ?? [];
    success = roll?.total >= 10 + level;
  }
  if (success) {
    await target.setFlag(MODULE, "countered", true);
    const concentration = target.system.concentration;
    if (concentration) await target.getAssociatedActor()?.endConcentration(concentration);
  }
  await sendNotice(actor, `<p>${escape(local(success ? "CounterspellSuccess" : "CounterspellFailed",
    { spell: target.getAssociatedItem().name }))}</p>`, whisper);
  return success;
}

export async function offerCounterspell(message) {
  const origin = message.getAssociatedToken?.();
  if (!origin || !game.user.isActiveGM) return false;
  for (const token of origin.parent.tokens) {
    const actor = token.actor;
    if (!actor?.isOwner || !canAct(actor) || token.disposition === origin.disposition
      || !counterable(message, token) || !reactionAvailable(token)) continue;
    const item = actor.itemTypes.spell.find(spell => spell.system.identifier === "counterspell"
      && spell.system.prepared > 0 && !revisedDocument(spell) && spell.getFlag(MODULE, "paladinSpell") === false);
    const slots = spellSlots(actor).filter(slot => slot.level >= 3);
    if (!item || !slots.length) continue;
    const choice = await chooseFor(actor, "counterspell", { caster: origin.name, spell: message.getAssociatedItem().name },
      { reaction: true, choices: slots.map(slot => ({ id: slot.key, name: local("SlotLevel", { level: slot.level }) })) });
    const slot = spellSlots(actor).find(value => value.key === choice && value.level >= 3);
    if (!slot) continue;
    await actor.update({ [`system.spells.${slot.key}.value`]: slot.value - 1 });
    if (await counter(message, actor, item, slot.level, message.whisper)) return true;
  }
  return false;
}

function riteEffect(rite, source, partner, item) {
  const changes = {
    "coming-of-age": [{ key: "system.rolls.ability.check.bonus", type: "add", value: ruleValue("ceremony", "comingOfAge", item) }],
    dedication: [{ key: "system.rolls.ability.save.bonus", type: "add", value: ruleValue("ceremony", "dedication", item) }],
    wedding: [{ key: "system.attributes.ac.bonus", type: "add", value: ruleValue("ceremony", "weddingAC", item) }]
  }[rite] ?? [];
  return {
    name: local(`Rite.${rite}`), img: "icons/svg/aura.svg", type: "base",
    duration: { value: ["coming-of-age", "dedication"].includes(rite) ? 86400 : 604800, units: "seconds" },
    system: { changes }, flags: { [MODULE]: { rite: { type: rite, partner, source: source.uuid } } }
  };
}

export async function resolveCeremony(activity, message, choice, rows) {
  if (!RITES.includes(choice)) return;
  const { actor } = activity;
  if (choice === "bless-water") {
    const source = (await game.packs.get(PACK)?.getDocuments())?.find(item => item.system.identifier === "flask-of-holy-water");
    if (!source || !actor.isOwner) return;
    const data = source.toObject();
    delete data._id;
    data._stats = { compendiumSource: source.uuid };
    await actor.createEmbeddedDocuments("Item", [data]);
    return;
  }
  if (choice === "atonement") {
    if (rows.length !== 1) return warn("InvalidTarget");
    const [roll] = await actor.rollSkill({ skill: "ins", target: 20 }, { configure: false }) ?? [];
    if (!roll || roll.total < 20) return;
    const response = await form(activity.item.name, `<label class="form-group"><span>${escape(local("FormerAlignment"))}</span>
      <input type="text" name="alignment" required></label>`);
    const value = response?.get("alignment");
    if (value) await rows[0].actor.update({ "system.details.alignment": value });
    return;
  }
  if (rows.length !== (choice === "wedding" ? 2 : 1)) return warn("InvalidTarget");
  if (["coming-of-age", "dedication", "wedding"].includes(choice)) {
    if (new Set(rows.map(row => row.actor.uuid)).size !== rows.length
      || rows.some(row => row.actor.getFlag(MODULE, `rites.${choice}`))) return warn("InvalidTarget");
    for (const row of rows) {
      if (!await chooseFor(row.actor, "ceremony-consent", { caster: actor.name, target: row.actor.name, rite: choice })) {
        await sendNotice(actor, `<p>${escape(local("CeremonyDeclined", { target: row.actor.name }))}</p>`, message.whisper);
        return;
      }
    }
  }
  for (const [index, row] of rows.entries()) {
    if (row.actor.getFlag(MODULE, `rites.${choice}`)) continue;
    const partner = choice === "wedding" ? rows[1 - index].token?.uuid : undefined;
    await row.actor.createEmbeddedDocuments("ActiveEffect", [{ ...riteEffect(choice, actor, partner, activity.item), origin: activity.item.uuid }]);
    if (["coming-of-age", "dedication", "wedding"].includes(choice)) await row.actor.setFlag(MODULE, `rites.${choice}`, true);
  }
}

export function registerRites(supported) {
  Hooks.on("moveToken", token => {
    if (!supported() || !game.user.isActiveGM) return;
    for (const effect of token.actor?.effects ?? []) {
      const rite = effect.getFlag(MODULE, "rite");
      if (rite?.type !== "wedding") continue;
      const partner = fromUuidSync(rite.partner);
      if (!partner?.actor?.isOwner) continue;
      const item = readDocument(effect.origin);
      if (!automationEnabled("spells", item)) continue;
      const distance = ruleValue("ceremony", "weddingDistance", item);
      const disabled = token.parent !== partner.parent || !passesRule(measureWithin(token, partner, distance), item);
      const other = partner.actor.effects.find(entry => entry.getFlag(MODULE, "rite")?.partner === token.uuid);
      for (const entry of [effect, other]) if (entry && entry.disabled !== disabled) {
        void runOnce(`${entry.uuid}.rite-range`, () => entry.update({ disabled }));
      }
    }
  });
}
