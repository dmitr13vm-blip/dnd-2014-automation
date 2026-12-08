import { inheritedRollMode } from "../chat-mode.mjs";
import { MODULE, isMeleeWeapon } from "./rules.mjs";
import { activeToken, form, local, readDocument, select, sendNotice, targetTokens, warn } from "./foundry.mjs";

const SMITES = {
  "searing-smite": { type: "fire", sides: 6, base: 1, scaling: true },
  "thunderous-smite": { type: "thunder", sides: 6, base: 2, save: "str", status: "prone" },
  "wrathful-smite": { type: "psychic", sides: 6, base: 1, save: "wis", status: "frightened" },
  "branding-smite": { type: "radiant", sides: 6, base: 2, scaling: true, ranged: true },
  "ensnaring-strike": { save: "str", status: "restrained", ranged: true }
};

function isOurSpell(item) {
  return item?.type === "spell"
    && item._stats.compendiumSource?.startsWith(`Compendium.${MODULE}.paladin-spells-2014.Item.`);
}

function concentrationEffect(actor, results) {
  const concentration = CONFIG.specialStatusEffects.CONCENTRATING;
  const effect = results.effects?.find(row => row.statuses.has(concentration));
  if (effect && actor.effects.has(effect.id)) return effect;
  return null;
}

export async function registerSpellUse(activity, usage, results) {
  const { item, actor } = activity;
  if (!actor?.isOwner || !isOurSpell(item)) return;
  const spell = item.system.identifier;
  const active = concentrationEffect(actor, results);
  if (!active) return;

  if (spell in SMITES) {
    await actor.setFlag(MODULE, "pendingSmite", {
      spell, effect: active.id, expires: game.time.worldTime + 60,
      scaling: Math.max(0, Number(results.message?.system?.scaling ?? usage.scaling) || 0),
      dc: actor.classes?.paladin?.spellcasting?.save ?? actor.system.abilities.cha.dc,
      item: item.uuid
    });
  } else if (spell === "compelled-duel") {
    const source = activeToken(actor);
    const targets = results.message?.system?.targets ?? [];
    const target = targets.length === 1 ? readDocument(targets[0].token) : null;
    if (!target || target === source || !targetTokens(source, 30).includes(target)) return;
    if (!target.actor?.isOwner) return warn("OathNeedsGM");
    const dc = actor.classes?.paladin?.spellcasting?.save ?? actor.system.abilities.cha.dc;
    const [save] = await target.actor.rollSavingThrow({ ability: "wis", target: dc }) ?? [];
    if (!save) return;
    if (save.total >= dc) await actor.endConcentration(active.id);
    else await targetEffect(target, actor, {
      spell, effect: active.id, expires: game.time.worldTime + 60,
      item: item.uuid, source: source.uuid, target: target.uuid
    });
  }
}

function pendingSmite(message) {
  if (message.type !== "attack" || !message.isContentVisible || !(game.user.isGM || message.author?.id === game.user.id)) {
    return null;
  }
  if (!game.user.isGM && message.system.displayResult === false) return null;
  const actor = message.getAssociatedActor();
  const activity = message.getAssociatedActivity();
  if (!actor?.isOwner || activity?.item?.type !== "weapon") return null;
  const pending = actor.getFlag(MODULE, "pendingSmite");
  const rule = SMITES[pending?.spell];
  if (!rule || pending.expires <= game.time.worldTime || !actor.effects.has(pending.effect)) return null;
  if (!rule.ranged && (!isMeleeWeapon(activity.item) || activity.getActionType(message.system.mode) !== "mwak")) return null;
  const targets = message.system.evaluatedTargets.filter(target => !target.isMiss);
  return targets.length ? { actor, pending, rule, targets } : null;
}

export function canSpellSmite(message) {
  return Boolean(pendingSmite(message));
}

async function targetEffect(target, actor, pending, status) {
  if (status && target.actor.system.traits?.ci?.value?.has(status)) return;
  const flavor = local(`SpellEffect.${pending.spell}`);
  const data = resolvedEffect(pending, actor, flavor, status);
  await target.actor.createEmbeddedDocuments("ActiveEffect", [data]);
}

