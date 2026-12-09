import { chooseTarget, chooseTargets, chooseValue, featRollMark, planMovement, targetsFor } from "../barbarian/effects.mjs";
import { measureWithin } from "../geometry.mjs";
import { inheritedRollMode } from "../chat-mode.mjs";
import { reactionAvailable } from "../paladin/combat.mjs";
import { chooseFor } from "../paladin/decisions.mjs";
import { activeToken, availableUses, escape, readDocument, runOnce, sendNotice, spendUses } from "../paladin/foundry.mjs";
import { rollSkillCheck, rollSpellSave } from "../paladin/spell-saves.mjs";
import { automationEnabled, MODULE, requirementMode, ruleValue } from "../rule-config.mjs";
import { elementsWithPoison, feat, identifier, rules, selected, text } from "./data.mjs";

const sizeOrder = ["tiny", "sm", "med", "lg", "huge", "grg"];
const sourceDamage = message => message?.getAssociatedActor?.();
const hitDice = actor => actor.itemTypes.class.reduce((total, cls) => total + Number(cls.system.levels), 0)
  || actor.system.attributes.hd.max || 1;
const canChoose = (item, token) => token.actor.isOwner && token.actor.uuid !== item.actor.uuid;
const flag = key => `flags.${MODULE}.${key}`;

function dc(item, ability) {
  const actor = item.actor;
  ability ??= selected(item)?.ability ?? "str";
  return 8 + actor.system.attributes.prof + actor.system.abilities[ability].mod;
}

async function value(item, formula, origin) {
  const roll = await new Roll(formula, item.actor.getRollData()).evaluate();
  await roll.toMessage({ flavor: item.name, speaker: ChatMessage.getSpeaker({ actor: item.actor }) },
    { messageMode: inheritedRollMode(origin) });
  return Math.max(0, roll.total);
}

async function harm(item, token, formula, type, origin, {
  ability, dcAbility, half, status, after, fixedDC
}={}) {
  if (!canChoose(item, token)) return;
  const difficulty = fixedDC ?? dc(item, dcAbility);
  const save = ability ? await rollSpellSave(token, { ability, dc: difficulty, origin, ruleDocument: item }) : null;
  if (ability && !save) return;
  const failed = !ability || save.total < difficulty;
  if (failed || half) {
    if (formula) {
      const amount = await value(item, formula, origin);
      await token.actor.applyDamage([{ type, value: failed ? amount : Math.floor(amount / 2) }], {
        isDelta: true, originatingMessage: origin
      });
    }
  }
  if (failed && status && !token.actor.system.traits.ci.value.has(status)) {
    if (status === "prone") await token.actor.toggleStatusEffect(status, { active: true });
    else await featRollMark(item, token, `feat-${identifier(item)}`, {}, [], [status], 6);
  }
  await after?.(failed);
  return failed;
}

async function temporaryHP(actor, amount) {
  if (actor.isOwner && amount > actor.system.attributes.hp.temp) await actor.update({ "system.attributes.hp.temp": amount });
}

async function heal(item, token, origin) {
  const target = token.actor;
  const kit = item.actor.items.find(item => identifier(item) === "healers-kit" && availableUses(item));
  if (!target.isOwner || !kit) {
    ui.notifications.warn(text("A healer’s kit with a use is required.", "Нужен набор лекаря с доступным применением."));
    return;
  }
  const rows = [["heal", text("Restore hit points", "Восстановить хиты")]];
  if (target.system.attributes.hp.value === 0) rows.push(["stabilize", text("Stabilize and restore 1 HP", "Стабилизировать и восстановить 1 хит")]);
  const mode = await chooseValue(item.name, rows);
  if (!mode) return;
  if (mode === "heal" && target.getFlag(MODULE, "featHealerSpent") && requirementMode(item) !== "effects") {
    ui.notifications.warn(text("The target needs a rest before this healing can be repeated.", "Цели нужен отдых для повторного лечения."));
    return;
  }
  if (!await spendUses(kit, 1)) return;
  const amount = mode === "stabilize" ? 1 : await value(item, `(${ruleValue("healer", "healing", item)}) + ${hitDice(target)}`, origin);
  await target.applyDamage([{ type: "healing", value: amount }], { invertHealing: true });
  if (mode === "heal") await target.setFlag(MODULE, "featHealerSpent", true);
}

