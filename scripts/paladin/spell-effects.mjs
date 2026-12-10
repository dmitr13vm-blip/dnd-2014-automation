import { noteSpent } from "./turn-actions.mjs";
import { automationEnabled, passesRule, ruleValue } from "../rule-config.mjs";
import { toSceneDistance } from "../geometry.mjs";
import { MODULE, isMeleeWeapon } from "./rules.mjs";
import { activeToken, form, local, readDocument, select, sendNotice, targetTokens, warn } from "./foundry.mjs";
import { rollSpellSave } from "./spell-saves.mjs";
import { attackModeOf, isRangedAttack } from "./smite.mjs";
import { resolveWorkflowSave } from "../workflow-rules.mjs";

const SMITES = {
  "searing-smite": { type: "fire", sides: 6, base: 1, scaling: true },
  "thunderous-smite": { type: "thunder", sides: 6, base: 2, save: "str", status: "prone" },
  "wrathful-smite": { type: "psychic", sides: 6, base: 1, save: "wis", status: "frightened" },
  "branding-smite": { type: "radiant", sides: 6, base: 2, scaling: true, ranged: true },
  "ensnaring-strike": { save: "str", status: "restrained", ranged: true },
  "blinding-smite": { type: "radiant", sides: 8, base: 3, save: "con", status: "blinded" },
  "staggering-smite": { type: "psychic", sides: 6, base: 4, save: "wis", status: "noReactions" },
  "banishing-smite": { type: "force", sides: 10, base: 5, ranged: true }
};

function isOurSpell(item) {
  return automationEnabled("spells", item) && item?.type === "spell"
    && (item.getFlag(MODULE, "contentLocale") || item.pack === `${MODULE}.paladin-spells-2014`
      || item._stats?.compendiumSource?.startsWith(`Compendium.${MODULE}.paladin-spells-2014.Item.`));
}

function concentrationEffect(actor, results) {
  const concentration = CONFIG.specialStatusEffects.CONCENTRATING;
  const id = results.message?.system?.concentration;
  const effect = actor.effects.get(id) ?? results.effects?.find(row => actor.effects.has(row.id) && row.statuses.has(concentration));
  if (effect?.statuses.has(concentration)) return effect;
  return null;
}

export async function registerSpellUse(activity, usage, results) {
  const { item, actor } = activity;
  if (!actor?.isOwner || !isOurSpell(item)) return;
  const spell = item.system.identifier;
  if (Object.hasOwn(SMITES, spell)) {
    const active = concentrationEffect(actor, results);
    if (!active) return;
    await actor.setFlag(MODULE, "pendingSmite", {
      spell, effect: active.id, expires: game.time.worldTime + (Number(active.duration.remaining) || 60),
      scaling: Math.max(0, Number(results.message?.system?.scaling ?? usage.scaling) || 0),
      dc: actor.classes?.paladin?.spellcasting?.save ?? actor.system.abilities.cha.dc,
      item: item.uuid
    });
  }
}

export async function resolveCompelledDuel(activity, message, target, concentration) {
  const { actor, item } = activity;
  const source = message.getAssociatedToken?.() ?? activeToken(actor);
  const effect = actor.effects.get(concentration);
  const radius = ruleValue("compelled-duel", "radius", item, Number(activity.range.value) || 30);
  if (!effect?.statuses.has(CONFIG.specialStatusEffects.CONCENTRATING) || !target.actor.isOwner
    || !source || target === source || source.parent !== target.parent) return;
  if (!message.getFlag(MODULE, "ruleTargets") && !passesRule(targetTokens(source, radius).includes(target), item)) return;
  const { ability, dc } = resolveWorkflowSave("compelled-duel", item, { ability: "wis",
    dc: actor.classes?.paladin?.spellcasting?.save ?? actor.system.abilities.cha.dc });
  const save = await rollSpellSave(target, { ability, dc, origin: message, activity });
  if (!save) return;
  if (save.total >= dc) await actor.endConcentration(effect.id);
  else await targetEffect(target, actor, {
    spell: "compelled-duel", effect: effect.id, expires: game.time.worldTime + (Number(effect.duration.remaining) || 60),
    item: item.uuid, source: source.uuid, target: target.uuid
  });
}

