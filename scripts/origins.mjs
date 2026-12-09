import { automationEnabled } from "./rule-config.mjs";
import { availableUses, escape, form, local, readDocument, select, spendUses } from "./paladin/foundry.mjs";
import { MODULE } from "./paladin/rules.mjs";
import { registerTough } from "./tough.mjs";
import { registerHalfElf } from "./half-elf.mjs";
import { registerBackgrounds } from "./backgrounds.mjs";

import { registerBackgroundCombat } from "./background-combat.mjs";
import { registerBackgroundMagic } from "./background-magic.mjs";

const EQUIPMENT = `${MODULE}.equipment-2014`;
const ANTE = "three-dragon-ante";
const rollKinds = ["attack", "skill", "abilityCheck", "savingThrow", "toolCheck"];

function feature(actor, key) {
  return actor?.itemTypes?.feat?.find(item => item.system.identifier === key
    && automationEnabled("origins", item) && item.getFlag(MODULE, "originFeature"));
}

function sourceItem(config, message) {
  const origin = message?.data?.system?.origin ?? config.origin;
  const spell = (typeof origin === "string" ? game.messages.get(origin) : origin)?.getAssociatedItem?.();
  const flag = message?.data?.flags?.[MODULE]?.spellSave?.item;
  return spell ?? readDocument(flag);
}

function feySave(config, _dialog, message) {
  if (!feature(config.subject, "fey-ancestry")) return;
  const item = sourceItem(config, message);
  if (!item || !item.effects?.some(effect => effect.statuses.has("charmed"))) return;
  for (const roll of config.rolls ?? []) (roll.options ??= {}).advantage = true;
}

function racialSkill(process, roll) {
  const actor = process.subject;
  const skill = roll.options?.skill ?? process.skill;
  const ability = roll.options?.ability ?? process.ability;
  if ((skill === "inv" && ability === "int" || skill === "ins" && ability === "wis")
    && feature(actor, "deductive-intuition")) roll.parts.push("1d4");
  if (skill === "acr" && ability === "dex" && feature(actor, "windwrights-intuition")) roll.parts.push("1d4");
}

function racialTool(process, roll) {
  const item = process.subject;
  const actor = item?.actor ?? item;
  const tool = item?.system?.type?.baseItem ?? roll.options?.tool ?? process.tool;
  if (["navg", "navigator", "navigators-tools"].includes(tool) && feature(actor, "windwrights-intuition")) {
    roll.parts.push("1d4");
  }
}

async function useLuck(actor, rolls, attackAgainst=false) {
  const item = feature(actor, "lucky");
  if (!item?.isOwner || !availableUses(item) || !rolls[0]?.d20?.results?.some(result => result.active)) return;
  const prompt = await form(item.name, `<p>${escape(local("LuckyPrompt"))}</p>`, { modal: true });
  if (!prompt || !(await spendUses(item, 1))) return;
  const roll = rolls[0];
  const die = roll.d20;
  const bonusRoll = await new Roll("1d20").evaluate();
  const original = die.results.filter(result => result.active || !attackAgainst)
    .map(result => result.result);
  const options = [...original.map((value, i) => [`roll-${i}`, local("LuckyOriginal", { value })]),
    ["luck", local("LuckyNew", { value: bonusRoll.total })]];
  const choice = await form(item.name, select("die", local("LuckyResult"), options), { modal: true });
  const option = choice?.get("die");
  if (!options.some(([id]) => id === option)) return;
  const value = option === "luck" ? bonusRoll.total : original[Number(option.slice(5))];
  for (const result of die.results) result.active = false;
  die.results.push({ result: value, active: true });
  roll._total = roll._evaluateTotal();
}

function installLucky(supported) {
  const D20 = CONFIG.Dice.D20Roll;
  const original = D20.buildEvaluate;
  D20.buildEvaluate = async function (rolls, config, message) {
    await original.call(this, rolls, config, message);
    if (!supported() || config.evaluate === false || !config.hookNames?.some(hook => rollKinds.includes(hook))) return;
    const source = config.subject?.actor ?? config.subject;
    await useLuck(source, rolls);
    if (!config.hookNames.includes("attack")) return;
    const targets = message.data?.system?.targets ?? [];
    const target = targets.length === 1 ? readDocument(targets[0].token)?.actor : null;
    if (target?.isOwner && target !== source) await useLuck(target, rolls, true);
  };
}

export function registerOrigins(supported) {
  const ownContent = () => game.system.id === "dnd5e" && automationEnabled("origins");
  registerHalfElf(ownContent);
  registerTough(ownContent);
  registerBackgrounds(ownContent);
  registerBackgroundMagic(ownContent);
  registerBackgroundCombat(ownContent);
  Hooks.once("setup", () => {
    CONFIG.DND5E.tools[ANTE] = { ability: "wis", id: `Compendium.${EQUIPMENT}.Item.DlaRewardGear010` };
    const custom = game.i18n.lang === "ru" ? ["Краульский", "Ведалкенский", "Локсодонский", "Минотаврский"]
      : ["Kraul", "Vedalken", "Loxodon", "Minotaur"];
    for (const [i, key] of ["kraul", "vedalken", "loxodon", "minotaur"].entries()) {
      CONFIG.DND5E.languages.exotic.children[key] ??= custom[i];
    }
    CONFIG.DND5E.vehicleTypes.air ??= "Aircraft";
    installLucky(supported);
  });
  Hooks.on("dnd5e.preRollSavingThrowV2", (...args) => { if (supported()) feySave(...args); });
  Hooks.on("dnd5e.postBuildSkillRollConfig", (...args) => { if (supported()) racialSkill(...args); });
  Hooks.on("dnd5e.postBuildToolCheckRollConfig", (...args) => { if (supported()) racialTool(...args); });
}