async function inspire(item) {
  const tokens = await chooseTargets(item, targetsFor(item.actor, 30, token => token.actor.isOwner
    && !token.actor.getFlag(MODULE, "featInspiringLeaderSpent")), 6);
  const amount = Number(item.actor.system.details.level) + item.actor.system.abilities.cha.mod;
  for (const token of tokens) {
    await temporaryHP(token.actor, amount);
    await token.actor.setFlag(MODULE, "featInspiringLeaderSpent", true);
  }
}

async function telekinesis(item, target, origin) {
  const toward = await chooseValue(item.name, [["push", text("Push away", "От себя")], ["pull", text("Pull closer", "К себе")]]);
  if (!toward) return;
  const willing = await chooseFor(target.actor, "feat-telekinesis", { target: target.name });
  const difficulty = dc(item);
  if (!willing) {
    const roll = await rollSpellSave(target, { ability: "str", dc: difficulty, origin, ruleDocument: item });
    if (!roll || roll.total >= difficulty) return;
  }
  await planMovement(target, ruleValue("telekinetic", "distance", item), { allowedActions: ["displace"], name: item.name });
}

async function contest(item, token, origin, { pin=false, shove=false }={}) {
  const source = activeToken(item.actor);
  if (!source || !canChoose(item, token)) return;
  if (pin && !token.actor.effects.some(effect => effect.statuses.has("grappled")
    && (effect.getFlag(MODULE, "featGrapple")?.holder === source.uuid || effect.getFlag(MODULE, "barbarianGrapple")?.source === source.uuid))) return;
  const skill = await chooseFor(token.actor, "barbarian-grapple-defense", { target: token.name },
    { choices: ["ath", "acr"].map(key => ({ id: key, name: CONFIG.DND5E.skills[key].label })) });
  if (!skill) return;
  const attack = await rollSkillCheck(source, { skill: "ath", origin, phase: "feat-contest" });
  const defense = attack && await rollSkillCheck(token, { skill, origin, phase: "feat-contest" });
  if (!defense || attack.total <= defense.total) return;
  if (shove) {
    const choice = await chooseValue(item.name, [["prone", text("Knock prone", "Сбить с ног")],
      ["push", text("Push", "Толкнуть")]]);
    if (choice === "prone") await token.actor.toggleStatusEffect("prone", { active: true });
    if (choice === "push") await planMovement(token, 5, { allowedActions: ["displace"], name: item.name });
    return;
  }
  if (pin) {
    for (const target of [token, source]) await featRollMark(item, target, "featPin", { holder: source.uuid, victim: token.uuid }, [], ["restrained"], null);
  } else await featRollMark(item, token, "featGrapple", { holder: source.uuid }, [], ["grappled"], null);
}

const sameTurn = () => {
  const combat = game.combats.active;
  return combat?.started ? `${combat.id}.${combat.round}.${combat.turn}` : `outside.${Math.floor(game.time.worldTime / 6)}`;
};

function recentAttack(actor, origin, predicate) {
  return [...game.messages].reverse().find(attack => attack.type === "attack" && attack.timestamp <= origin.timestamp
    && origin.timestamp - attack.timestamp < 120000 && attack.getAssociatedActor()?.uuid === actor.uuid && predicate(attack));
}
const sizeOK = (item, token) => canChoose(item, token)
  && sizeOrder.indexOf(token.actor.system.traits.size) <= sizeOrder.indexOf(item.actor.system.traits.size) + 1;

