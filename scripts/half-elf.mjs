import { customizeOrigin } from "./species/custom-origin.mjs";
import { bookAllowed } from "./sources.mjs";
import { automationEnabled, ruleValue } from "./rule-config.mjs";
import { escape, form, local, runOnce, select, warn } from "./paladin/foundry.mjs";
import { MODULE } from "./paladin/rules.mjs";

const races = {
  standard: [],
  high: ["standard", "high-training", "high-cantrip"],
  wood: ["standard", "wood-training", "wood-fleet", "wood-mask"],
  drow: ["standard", "drow"],
  aquatic: ["standard", "aquatic"],
  detection: [],
  storm: []
};

export function halfElfData(item, heritage, trait) {
  const data = item.toObject();
  const options = data.flags[MODULE];
  const variant = options.halfElfHeritages[trait];
  if (variant) {
    Object.assign(data.system, {
      source: variant.source, advancement: variant.advancement, movement: variant.movement
    });
    data.effects = variant.effects;
    for (const effect of data.effects) delete effect._key;
  }
  options.halfElfHeritage = { heritage, trait };
  // The catalogue holds the variant templates. The character only needs the chosen advancement.
  delete options.halfElfHeritages;
  return data;
}

const PACK = `${MODULE}.origins-2014`;
const RACE = "DlaHalfElf000001";
const lineage = item => item?.type === "race" && (item.system.identifier === "half-elf"
  || item.system.identifier?.startsWith("half-elf-"));
const catalogue = item => automationEnabled("origins", item) && lineage(item) && item.getFlag(MODULE, "halfElfHeritages");
const ownsLineage = item => automationEnabled("origins", item) && lineage(item) && !item.getFlag(MODULE,"speciesEdition") && (item.getFlag(MODULE, "contentLocale")
  || item._stats?.compendiumSource?.startsWith(`Compendium.${PACK}.`));

export function heritageManager(actor, data, existing) {
  const Manager = dnd5e.applications.advancement.AdvancementManager;
  const manager = Manager.forNewItem(actor, data);
  if (!existing) return manager;
  const previous = manager.clone.items.get(existing.id);
  if (!previous) return manager;
  const level = Manager.currentLevel(previous, manager.clone);
  const undo = Array.from({ length: level + 1 }, (_, step) => Manager.flowsForLevel(previous, step))
    .flat().reverse().map(flow => ({ type: "reverse", flow, automatic: true }));
  manager.steps.unshift(...undo, { type: "delete", item: previous, automatic: true });
  return manager;
}

async function chooseHalfElf(actor, item, existing) {
  item = catalogue(item) ? item : await game.packs.get(PACK)?.getDocument(RACE);
  if (!item || (existing ? !actor.items.has(existing.id) : actor.itemTypes.race.length)) return;
  const separateMarks = game.packs.get(`${MODULE}.races-2014`);
  const chosenMark = existing?.getFlag(MODULE, "halfElfHeritage")?.heritage;
  const book = key => key === "standard" ? "PHB" : ["detection", "storm"].includes(key) ? "ERLW" : "SCAG";
  const choices = Object.keys(races).filter(key => bookAllowed(book(key)) && ruleValue("half-elf", key, existing ?? item)
    && (!separateMarks || !["detection", "storm"].includes(key) || key === chosenMark))
    .map(key => [key, local(`Heritage.${key}`)]);
  if (!choices.length) return warn("NoHeritages");
  const response = await form(item.name, select("heritage", local("ChooseHeritage"), choices), { modal: true });
  const heritage = response?.get("heritage");
  if (!choices.some(([key]) => key === heritage)) return;
  let trait = heritage;
  if (races[heritage].length) {
    const features = races[heritage].map(key => [key, local(`HeritageTrait.${key}`)]);
    const decision = await form(item.name, `<p>${escape(local(`Heritage.${heritage}`))}</p>`
      + select("trait", local("ChooseHeritageTrait"), features), { modal: true });
    trait = decision?.get("trait");
    if (!races[heritage].includes(trait)) return;
  }
  if (existing ? !actor.items.has(existing.id) : actor.itemTypes.race.length) return;
  const data = halfElfData(item, heritage, trait);
  if (existing) {
    const current = existing.toObject();
    const previous = current.flags[MODULE];
    const variant = data.flags[MODULE].halfElfHeritage;
    const saved = current.system.description;
    data.flags = { ...data.flags, ...current.flags, [MODULE]: { ...previous, halfElfHeritage: variant } };
    delete data.flags[MODULE].halfElfHeritages;
    data.system.description = saved;
    data.img = current.img;
    if (!current.system.identifier.startsWith("half-elf-")) data.name = current.name;
  }
  data._stats = { compendiumSource: item.uuid };
  if (!await customizeOrigin(actor, data, existing) || actor.itemTypes.race[0]?.id !== existing?.id) return;
  heritageManager(actor, data, existing).render(true);
}

function showChoiceButton(html, race, actor) {
  if (!ownsLineage(race) || !actor.isOwner || !html?.querySelector
    || html.querySelector("[data-dla-heritage]")) return;
  const header = html.querySelector(".sheet-header") ?? html.querySelector("header");
  if (!header) return;
  const button = document.createElement("button");
  button.type = "button";
  button.dataset.dlaHeritage = "";
  button.textContent = local("ChooseHeritage");
  button.addEventListener("click", () => void runOnce(`${actor.uuid}.half-elf`,
    () => chooseHalfElf(actor, undefined, race)));
  header.append(button);
}

export function registerHalfElf(supported) {
  const eligible = actor => supported() && actor?.type === "character" && actor.isOwner && automationEnabled("origins", actor);
  const open = (actor, item, existing) => void runOnce(`${actor.uuid}.half-elf`,
    () => chooseHalfElf(actor, item, existing));
  Hooks.on("dnd5e.dropCreateItems", (sheet, items, options) => {
    const actor = sheet.actor ?? sheet.inventorySource;
    if (!eligible(actor) || options?.behavior === "move") return;
    const item = items.find(catalogue);
    const existing = actor.itemTypes.race[0];
    if (!item || (existing && !ownsLineage(existing))) return;
    open(actor, item, existing);
    return false;
  });
  Hooks.on("dnd5e.preAdvancementManagerRender", manager => {
    const actor = manager.actor;
    if (!eligible(actor) || actor.itemTypes.race.length) return;
    const item = manager.clone.itemTypes.race.find(catalogue);
    if (!item) return;
    open(actor);
    return false;
  });
  Hooks.on("preCreateItem", (item, _data, _options, userId) => {
    if (userId !== game.user.id || !eligible(item.actor) || item.actor.itemTypes.race.length || !catalogue(item)) return;
    open(item.actor);
    return false;
  });
  Hooks.on("renderCharacterActorSheet", (sheet, html) => {
    if (eligible(sheet.actor)) showChoiceButton(html, sheet.actor.itemTypes.race[0], sheet.actor);
  });
  Hooks.on("renderItemSheet5e", (sheet, html) => {
    const race = sheet.item ?? sheet.document;
    if (eligible(race?.actor)) showChoiceButton(html, race, race.actor);
  });
}
