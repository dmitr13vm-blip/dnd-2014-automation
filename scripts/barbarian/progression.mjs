import { pickEquipment } from "../native-equipment.mjs";
import { optionAllowed, sourceAllowed } from "../sources.mjs";
import { contentLanguage } from "../content-language.mjs";
import { form, runOnce } from "../paladin/foundry.mjs";
import { MODULE } from "../paladin/rules.mjs";
import { openNativeSubclass } from "../paladin/starting-options.mjs";
import { chooseValue } from "./effects.mjs";
import { BARBARIAN_PACK, barbarianClass, barbarianLevel, feature, setting } from "./rules.mjs";
import { requirementMode } from "../rule-config.mjs";

const PATH_ADVANCEMENT = "DlaBarbarianPath";
const AC = "system.attributes.ac";
const ARMOR = "unarmoredBarb";
const PRIMAL = ["ani", "ath", "itm", "nat", "per", "sur"];
const EQUIPMENT = `${MODULE}.equipment-2014`;
const offeredGear = new Set();

export function barbarianDocuments() {
  return game.packs.get(BARBARIAN_PACK)?.getDocuments() ?? [];
}

export async function classDocument(key) {
  return (await barbarianDocuments()).find(item => item.system.identifier === key);
}

export async function addFeature(actor, key, flags={}) {
  const item = await classDocument(key);
  if (!item) return;
  const data = item.toObject();
  delete data._id;
  data._stats = { compendiumSource: item.uuid };
  Object.assign(data.flags[MODULE], flags);
  return (await actor.createEmbeddedDocuments("Item", [data]))[0];
}

async function nativeUnarmoredDefense(actor) {
  const owned = actor.getFlag(MODULE, "barbarianAC");
  const source = actor.system._source.attributes?.ac?.calcs;
  if (!Array.isArray(source)) return;
  if (feature(actor, "barbarian-unarmored-defense") && !owned && !source.includes(ARMOR)) {
    await actor.update({ [`${AC}.calcs`]: [...source, ARMOR], [`flags.${MODULE}.barbarianAC`]: true });
  }
  if (owned && !feature(actor, "barbarian-unarmored-defense")) {
    await actor.update({ [`${AC}.calcs`]: source.filter(key => key !== ARMOR), [`flags.${MODULE}.-=barbarianAC`]: null });
  }
}

function optionsAllowed() {
  return optionAllowed("barbarian");
}

async function optionalSkills(actor, level) {
  const record = { ...actor.getFlag(MODULE, "barbarianSkills") };
  for (const tier of [3, 10].filter(tier => level >= tier && !Object.hasOwn(record, tier))) {
    const choices = PRIMAL.filter(skill => (actor.system.skills[skill]?.value ?? 0) < 1 && !Object.values(record).includes(skill)).map(skill =>
      [skill, CONFIG.DND5E.skills[skill].label]);
    const selected = await chooseValue(setting("PrimalKnowledge"), choices);
    record[tier] = selected ?? null;
    if (selected) {
      if (!feature(actor, "primal-knowledge")) await addFeature(actor, "primal-knowledge");
    }
  }
  await actor.setFlag(MODULE, "barbarianSkills", record);
}

async function optionalFeatures(actor) {
  if (!actor.isOwner || !optionsAllowed() || !barbarianClass(actor)) return;
  const level = barbarianLevel(actor);
  if (optionAllowed("barbarian", "primal-knowledge") && [3, 10].some(tier => level >= tier && !Object.hasOwn(actor.getFlag(MODULE, "barbarianSkills") ?? {}, tier))) {
    await optionalSkills(actor, level);
  }
  if (optionAllowed("barbarian", "instinctive-pounce") && level >= 7 && actor.getFlag(MODULE, "instinctivePounce") === undefined && !feature(actor, "instinctive-pounce")) {
    const source = await classDocument("instinctive-pounce");
    const result = await form(source.name, source.system.description.value, { modal: true });
    if (result) await addFeature(actor, "instinctive-pounce");
    await actor.setFlag(MODULE, "instinctivePounce", !!result);
  }
}