async function disciplineAction(item, origin) {
  const actor = item.actor;
  const source = activeToken(actor);
  const key = identifier(item);
  const target = (range, match=token => canChoose(item, token)) => chooseTarget(item, range, match);
  switch (key) {
    case "healer": {
      const token = await target(5, entry => entry.actor.isOwner);
      if (token) await heal(item, token, origin);
      break;
    }
    case "inspiring-leader": await inspire(item); break;
    case "telekinetic": {
      const token = await target(ruleValue("telekinetic", "range", item));
      if (token) await telekinesis(item, token, origin);
      break;
    }
    case "grappler":
    case "tavern-brawler":
    case "shield-master": {
      if (key === "shield-master" && !actor.itemTypes.equipment.some(gear => gear.system.equipped && gear.system.type.value === "shield")) break;
      const token = await target(5, token => sizeOK(item, token));
      if (token) await contest(item, token, origin, { pin: key === "grappler", shove: key === "shield-master" });
      break;
    }
    case "gift-of-gem-dragon": {
      const token = await target(10);
      if (token) await harm(item, token, "2d8", "force", origin, { ability: "str", half: true,
        after: failed => failed && planMovement(token, 10, { allowedActions: ["displace"], name: item.name }) });
      break;
    }
    case "fury-of-the-frost-giant": {
      const token = await target(30);
      if (token) await harm(item, token, "1d8 + @prof", "cold", origin, { ability: "con", after: failed => failed
        && featRollMark(item, token, "featFrostGiant", {}, [{ key: "system.attributes.movement.walk", value: "0", type: "override" }]) });
      break;
    }
    case "ember-of-the-fire-giant": {
      const tokens = await chooseTargets(item, targetsFor(actor, 15, token => canChoose(item, token)), Infinity);
      for (const token of tokens) await harm(item, token, "1d8 + @prof", "fire", origin, { ability: "dex", half: true, status: "blinded" });
      break;
    }
    case "knight-of-the-rose": {
      const token = await target(30, token => token.actor.isOwner);
      const ability = selected(item)?.ability ?? "cha";
      if (token) await temporaryHP(token.actor, await value(item, `1d8 + @prof + @abilities.${ability}.mod`, origin));
      break;
    }
    case "dwarven-fortitude": await actor.rollHitDie({}, { configure: true }); break;
    case "fade-away":
      if (source) await featRollMark(item, source, "featFadeAway", { turn: sameTurn() }, [], ["invisible"], 12);
      break;
    case "chef": {
      const tokens = await chooseTargets(item, targetsFor(actor, 30, token => token.actor.isOwner), 4 + actor.system.attributes.prof);
      for (const token of tokens) await token.actor.setFlag(MODULE, "featChefMeal", item.uuid);
      break;
    }
    case "gift-of-chromatic-dragon": {
      const type = await chooseValue(item.name, elementsWithPoison.map(type => [type, CONFIG.DND5E.damageTypes[type].label]));
      if (type && source) await featRollMark(item, source, "featChromaticReaction", { type }, [], [], 6);
      break;
    }
    case "soul-of-the-storm-giant":
      if (source) await featRollMark(item, source, "featStormGiant", {}, ["lightning", "thunder"].map(type =>
        ({ key: "system.traits.dr.value", value: type, type: "add" })), [], 6);
      break;
    case "guile-of-the-cloud-giant":
      if (source) await planMovement(source, 30, { allowedActions: ["teleport"], name: item.name });
      break;
    case "martial-adept": {
      const known = selected(item)?.maneuvers;
      if (!known?.length || !availableUses(item)) return;
      const maneuver = await chooseValue(item.name, known.map(id => [id, text("Use " + id.replaceAll("-", " "), "Приём " + id)]));
      if (!maneuver || !await spendUses(item, 1)) return;
      await value(item, "1d6", origin);
      break;
    }
    case "strixhaven-mascot": {
      const familiar = await target(60, token => token.actor.isOwner
        && (token.actor.system.details.type?.subtype?.toLowerCase().includes("familiar") || token.actor.getFlag(MODULE, "familiar")));
      if (!source?.isOwner || !familiar?.isOwner) break;
      const first = { x: source.x, y: source.y, elevation: source.elevation };
      const second = { x: familiar.x, y: familiar.y, elevation: familiar.elevation };
      await source.move(second, { movementAction: "teleport" });
      await familiar.move(first, { movementAction: "teleport" });
      break;
    }
    case "polearm-master": {
      const weapons = actor.itemTypes.weapon.filter(gear => gear.system.equipped && ["glaive", "halberd", "quarterstaff", "spear"].includes(identifier(gear)));
      const attack = recentAttack(actor, origin, chat => weapons.includes(chat.getAssociatedItem()));
      if (attack && weapons.length) {
        const item = attack.getAssociatedItem();
        const atk = item.system.activities.find(a => a.type === "attack");
        await atk.rollAttack({}, {}, { data: { flags: { [MODULE]: { featPolearm: true, featActivation: "bonus" } } } });
      }
      break;
    }
    default: break;
  }
}

