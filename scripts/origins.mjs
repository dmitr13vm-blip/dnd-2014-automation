import { availableUses, escape, form, local, readDocument, runOnce, select, spendUses } from "./paladin/foundry.mjs";
import { MODULE } from "./paladin/rules.mjs";

const EQUIPMENT = `${MODULE}.equipment-2014`;
const ANTE = "three-dragon-ante";
const OTHER_EQUIPMENT = ["ink-bottle", "ink-pen", "paper", "signet-ring", "fine-clothes", "pouch"];
const rollKinds = ["attack", "skill", "abilityCheck", "savingThrow", "toolCheck"];

function feature(actor, key) {
  return actor?.itemTypes?.feat?.find(item => item.system.identifier === key && item.getFlag(MODULE, "originFeature"));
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

function rewarded(actor) {
  return actor?.itemTypes?.background?.find(item => item.getFlag(MODULE, "rewarded"));
}

async function giftedEquipment(actor) {
  const background = rewarded(actor);
  const pack = game.packs.get(EQUIPMENT);
  if (!background || !pack || actor.getFlag(MODULE, "rewardedEquipment")) return;
  const equipment = await pack.getDocuments();
  const matching = equipment.filter(item => {
    const key = item.getFlag(MODULE, "rewardedGamingSet");
    return key && actor.system.tools[key]?.value > 0;
  });
  const a = background.system.advancement.find(entry => entry.type === "Trait"
    && entry.configuration.choices?.some(choice => [...choice.pool].includes("tool:game:*")));
  const awarded = [...(a?.value?.chosen ?? [])][0]?.split(":").at(-1);
  let gameSet = matching.find(item => item.getFlag(MODULE, "rewardedGamingSet") === awarded);
  if (!gameSet) {
    const options = matching.map(item => [item.id, item.name]);
    if (!options.length) return warn("RewardedChooseGame");
    const option = matching.length === 1 ? matching[0].id : (await form(background.name,
      select("game", local("RewardedChooseGame"), options)))?.get("game");
    gameSet = matching.find(item => item.id === option);
    if (!gameSet) return;
  }
  const sources = [...OTHER_EQUIPMENT.map(key => equipment.find(item => item.id.startsWith("DlaRewardGear")
    && item.system.identifier === key)), gameSet];
  if (sources.some(item => !item)) return warn("GearUnavailable");
  const existing = new Set(actor.items.map(item => item.getFlag(MODULE, "rewardedGift")));
  const entries = sources.filter(item => !existing.has(item.id)).map(item => {
    const data = item.toObject();
    delete data._id;
    data._stats = { compendiumSource: item.uuid };
    data.flags[MODULE].rewardedGift = item.id;
    if (item.system.identifier === "paper") data.system.quantity = 5;
    if (item.system.identifier === "pouch") data.system.currency.gp = 18;
    return data;
  });
  if (entries.length) await actor.createEmbeddedDocuments("Item", entries);
  await actor.setFlag(MODULE, "rewardedEquipment", true);
}

function rewardedButton(app, html) {
  const actor = app.actor;
  if (!actor?.isOwner || !rewarded(actor) || actor.getFlag(MODULE, "rewardedEquipment")
    || !html?.querySelector || html.querySelector("[data-dla-rewarded]")) return;
  const button = document.createElement("button");
  button.type = "button";
  button.dataset.dlaRewarded = "true";
  button.textContent = local("RewardedGear");
  button.addEventListener("click", () => void runOnce(`${actor.uuid}.rewarded-gear`, () => giftedEquipment(actor)));
  (html.querySelector(".sheet-header") ?? html).append(button);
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
  Hooks.once("setup", () => {
    CONFIG.DND5E.tools[ANTE] = { ability: "wis", id: `Compendium.${EQUIPMENT}.Item.DlaRewardGear010` };
    installLucky(supported);
  });
  Hooks.on("dnd5e.preRollSavingThrowV2", (...args) => { if (supported()) feySave(...args); });
  Hooks.on("dnd5e.postBuildSkillRollConfig", (...args) => { if (supported()) racialSkill(...args); });
  Hooks.on("dnd5e.postBuildToolCheckRollConfig", (...args) => { if (supported()) racialTool(...args); });
  Hooks.on("renderCharacterActorSheet", (...args) => { if (supported()) rewardedButton(...args); });
}
