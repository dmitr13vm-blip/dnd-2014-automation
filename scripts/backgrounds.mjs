import { sourceAllowed } from "./sources.mjs";
import { pickEquipment } from "./native-equipment.mjs";
import { automationEnabled, ruleValue } from "./rule-config.mjs";
import { form, local, runOnce, select, warn } from "./paladin/foundry.mjs";
import { MODULE } from "./paladin/rules.mjs";

const ORIGINS = `${MODULE}.origins-2014`;
const EQUIPMENT = `${MODULE}.equipment-2014`;
const setCategories = {
  "music-or-game": ["music", "game"], "music-or-art": ["music", "art"],
  "music-or-disguise": ["music", "disg"], "music-or-arena": ["music"], "art-or-cart": ["art"]
};

let catalogues;

function catalog() {
  const equipment = game.packs.get(EQUIPMENT);
  const origins = game.packs.get(ORIGINS);
  if (!equipment || !origins) return;
  catalogues ??= Promise.all([equipment.getDocuments(), origins.getDocuments()]).catch(error => {
    catalogues = undefined;
    throw error;
  });
  return catalogues;
}

function sourceBackground(actor) {
  return actor.itemTypes.background?.find(item => automationEnabled("origins", item)
    && ruleValue("background", "autoEquipment", item)
    && (item.getFlag(MODULE, "backgroundGear") || item.getFlag(MODULE, "rewarded")));
}

export function chosenTools(background) {
  const result = new Set();
  for (const step of background.system.advancement ?? []) {
    if (step.type !== "Trait") continue;
    for (const key of step.value.chosen ?? []) {
      if (key.startsWith("tool:")) result.add(key.split(":").at(-1));
    }
  }
  return result;
}

function equipmentData(spec, owner, receipt, container) {
  const { item, quantity } = spec;
  const data = item.toObject();
  data._id = foundry.utils.randomID();
  data._stats = { compendiumSource: item.uuid };
  data.system.quantity = quantity;
  data.system.container = container ?? null;
  data.flags[MODULE] ??= {};
  data.flags[MODULE].backgroundGift = { owner, receipt };
  return data;
}

function toolsFor(documents, group) {
  const types = setCategories[group] ?? [group];
  return documents.filter(doc => doc.type === "tool" && (types.includes(doc.system.type?.value)
    || types.includes(doc.system.type?.baseItem)));
}

function alternatives(spec, documents, awarded) {
  if (!spec.tool) return spec.options.map(option => ({ item: documents.find(doc => doc.id === option.id),
    quantity: option.quantity })).filter(option => option.item);
  let rows = toolsFor(documents, spec.tool);
  const match = rows.filter(doc => awarded.has(doc.system.type?.baseItem));
  if (match.length) rows = match;
  if (spec.tool === "music-or-arena") {
    rows = [...rows, ...documents.filter(doc => doc.type === "weapon" && doc.system.price.value <= 10
      && doc.system.price.denomination === "gp")];
  }
  const choices = rows.map(item => ({ item, quantity: 1 }));
  if (spec.tool === "art-or-cart") {
    const cart = documents.find(doc => doc.system.identifier === "cart");
    const mule = documents.find(doc => doc.system.identifier === "mule");
    if (cart && mule) choices.push({ item: cart, quantity: 1, bonus: [{ item: mule, quantity: 1 }] });
  }
  return choices;
}

async function secondaryGuild(background, origins) {
  const all = origins.filter(entry => entry.type === "background" && entry.system.source.book === "GGR"
    && entry.system.identifier !== background.system.identifier);
  const response = await form(background.name, select("cover", local("BackgroundCoverGuild"),
    all.map(doc => [doc.id, doc.name])), { modal: true });
  return all.find(doc => doc.id === response?.get("cover"));
}