function isPrimary(actor) {
  const cls = barbarianClass(actor);
  const primary = actor?.system.details?.originalClass;
  return cls && (primary ? primary === cls.id : actor.itemTypes.class?.length === 1);
}

function moduleGear(items, key) {
  return items.find(item => (item.getFlag(MODULE, "gearKey") ?? item.system.identifier) === key);
}

async function equipment(actor) {
  if (!isPrimary(actor) || actor.getFlag(MODULE, "barbarianGear")) return;
  const items = (await game.packs.get(EQUIPMENT)?.getDocuments() ?? []).filter(item => sourceAllowed(item));
  const weapon = (type, excluded) => items.filter(item => item.type === "weapon" && item.system.type.value === type && item.system.identifier !== excluded)
    .map(item => [item.id, item.name]).sort((a, b) => a[1].localeCompare(b[1], contentLanguage()));
  const axe = moduleGear(items, "greataxe");
  const handaxe = moduleGear(items, "handaxe");
  const backpack = moduleGear(items, "explorers-pack");
  const javelin = moduleGear(items, "javelin");
  if (![axe, handaxe, backpack, javelin].every(Boolean)) return;
  const rows = weapons => weapons.map(([id]) => [id, items.find(item => item.id === id)]);
  const choice = await pickEquipment(actor, [
    ["first", setting("StartingWeapons"), [[axe.id, axe], ...rows(weapon("martialM", "greataxe"))]],
    ["second", setting("StartingBackup") + " · " + setting("Handaxes"),
      [["two-handaxes", handaxe], ...rows(weapon("simpleM", "unarmed-strike")), ...rows(weapon("simpleR"))]]
  ]);
  if (!choice) return;
  const first = choice.get("first");
  const second = choice.get("second");
  if (!second || actor.getFlag(MODULE, "barbarianGear")) return;
  const build = (item, quantity, container=null, equipped=false) => {
    const data = item.toObject();
    data._id = foundry.utils.randomID();
    data._stats = { compendiumSource: item.uuid };
    Object.assign(data.system, { quantity, container });
    if ("equipped" in data.system) data.system.equipped = equipped;
    return data;
  };
  const bag = build(backpack, 1);
  const backup = second === "two-handaxes" ? handaxe : items.find(item => item.id === second);
  const records = [build(items.find(item => item.id === first), 1, null, true),
    build(backup, second === "two-handaxes" ? 2 : 1), build(javelin, 4), bag];
  for (const id of backpack.getFlag(MODULE, "gearChildren") ?? []) {
    const child = items.find(item => item.id === id);
    if (child) records.push(build(child, child.system.quantity, bag._id));
  }
  await actor.createEmbeddedDocuments("Item", records, { keepId: true });
  await actor.setFlag(MODULE, "barbarianGear", true);
}

function button(root, key, action) {
  const attribute = `[data-dla-barbarian="${key}"]`;
  if (!root?.append || root.querySelector(attribute)) return;
  const control = document.createElement("button");
  control.type = "button";
  control.dataset.dlaBarbarian = key;
  control.textContent = setting(key);
  control.addEventListener("click", event => {
    event.preventDefault();
    void action();
  });
  root.append(control);
}

export async function grantRitual(actor, key, resource) {
  const sourceId = resource?.id ?? key;
  const has = actor.itemTypes.spell.some(item => item.getFlag(MODULE, "barbarianRitual")?.sourceId === sourceId
    && item.system.identifier === key);
  if (has) return;
  const pack = game.packs.get(`${MODULE}.paladin-spells-2014`);
  const native = await classDocument(key) ?? (await pack?.getDocuments() ?? []).find(item => item.system.identifier === key);
  if (!native) return;
  const data = native.toObject();
  delete data._id;
  data._stats = { compendiumSource: native.uuid };
  Object.assign(data.system, { ability: "wis", method: "innate", sourceItem: "class:barbarian", prepared: 2 });
  data.flags[MODULE].barbarianRitual = { sourceId, resource: resource?.id };
  const ritual = !resource && data.system.level > 0;
  if (ritual) data.system.activation = { type: "minute", value: Number(data.system.activation.value ?? 1) + 10 };
  for (const activity of Object.values(data.system.activities)) {
    (activity.consumption ??= {}).spellSlot = false;
    if (resource) activity.consumption.targets = [{ type: "itemUses", target: resource.id, value: "1" }];
  }
  data.flags[MODULE].ignoreCastingComponents = !!resource;
  await actor.createEmbeddedDocuments("Item", [data]);
}