function pendingSmite(message, untargeted) {
  if (message.type !== "attack" || !message.isContentVisible || !(game.user.isGM || message.author?.id === game.user.id)) {
    return null;
  }
  const actor = message.getAssociatedActor();
  const activity = message.getAssociatedActivity();
  if (!actor?.isOwner || activity?.item?.type !== "weapon") return null;
  const pending = actor.getFlag(MODULE, "pendingSmite");
  const rule = SMITES[pending?.spell];
  if (!rule || pending.expires <= game.time.worldTime || !actor.effects.has(pending.effect)
    || !automationEnabled("spells", readDocument(pending.item) ?? actor)) return null;
  if (!rule.ranged && (!isMeleeWeapon(activity.item) || isRangedAttack(message, activity)
    || activity.getActionType(attackModeOf(message)) !== "mwak")) return null;
  const resolution = message.getFlag(MODULE, "paladinAttackResolution");
  const targets = (message.system.evaluatedTargets ?? []).filter(target => !resolution?.misses.includes(target.token)
    && (!target.isMiss || resolution?.hits.includes(target.token)));
  return targets.length || untargeted ? { actor, pending, rule } : null;
}

async function targetEffect(target, actor, pending, status) {
  if (status && target.actor.system.traits?.ci?.value?.has(status)) return;
  const flavor = local(`SpellEffect.${pending.spell}`);
  const data = resolvedEffect(pending, actor, flavor, status);
  await target.actor.createEmbeddedDocuments("ActiveEffect", [data]);
}

async function brandTarget(target, actor, pending) {
  const data = resolvedEffect(pending, actor, local("SpellEffect.branding-smite"));
  data.system.changes.push({ key: "system.traits.ci.value", type: "add", value: "invisible" });
  const before = target.light?.dim;
  const applied = Math.max(before ?? 0, toSceneDistance(target.parent.grid, 5));
  if (target.isOwner && before !== undefined && before < applied) {
    data.flags[MODULE].spellMark.light = { before, applied };
  }
  await target.actor.createEmbeddedDocuments("ActiveEffect", [data]);
  if (data.flags[MODULE].spellMark.light) await target.update({ "light.dim": applied });
}

export async function restoreBrandLight(effect, userId) {
  const mark = effect.getFlag(MODULE, "spellMark");
  if (mark?.spell !== "branding-smite" || !mark.light || game.user.id !== (game.users.activeGM?.id ?? userId)) return;
  const token = readDocument(mark.target);
  if (token?.isOwner && token.light.dim === mark.light.applied) await token.update({ "light.dim": mark.light.before });
}

export function stopBrandInvisibility(actor) {
  if (actor.statuses?.has("invisible") && spellMarks(actor).some(effect => {
    const mark = effect.getFlag(MODULE, "spellMark");
    return mark.spell === "branding-smite" && !effect.duration?.expired && readDocument(mark.actor)?.effects.has(mark.effect);
  })) actor.statuses.delete("invisible");
}

function resolvedEffect(pending, actor, name, status) {
  return {
    name, img: "icons/svg/aura.svg", origin: pending.item, type: "base",
    statuses: status ? [status] : [], duration: { value: Math.max(1, pending.expires - game.time.worldTime), units: "seconds" },
    system: { changes: [] },
    flags: { [MODULE]: { spellMark: { actor: actor.uuid, ...pending } } }
  };
}

function spellRider(actor, pending, rule) {
  if (!rule.type) return;
  const dice = rule.base + (rule.scaling ? pending.scaling : 0);
  const item = readDocument(pending.item) ?? actor;
  const type = ruleValue(pending.spell, "damageType", item, rule.type);
  const formula = ruleValue(pending.spell, "hitDamage", item, `${dice}d${rule.sides}`);
  return { parts: [formula], data: { ...actor.getRollData(), dice, scaling: pending.scaling },
    options: { type, types: [type], properties: ["mgc"] } };
}

export function prepareSpellRider(attack, targets, { untargeted=false }={}) {
  const data = pendingSmite(attack, untargeted);
  if (!data || (targets.length !== 1 && !untargeted)) return;
  const target = targets[0];
  return { ...data, target, roll: spellRider(data.actor, data.pending, data.rule) };
}