function resolvedEffect(pending, actor, name, status) {
  return {
    name, img: "icons/svg/aura.svg", origin: pending.item, type: "base",
    statuses: status ? [status] : [], duration: { value: Math.max(1, pending.expires - game.time.worldTime), units: "seconds" },
    system: { changes: [] },
    flags: { [MODULE]: { spellMark: { actor: actor.uuid, ...pending } } }
  };
}

async function spellDamage(message, target, pending, rule) {
  if (!rule.type) return;
  const dice = rule.base + (rule.scaling ? pending.scaling : 0);
  await CONFIG.Dice.DamageRoll.build({ rolls: [{
    parts: [`${dice}d${rule.sides}`],
    data: {},
    options: { type: rule.type, properties: ["mgc"], isCritical: Boolean(message.rolls[0]?.isCritical) }
  }] }, { configure: false }, { data: {
    speaker: message.speaker, type: "damage", flavor: local(`SpellEffect.${pending.spell}`),
    system: { origin: message.id, targets: [target] }
  }, rollMode: inheritedRollMode(message) });
}

export async function resolveSpellSmite(message) {
  const data = pendingSmite(message);
  if (!data) return;
  const { actor, pending, rule, targets } = data;
  let target = targets[0];
  if (targets.length > 1) {
    const choice = await form(local(`SpellEffect.${pending.spell}`), select("target", local("Target"),
      targets.map(entry => [entry.token, entry.name])));
    target = targets.find(entry => entry.token === choice?.get("target"));
  }
  if (!target || actor.getFlag(MODULE, "pendingSmite")?.effect !== pending.effect || !actor.effects.has(pending.effect)) return;
  const token = readDocument(target.token);
  if (!token?.actor?.isOwner) return warn("OathNeedsGM");

  await actor.unsetFlag(MODULE, "pendingSmite");
  await spellDamage(message, target, pending, rule);
  const lingering = ["searing-smite", "branding-smite"].includes(pending.spell);
  if (lingering) await targetEffect(token, actor, pending);
  if (rule.save) {
    const large = ["lg", "huge", "grg"].includes(token.actor.system.traits.size);
    const advantage = pending.spell === "ensnaring-strike" && large;
    const [save] = await token.actor.rollSavingThrow({ ability: rule.save, target: pending.dc,
      rolls: [{ options: { advantage } }] }) ?? [];
    if (!save) return;
    if (save.total < pending.dc) {
      if (rule.status === "prone") {
        await token.actor.toggleStatusEffect("prone", { active: true });
        await sendNotice(actor, `<p>${local("ThunderPush")}</p>`);
      } else {
        await targetEffect(token, actor, pending, rule.status);
        return;
      }
    }
    await actor.endConcentration(pending.effect);
  }
}

function spellMarks(actor) {
  return actor.effects.filter(effect => !effect.disabled && effect.getFlag(MODULE, "spellMark"));
}

export async function processSpellTurn(actor) {
  for (const effect of spellMarks(actor)) {
    const mark = effect.getFlag(MODULE, "spellMark");
    const caster = readDocument(mark.actor);
    if (!caster?.effects.has(mark.effect) || game.time.worldTime >= mark.expires) {
      await actor.deleteEmbeddedDocuments("ActiveEffect", [effect.id]);
      continue;
    }
    if (mark.spell === "searing-smite") {
      const [save] = await actor.rollSavingThrow({ ability: "con", target: mark.dc }) ?? [];
      if (!save) continue;
      if (save.total >= mark.dc) {
        await actor.deleteEmbeddedDocuments("ActiveEffect", [effect.id]);
        await caster.endConcentration(mark.effect);
        continue;
      }
      const damage = await new Roll("1d6").evaluate();
      await damage.toMessage({ flavor: local("SpellEffect.searing-smite") });
      await actor.applyDamage([{ type: "fire", value: damage.total }], { only: "damage" });
    } else if (mark.spell === "ensnaring-strike") {
      const damage = await new Roll(`${1 + mark.scaling}d6`).evaluate();
      await damage.toMessage({ flavor: local("SpellEffect.ensnaring-strike") });
      await actor.applyDamage([{ type: "piercing", value: damage.total }], { only: "damage" });
    }
  }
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
