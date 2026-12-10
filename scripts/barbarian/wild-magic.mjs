import { ruleValue } from "../rule-config.mjs";
import { measureWithin } from "../geometry.mjs";
import { activeToken, availableUses, escape, readDocument, runOnce, sendNotice, spendUses } from "../paladin/foundry.mjs";
import { MODULE } from "../paladin/rules.mjs";
import { rollSpellSave } from "../paladin/spell-saves.mjs";
import { barbarianSave, chooseValue, chooseTarget, chooseTargets, damageRoll, featRollMark, planMovement, targetsFor, temporaryHP } from "./effects.mjs";
import { enchantThrown } from "./paths.mjs";
import { attainedRageState } from "./rage.mjs";
import { add, feature, rageState, setting, statusEffect, turnKey } from "./rules.mjs";

export const SURGES = [1, 2, 3, 4, 5, 6, 7, 8];
const AWARENESS = "barbarianAwareness";
const awarenessReports = new WeakMap();

export function surgeOptions(first, second) {
  if (second === undefined) return [first];
  return first === second ? SURGES : [first, second];
}

async function clearWildSurge(actor, state) {
  const prior = actor.items.get(state.wildWeapon);
  const effects = prior?.effects.filter(effect => effect.getFlag(MODULE, "barbarianInfusion") === state.id);
  if (effects?.length) await prior.deleteEmbeddedDocuments("ActiveEffect", effects.map(effect => effect.id));
}

export async function rollWildSurge(actor) {
  const item = feature(actor, "wild-surge");
  const state = rageState(actor);
  if (!item || !state) return;
  await clearWildSurge(actor, state);
  const controlled = feature(actor, "controlled-surge");
  const roll = await new Roll(controlled ? "2d8" : "1d8").evaluate();
  await roll.toMessage({ flavor: item.name, speaker: ChatMessage.getSpeaker({ actor }) },
    { messageMode: CONFIG.Dice.BasicRoll.getMessageMode() });
  const results = roll.dice[0].results.map(row => row.result);
  const options = surgeOptions(...results);
  let result = options[0];
  if (options.length > 1) result = Number(await chooseValue(item.name, options.map(value => [String(value), setting(`Surge.${value}`)]))) || result;
  await attainedRageState(actor, { surge: result, wildWeapon: null, wildBurst: null });
  await sendNotice(actor, `<p><strong>${escape(item.name)}</strong></p><p>${escape(setting(`Surge.${result}`))}</p>`);
  await triggerWildSurge(item, result, false);
}

export async function triggerWildSurge(item, result=rageState(item.actor)?.surge, repeat=true) {
  const actor = item.actor;
  const source = activeToken(actor);
  if (!source || repeat && ![2, 3, 8].includes(result)) return;
  if (result === 1) {
    const targets = await chooseTargets(item, targetsFor(actor, ruleValue("wild-tendrils", "range", item), token => token !== source), Number.POSITIVE_INFINITY);
    for (const token of targets) if (token.actor.isOwner) await damageRoll(item, token, "1d12", "necrotic", { save: "con", group: "wild-tendrils" });
    const extra = await new Roll(ruleValue("wild-tendrils", "tempHP", item), actor.getRollData()).evaluate();
    await extra.toMessage({ flavor: item.name }, { messageMode: CONFIG.Dice.BasicRoll.getMessageMode() });
    await temporaryHP(actor, extra.total);
  } else if (result === 2) {
    await planMovement(source, 30, { allowedActions: ["blink"], name: item.name });
  } else if (result === 3) {
    const target = await chooseTarget(item, ruleValue("wild-spirit", "range", item));
    if (target) {
      const { x, y } = target.getCenterPoint();
      await attainedRageState(actor, { wildBurst: { x, y, elevation: target.elevation, scene: source.parent.id, turn: turnKey(actor) } });
    }
  } else if (result === 4) {
    const weapons = actor.itemTypes.weapon.filter(item => item.system.equipped);
    const id = await chooseValue(item.name, weapons.map(weapon => [weapon.id, weapon.name]));
    const weapon = weapons.find(item => item.id === id);
    if (weapon) {
      const state = await attainedRageState(actor, { wildWeapon: id });
      await enchantThrown(weapon, item, state, { light: true });
    }
  } else if (result === 8) {
    const token = await chooseTarget(item, ruleValue("wild-light", "range", item), target => target !== source);
    if (!token?.actor?.isOwner) return;
    const { ability, dc } = barbarianSave(item, "con", { group: "wild-light" });
    const save = await rollSpellSave(token, { ability, dc, ruleDocument: item });
    if (save && save.total < dc) {
      await damageRoll(item, token, "1d6", "radiant", { group: "wild-light" });
      if (!token.actor.system.traits.ci.value.has("blinded")) {
        await featRollMark(item, token, "barbarianWildBlind", {}, [], ["blinded"]);
      }
    }
  }
}