export async function resolveSpellHit(message, victim) {
  const receipt = message?.getFlag?.(MODULE, "spellSmiteReceipt");
  if (!receipt || !victim.isOwner || victim.getFlag(MODULE, `spellSmiteEffects.${message.id}`)) return;
  const attack = message.getOriginatingMessage?.();
  const target = receipt.token ? readDocument(receipt.token) : activeToken(victim);
  const actor = readDocument(receipt.actor);
  if (attack && attack.getAssociatedActor()?.uuid !== actor?.uuid) return;
  const pending = receipt.pending;
  const rule = SMITES[pending.spell];
  if (!rule || !actor?.effects.has(pending.effect) || target?.actor?.uuid !== victim.uuid) return;
  await victim.setFlag(MODULE, `spellSmiteEffects.${message.id}`, true);
  if (pending.spell === "searing-smite") await targetEffect(target, actor, pending);
  if (pending.spell === "branding-smite") await brandTarget(target, actor, { ...pending, target: target.uuid });
  const item = readDocument(pending.item);
  if (pending.spell === "banishing-smite" && target.isOwner
    && victim.system.attributes.hp.value <= ruleValue(pending.spell, "threshold", item ?? actor)) {
    await targetEffect(target, actor, { ...pending, banishedToken: target.uuid, priorHidden: target.hidden }, "incapacitated");
    await target.update({ hidden: true });
    return;
  }
  if (!rule.save) return;
  const large = ["lg", "huge", "grg"].includes(victim.system.traits.size);
  const advantage = pending.spell === "ensnaring-strike" && large;
  const { ability, dc } = resolveWorkflowSave(pending.spell, item ?? actor, { ability: rule.save, dc: pending.dc });
  const save = await rollSpellSave(target, { ability, dc, origin: message, ruleDocument: item, advantage });
  if (!save) return;
  if (save.total < dc) {
    if (rule.status === "prone") {
      await victim.toggleStatusEffect("prone", { active: true });
      await sendNotice(actor, `<p>${local("ThunderPush")}</p>`);
    } else {
      await targetEffect(target, actor, pending, rule.status);
      return;
    }
  }
  if (actor.isOwner) await actor.endConcentration(pending.effect);
}

function spellMarks(actor) {
  return actor.effects.filter(effect => {
    const mark = effect.getFlag(MODULE, "spellMark");
    return !effect.disabled && mark && automationEnabled("spells", readDocument(mark.item));
  });
}

export function burningSmite(actor) {
  return spellMarks(actor).find(effect => effect.getFlag(MODULE, "spellMark")?.spell === "searing-smite");
}

export async function extinguishSmite(actor) {
  const effect = burningSmite(actor);
  if (!effect?.isOwner) return;
  const mark = effect.getFlag(MODULE, "spellMark");
  if (!await form(effect.name, `<p>${local("ExtinguishSmitePrompt")}</p>`)) return;
  await effect.delete();
  const caster = readDocument(mark.actor);
  if (caster?.isOwner && caster.effects.has(mark.effect)) await caster.endConcentration(mark.effect);
  await noteSpent(actor, "action", activeToken(actor));
}

export async function processSpellTurn(actor) {
  for (const effect of spellMarks(actor)) {
    const mark = effect.getFlag(MODULE, "spellMark");
    const caster = readDocument(mark.actor);
    if (effect.duration?.expired || !caster?.effects.has(mark.effect) || game.time.worldTime >= mark.expires) {
      await actor.deleteEmbeddedDocuments("ActiveEffect", [effect.id]);
      continue;
    }
    const item = readDocument(mark.item) ?? caster;
    if (mark.spell === "searing-smite") {
      const token = activeToken(actor);
      const combat = game.combats.active;
      const { ability, dc } = resolveWorkflowSave(mark.spell, item, { ability: "con", dc: mark.dc });
      const save = token ? await rollSpellSave(token, { ability, dc, ruleDocument: item, phase:
        `${effect.id}.${combat?.id}.${combat?.round}.${combat?.turn}` }) : null;
      if (!save) continue;
      if (save.total >= dc) {
        await actor.deleteEmbeddedDocuments("ActiveEffect", [effect.id]);
        await caster.endConcentration(mark.effect);
        continue;
      }
      const formula = ruleValue(mark.spell, "burn", item);
      const damage = await new Roll(formula, caster.getRollData()).evaluate();
      await damage.toMessage({ flavor: local("SpellEffect.searing-smite") });
      await actor.applyDamage([{ type: ruleValue(mark.spell, "damageType", item), value: damage.total }], { only: "damage" });
    } else if (mark.spell === "ensnaring-strike") {
      const formula = ruleValue(mark.spell, "ongoingDamage", item, `${1 + mark.scaling}d6`);
      const damage = await new Roll(formula, { ...caster.getRollData(), scaling: mark.scaling }).evaluate();
      await damage.toMessage({ flavor: local("SpellEffect.ensnaring-strike") });
      await actor.applyDamage([{ type: ruleValue(mark.spell, "damageType", item), value: damage.total }], { only: "damage" });
    }
  }
}