async function loadout(background, recipe, documents, origins) {
  const awarded = chosenTools(background);
  const useCover = recipe.entries.some(entry => entry.tool === "cover-guild");
  const cover = useCover ? await secondaryGuild(background, origins) : null;
  if (useCover && !cover) return;
  const bonus = cover?.getFlag(MODULE, "backgroundGear");
  const entries = [...recipe.entries.filter(entry => entry.tool !== "cover-guild"), ...(bonus?.entries ?? [])];
  const options = entries.map(spec => alternatives(spec, documents, awarded));
  if (options.some(group => !group.length)) return warn("GearUnavailable");
  const needsChoice = options.some(group => group.length > 1);
  let formData;
  if (needsChoice) {
    const groups = options.flatMap((group, i) => {
      if (group.length < 2) return [];
      const extras = group.filter(row => row.quantity > 1 || row.bonus).map(({ item, quantity, bonus }) =>
        item.name + (quantity > 1 ? " × " + quantity : "") + (bonus ? " + " + bonus.map(row => row.item.name).join(" + ") : ""));
      return [["gear-" + i, [local("BackgroundEquipment"), ...extras].join(" · "), group.map(({ item }) => [item.id, item])]];
    });
    formData = await pickEquipment(background.actor, groups, background.name);
    if (!formData) return;
  }
  const picked = options.map((group, i) => group.length === 1 ? group[0]
    : group.find(({ item }) => item.id === formData.get(`gear-${i}`)));
  if (picked.some(item => !item)) return;
  const currency = { ...recipe.currency };
  const gold = ruleValue("background", "gold", background);
  if (gold != null) currency.gp = Math.trunc(gold);
  for (const [denomination, amount] of Object.entries(bonus?.currency ?? {})) {
    currency[denomination] = (currency[denomination] ?? 0) + amount;
  }
  const coverFeature = cover?.system.advancement.find(entry => entry.type === "ItemGrant")?.configuration.items[0]?.uuid;
  return { picked: picked.flatMap(spec => [spec, ...(spec.bonus ?? [])]), currency, coverFeature };
}

export async function grantBackgroundEquipment(actor) {
  if (!actor?.isOwner || actor.type !== "character") return;
  const background = sourceBackground(actor);
  if (!background || actor.getFlag(MODULE, `backgroundEquipment.${background.id}`)
    || background.getFlag(MODULE, "rewarded") && actor.getFlag(MODULE, "rewardedEquipment")) return;
  const result = await catalog();
  if (!result) return;
  const [documents, origins] = result.map(items => items.filter(item => sourceAllowed(item)));
  const template = origins.find(item => item.system.identifier === background.system.identifier);
  const recipe = background.getFlag(MODULE, "backgroundGear") ?? template?.getFlag(MODULE, "backgroundGear");
  if (!recipe) return;
  // A prior interrupted grant can resume using the persisted selection and existing item receipts.
  const key = `backgroundSelection.${background.id}`;
  let selection = actor.getFlag(MODULE, key);
  if (!selection) {
    const load = await loadout(background, recipe, documents, origins);
    if (!load || !actor.items.has(background.id)) return;
    selection = {
      picked: load.picked.map(({ item, quantity }) => ({ id: item.id, quantity })),
      currency: load.currency,
      coverFeature: load.coverFeature
    };
    await actor.setFlag(MODULE, key, selection);
  }
  const picked = selection.picked.map(spec => ({ item: documents.find(doc => doc.id === spec.id), quantity: spec.quantity }));
  if (picked.some(({ item }) => !item)) return warn("GearUnavailable");
  const minted = new Map([...actor.items].flatMap(item => {
    const mark = item.getFlag(MODULE, "backgroundGift");
    return mark?.owner === background.id ? [[mark.receipt, item.id]] : [];
  }));
  const items = [];
  let purse = false;
  for (const [i, spec] of picked.entries()) {
    const individual = spec.item.type === "container";
    const count = individual ? spec.quantity : 1;
    for (let copy=0; copy<count; copy++) {
      const receipt = copy ? `${i}.copy-${copy}` : String(i);
      const data = equipmentData({ ...spec, quantity: individual ? 1 : spec.quantity }, background.id, receipt);
      if (!purse && spec.item.system.identifier === "pouch") {
        data.system.currency = { ...data.system.currency, ...selection.currency };
        purse = true;
      }
      const container = minted.get(receipt) ?? data._id;
      if (!minted.has(receipt)) items.push(data);
      for (const [j, content] of (spec.item.getFlag(MODULE, "backgroundContents") ?? []).entries()) {
        if (minted.has(`${receipt}.${j}`)) continue;
        const item = documents.find(doc => doc.id === content.id);
        if (!item) return warn("GearUnavailable");
        items.push(equipmentData({ item, quantity: content.quantity }, background.id, `${receipt}.${j}`, container));
      }
    }
  }
  if (selection.coverFeature && !minted.has("cover")) {
    const feature = origins.find(item => item.uuid === selection.coverFeature);
    if (!feature) return warn("GearUnavailable");
    const data = equipmentData({ item: feature, quantity: 1 }, background.id, "cover");
    delete data.system.quantity;
    delete data.system.container;
    items.push(data);
  }
  if (items.length) await actor.createEmbeddedDocuments("Item", items, { keepId: true });
  const updates = { [`flags.${MODULE}.backgroundEquipment.${background.id}`]: true };
  if (!purse) for (const [denomination, amount] of Object.entries(selection.currency)) {
    updates[`system.currency.${denomination}`] = (actor.system.currency[denomination] ?? 0) + amount;
  }
  await actor.update(updates);
}

