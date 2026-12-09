import { escape, form, local, runOnce, select } from "./paladin/foundry.mjs";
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

async function chooseHalfElf(sheet, item, items, options) {
  const choices = Object.keys(races).map(key => [key, local(`Heritage.${key}`)]);
  const response = await form(item.name, select("heritage", local("ChooseHeritage"), choices), { modal: true });
  const heritage = response?.get("heritage");
  if (!Object.hasOwn(races, heritage)) return;
  let trait = heritage;
  if (races[heritage].length) {
    const features = races[heritage].map(key => [key, local(`HeritageTrait.${key}`)]);
    const decision = await form(item.name, `<p>${escape(local(`Heritage.${heritage}`))}</p>`
      + select("trait", local("ChooseHeritageTrait"), features), { modal: true });
    trait = decision?.get("trait");
    if (!races[heritage].includes(trait)) return;
  }
  const data = halfElfData(item, heritage, trait);
  const selected = new CONFIG.Item.documentClass(data, { pack: item.pack, parent: item.parent });
  return sheet._onDropCreateItems(options.event, items.map(entry => entry === item ? selected : entry), options);
}

export function registerHalfElf(supported) {
  Hooks.on("dnd5e.dropCreateItems", (sheet, items, options) => {
    if (!supported() || sheet.actor?.type !== "character" || !sheet.actor.isOwner || options.behavior === "move") return;
    const item = items.find(entry => entry.type === "race" && entry.getFlag(MODULE, "halfElfHeritages"));
    if (!item || sheet.actor.itemTypes.race.length) return;
    void runOnce(`${sheet.actor.uuid}.half-elf`, () => chooseHalfElf(sheet, item, items, options));
    return false;
  });
}