export async function endSpellTurn(actor) {
  for (const effect of spellMarks(actor)) {
    const data = effect.getFlag(MODULE, "spellMark");
    if (data.spell === "blinding-smite") {
      const token = activeToken(actor);
      const combat = game.combats.active;
      const item = readDocument(data.item);
      const { ability, dc } = resolveWorkflowSave(data.spell, item, { ability: "con", dc: data.dc });
      const save = token ? await rollSpellSave(token, { ability, dc, ruleDocument: item, phase:
        `${effect.id}.${combat?.id}.${combat?.round}.${combat?.turn}` }) : null;
      if (save?.total >= dc) await effect.delete();
    }
    if (data.spell === "staggering-smite") {
      if (data.passedTurn) await effect.delete();
      else await effect.setFlag(MODULE, "spellMark", { ...data, passedTurn: true });
    }
  }
}

export function staggered(actor) {
  return actor && spellMarks(actor).some(effect => effect.getFlag(MODULE, "spellMark")?.spell === "staggering-smite");
}

export async function restoreBanished(effect, userId) {
  if (game.user.id !== userId) return;
  const data = effect.getFlag(MODULE, "spellMark");
  const token = readDocument(data?.banishedToken);
  if (token?.isOwner && token.hidden && !data.priorHidden) await token.update({ hidden: false });
}

export function resolveSpellConcentration(effect) {
  const actor = effect.parent;
  if (!game.user.isGM || game.users.activeGM?.id !== game.user.id || actor?.documentName !== "Actor") return;
  if (!effect.statuses.has(CONFIG.specialStatusEffects.CONCENTRATING)) return;
  const actors = new Set([...game.actors, ...[...(canvas?.scene?.tokens ?? [])].map(token => token.actor)]);
  for (const target of actors) {
    if (!target?.isOwner) continue;
    const expired = spellMarks(target).filter(mark => {
      const flags = mark.getFlag(MODULE, "spellMark");
      return flags.actor === actor.uuid && flags.effect === effect.id;
    });
    if (expired.length) void target.deleteEmbeddedDocuments("ActiveEffect", expired.map(mark => mark.id));
  }
}

export function configureDuelAttack(config, _dialog, message) {
  const actor = config.subject?.actor;
  const targets = message.data?.system?.targets ?? [];
  if (!actor || !targets.length) return;
  for (const effect of spellMarks(actor)) {
    const mark = effect.getFlag(MODULE, "spellMark");
    if (mark.spell !== "compelled-duel" || mark.expires <= game.time.worldTime) continue;
    if (!readDocument(mark.actor)?.effects.has(mark.effect)) continue;
    if (targets.some(target => target.token !== mark.source)) {
      for (const roll of config.rolls ?? []) roll.options.disadvantage = true;
    }
  }
}

export async function endDuelOnAttack(message, userId) {
  if (userId !== game.user.id || message.type !== "attack") return;
  const attacker = message.getAssociatedActor();
  if (!attacker?.isOwner) return;
  const source = activeToken(attacker);
  if (!source) return;
  const targets = message.system.targets ?? [];
  if (!targets.length) return;
  for (const token of source.parent.tokens) {
    for (const effect of (token.actor ? spellMarks(token.actor) : [])) {
      const mark = effect.getFlag(MODULE, "spellMark");
      if (mark.spell === "compelled-duel" && mark.actor === attacker.uuid
        && targets.some(target => target.token !== token.uuid)) {
        await attacker.endConcentration(mark.effect);
      }
    }
  }
}