export async function burstAtTurnEnd(actor, source) {
  const state = rageState(actor);
  const burst = state?.wildBurst;
  const item = feature(actor, "wild-surge");
  if (!source || !item || state.surge !== 3 || !burst || source.parent.id !== burst.scene) return;
  await attainedRageState(actor, { wildBurst: null });
  const center = { ...burst, parent: source.parent, getCenterPoint: () => burst,
    getSize: () => ({ width: 0, height: 0 }), getOccupiedGridSpaceOffsets: () => [] };
  for (const token of source.parent.tokens) {
    if (token.actor?.isOwner && measureWithin(center, token, ruleValue("wild-spirit", "radius", item))) {
      await damageRoll(item, token, "1d6", "force", { save: "dex", group: "wild-spirit" });
    }
  }
}

export async function useBolsteringMagic(item) {
  if (!availableUses(item)) return;
  const token = await chooseTarget(item, 5);
  if (!token?.actor?.isOwner) return;
  const mode = await chooseValue(item.name, ["bonus", "slot"].map(key => [key, setting(`Bolster.${key}`)]));
  if (mode === "bonus") {
    if (!await spendUses(item, 1)) return;
    await featRollMark(item, token, "barbarianBolstered", {}, [
      add("system.rolls.attack.bonus", "1d3"), add("system.rolls.ability.check.bonus", "1d3")
    ], [], 600);
  } else if (mode === "slot") {
    const target = token.actor;
    if (target.getFlag(MODULE, "barbarianBolsteredSlot")) return;
    const roll = await new Roll("1d3").evaluate();
    await roll.toMessage({ flavor: item.name }, { messageMode: CONFIG.Dice.BasicRoll.getMessageMode() });
    const slots = Object.entries(target.system.spells)
      .filter(([key, slot]) => /^(spell[1-9]|pact)$/.test(key) && slot.level <= roll.total && slot.value < slot.max);
    const slot = await chooseValue(item.name, slots.map(([key, data]) => [key, setting("Slot", { level: data.level })]));
    if (!slot || !await spendUses(item, 1)) return;
    await target.update({ [`system.spells.${slot}.value`]: target.system.spells[slot].value + 1,
      [`flags.${MODULE}.barbarianBolsteredSlot`]: true });
  }
}

export async function resetSpellSlot(actor) {
  if (actor.getFlag(MODULE, "barbarianBolsteredSlot")) await actor.unsetFlag(MODULE, "barbarianBolsteredSlot");
}

export async function magicAwareness(item, message) {
  const actor = item.actor;
  const source = activeToken(actor);
  if (!source) return;
  const old = actor.effects.find(effect => effect.getFlag(MODULE, AWARENESS));
  if (old) await old.delete();
  const mark = { turn: turnKey(actor, source), recipient: message?.author?.id ?? game.user.id };
  const [effect] = await actor.createEmbeddedDocuments("ActiveEffect", [
    statusEffect(item.name, item.img, AWARENESS, mark, { duration: { value: 12, units: "seconds" } })
  ]);
  if (effect) await reportAwareness(effect, mark, actor);
}

async function reportAwareness(effect, mark, actor) {
  const rows = new Set();
  for (const token of targetsFor(actor, 60)) {
    const actor = token.actor;
    for (const effect of actor.effects) {
      if (effect.disabled || effect.isSuppressed || effect.duration?.expired) continue;
      const origin = readDocument(effect.origin);
      if (origin?.type !== "spell" && !effect.system?.magical) continue;
      const school = CONFIG.DND5E.spellSchools[origin?.system?.school]?.label;
      rows.add(school ? setting("MagicSchool", { name: token.name, school }) : setting("MagicNearby", { name: token.name }));
    }
    if (actor.itemTypes.equipment?.some(item => item.system.properties?.has("mgc"))
      || actor.itemTypes.weapon?.some(item => item.system.properties?.has("mgc"))) {
      rows.add(setting("MagicNearby", { name: token.name }));
    }
  }
  const result = JSON.stringify([...rows].sort());
  if (awarenessReports.get(effect) === result) return;
  awarenessReports.set(effect, result);
  await sendNotice(actor, rows.size ? `<ul>${[...rows].map(row => `<li>${escape(row)}</li>`).join("")}</ul>`
    : `<p>${escape(setting("MagicAbsent"))}</p>`, [mark.recipient]);
}

export function updateMagicAwareness(scene) {
  for (const token of scene?.tokens ?? []) for (const effect of token.actor?.effects ?? []) {
    const mark = effect.getFlag(MODULE, AWARENESS);
    if (mark?.recipient === game.user.id && !effect.disabled && !effect.duration?.expired) {
      void runOnce(`${effect.uuid}.magic-awareness`, () => reportAwareness(effect, mark, token.actor));
    }
  }
}

export async function expireMagicAwareness(actor, turn) {
  const effect = actor.effects.find(effect => effect.getFlag(MODULE, AWARENESS) && effect.getFlag(MODULE, AWARENESS).turn !== turn);
  if (effect) await effect.delete();
}

export function wildThorns(victim, attacker, message) {
  const item = feature(victim.actor, "wild-surge");
  const state = rageState(victim.actor);
  if (item && state?.surge === 5 && attacker?.actor?.isOwner && attacker !== victim) {
    return damageRoll(item, attacker, "1d6", "force", { origin: message, group: "wild-retribution" });
  }
}