async function updatePathSpells(actor) {
  if (feature(actor, "spirit-seeker")) {
    await grantRitual(actor, "beast-sense");
    await grantRitual(actor, "speak-with-animals");
  }
  if (feature(actor, "spirit-walker")) await grantRitual(actor, "commune-with-nature");
  const spirits = feature(actor, "consult-the-spirits");
  if (spirits) {
    await grantRitual(actor, "augury", spirits);
    await grantRitual(actor, "clairvoyance", spirits);
  }
}

export function registerProgression(supported, { chooseDevelopment, chooseRest }) {
  game.settings.register(MODULE, "barbarianOptions", {
    name: "DLA.Barbarian.Options", hint: "DLA.Barbarian.OptionsHint", scope: "world", config: false, type: Boolean, default: true
  });
  game.settings.register(MODULE, "battleragerAncestry", {
    name: "DLA.Barbarian.BattleragerAncestry", hint: "DLA.Barbarian.BattleragerAncestryHint",
    scope: "world", config: true, type: Boolean, default: true
  });
  Hooks.on("renderSubclassFlow", (flow, html) => {
    if (!supported()) return;
    void openNativeSubclass(flow, html, PATH_ADVANCEMENT, setting("PrimalPath"),
      async () => (await barbarianDocuments()).filter(item => item.type === "subclass"),
      async (item, actor) => {
        if (item.system.identifier !== "battlerager" || !game.settings.get(MODULE, "battleragerAncestry")) return true;
        const dwarf = actor.itemTypes.race?.some(item => /dwarf|duergar/i.test(item.system.identifier ?? ""));
        const mode = requirementMode(item);
        if (dwarf || mode === "effects") return true;
        if (mode === "strict") {
          ui.notifications.warn(setting("BattleragerDwarf"));
          return false;
        }
        return foundry.applications.api.DialogV2.confirm({ window: { title: item.name },
          modal: true, rejectClose: false, content: `<p>${setting("BattleragerDwarf")}</p>` });
      });
  });
  Hooks.on("dnd5e.advancementManagerComplete", ({ actor }) => {
    if (!supported() || !actor.isOwner || !barbarianClass(actor)) return;
    void runOnce(`${actor.uuid}.barbarian-class`, async () => {
      await nativeUnarmoredDefense(actor);
      if (isPrimary(actor) && !actor.itemTypes.weapon.length && !offeredGear.has(actor.uuid)) {
        offeredGear.add(actor.uuid);
        await equipment(actor);
      }
      await optionalFeatures(actor);
      await updatePathSpells(actor);
      await chooseDevelopment(actor);
    });
  });
  Hooks.on("renderCharacterActorSheet", (sheet, html) => {
    const actor = sheet.actor;
    if (!supported() || !actor?.isOwner || !barbarianClass(actor)) return;
    const root = html.querySelector(".sheet-header") ?? html;
    if (isPrimary(actor) && !actor.getFlag(MODULE, "barbarianGear")) {
      button(root, "StartingGear", () => runOnce(`${actor.uuid}.barbarian-class`, () => equipment(actor)));
    }
    void runOnce(`${actor.uuid}.barbarian-ac`, () => nativeUnarmoredDefense(actor));
  });
  for (const hook of ["createItem", "deleteItem"]) Hooks.on(hook, (item, _options, userId) => {
    if (supported() && userId === game.user.id && item.actor?.isOwner
      && item.getFlag(MODULE, "barbarianFeature") === "barbarian-unarmored-defense") {
      void runOnce(`${item.actor.uuid}.barbarian-ac`, () => nativeUnarmoredDefense(item.actor));
    }
  });
  Hooks.on("dnd5e.restCompleted", (actor, result) => {
    if (supported() && actor?.isOwner && barbarianLevel(actor)) void chooseRest(actor, result);
  });
}