const choices = new Set([
  "healer", "inspiring-leader", "telekinetic", "grappler", "tavern-brawler", "shield-master",
  "gift-of-gem-dragon", "fury-of-the-frost-giant", "ember-of-the-fire-giant",
  "knight-of-the-rose", "dwarven-fortitude", "fade-away", "chef", "gift-of-chromatic-dragon",
  "soul-of-the-storm-giant", "guile-of-the-cloud-giant", "martial-adept",
  "strixhaven-mascot", "polearm-master"
]);

export function registerFeatActions(supported) {
  Hooks.on("dnd5e.preUseActivity", activity => {
    const { item, actor } = activity;
    const key = identifier(item);
    if (!supported() || !choices.has(key) || !rules(item) || !automationEnabled("feats", item)
      || activity.activation?.type !== "reaction") return;
    const token = activeToken(actor);
    if (token && requirementMode(item) === "strict" && !reactionAvailable(token)) return false;
  });
  Hooks.on("dnd5e.postUseActivity", (activity, _usage, result) => {
    const { item } = activity;
    if (!supported() || !result.message || !choices.has(identifier(item)) || !rules(item) || !automationEnabled("feats", item)) return;
    void runOnce(`${result.message.id}.feat-action`, () => disciplineAction(item.actor.items.get(item.id) ?? item, result.message));
  });
  Hooks.on("dnd5e.restCompleted", actor => {
    if (!supported() || !actor.isOwner) return;
    const flags = Object.fromEntries(["featHealerSpent", "featInspiringLeaderSpent"].filter(key => actor.getFlag(MODULE, key))
      .map(key => [flag(`-=${key}`), null]));
    if (Object.keys(flags).length) void actor.update(flags);
  });
  Hooks.on("dnd5e.preRollHitDieV2", (process, _dialog, message) => {
    const actor = process.subject;
    if (!supported() || !actor.getFlag(MODULE, "featChefMeal")) return;
    process.rolls[0]?.parts.push("1d8");
    foundry.utils.setProperty(message.data, flag("featChefConsumed"), true);
  });
  Hooks.on("dnd5e.postRollHitDie", (rolls, { subject }) => {
    if (supported() && subject.isOwner && rolls[0]?.parent?.getFlag(MODULE, "featChefConsumed")) {
      void subject.unsetFlag(MODULE, "featChefMeal");
    }
  });
  Hooks.on("dnd5e.postRollAttack", (rolls, { subject }) => {
    if (!supported() || !subject.actor.isOwner || rolls[0]?.parent?.author?.id !== game.user.id) return;
    for (const effect of subject.actor.effects.filter(effect => effect.getFlag(MODULE, "featFadeAway"))) void effect.delete();
  });
  Hooks.on("dnd5e.preCalculateDamage", (actor, damages, options) => {
    if (!supported() || !options.originatingMessage || sourceDamage(options.originatingMessage)?.uuid === actor.uuid) return;
    const ward = actor.effects.find(effect => effect.getFlag(MODULE, "featChromaticReaction") && !effect.disabled && !effect.system.expired);
    if (ward) for (const damage of damages) {
      if (damage.type === ward.getFlag(MODULE, "featChromaticReaction").type
        && !actor.system.traits.dr.value.has(damage.type)) damage.value = Math.floor(damage.value / 2);
    }
  });
}