async function selectHouse(sheet, document, items, options) {
  const groups = document.getFlag(MODULE, "backgroundHouse");
  const answer = await form(document.name, select("house", local("BackgroundHouse"),
    Object.keys(groups).map(key => [key, key[0].toUpperCase() + key.slice(1)])), { modal: true });
  const key = answer?.get("house");
  if (!Object.hasOwn(groups, key)) return;
  const data = document.toObject();
  const choice = groups[key];
  data.system.advancement[choice._id] = choice;
  data.flags[MODULE].selectedHouse = key;
  delete data.flags[MODULE].backgroundHouse;
  const chosen = new CONFIG.Item.documentClass(data, { pack: document.pack });
  await sheet._onDropCreateItems(options.event, items.map(item => item === document ? chosen : item), options);
}

export function registerBackgrounds(supported) {
  const grant = actor => {
    if (actor?.isOwner && sourceBackground(actor)) {
      void runOnce(`${actor.uuid}.background-equipment`, () => grantBackgroundEquipment(actor));
    }
  };
  Hooks.on("dnd5e.dropCreateItems", (sheet, items, options) => {
    if (!supported() || !sheet.actor?.isOwner || sheet.actor.itemTypes.background?.length) return;
    const background = items.find(item => item.type === "background"
      && automationEnabled("origins", item) && item.getFlag(MODULE, "backgroundHouse"));
    if (!background) return;
    void runOnce(`${sheet.actor.uuid}.background-house`, () => selectHouse(sheet, background, items, options));
    return false;
  });
  Hooks.on("dnd5e.advancementManagerComplete", manager => { if (supported()) grant(manager.actor); });
  Hooks.on("createItem", (item, _options, userId) => {
    if (!supported() || userId !== game.user.id || item.type !== "background") return;
    const advancing = [...(foundry.applications.instances?.values() ?? [])].some(app =>
      app.constructor.name === "AdvancementManager" && app.actor === item.actor);
    if (!advancing) grant(item.actor);
  });
  Hooks.on("renderCharacterActorSheet", sheet => {
    if (supported() && ![...(foundry.applications.instances?.values() ?? [])].some(app =>
      app.constructor.name === "AdvancementManager" && app.actor === sheet.actor)) grant(sheet.actor);
  });
}
