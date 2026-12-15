import { pickEquipment } from "../native-equipment.mjs";
import { optionAllowed, sourceAllowed } from "../sources.mjs";
import { contentLanguage } from "../content-language.mjs";
import { openNativeSubclass } from "../paladin/starting-options.mjs";
import { form, runOnce } from "../paladin/foundry.mjs";
import { chooseValue } from "../barbarian/effects.mjs";
import { blockingWeapon, classItem, dedicatedWeapons, feature, hasArmor, MODULE, monkLevel, monkText, PACK,
  standardWeapon, weaponKey } from "./rules.mjs";

const ARMOR = "unarmoredMonk";
const GEAR = `${MODULE}.equipment-2014`;
const OPTIONAL = new Map([["dedicated-weapon",2],["ki-fueled-attack",3],["quickened-healing",4],["focused-aim",5]]);
const AUTO_GEAR = new Set();

export function monkDocuments() {
  return game.packs.get(PACK)?.getDocuments() ?? [];
}

export async function monkDocument(key) {
  return (await monkDocuments()).find(item => item.system.identifier === key);
}

export async function addItem(actor, key, extra={}) {
  const item = await monkDocument(key);
  if (!item) return;
  const data = item.toObject();
  delete data._id;
  data._stats = { compendiumSource: item.uuid };
  Object.assign(data.flags[MODULE], extra);
  return (await actor.createEmbeddedDocuments("Item", [data]))[0];
}

async function syncArmor(actor) {
  const marker = actor.getFlag(MODULE, "monkNativeAC");
  const calcs = actor.system._source.attributes?.ac?.calcs;
  if (!Array.isArray(calcs)) return;
  if (feature(actor, "monk-unarmored-defense") && !marker && !calcs.some(key => [ARMOR, "unarmoredBarb"].includes(key))) {
    await actor.update({ "system.attributes.ac.calcs": [...calcs, ARMOR], [`flags.${MODULE}.monkNativeAC`]: true });
  } else if (marker && !feature(actor, "monk-unarmored-defense")) {
    await actor.update({ "system.attributes.ac.calcs": calcs.filter(key => key !== ARMOR), [`flags.${MODULE}.-=monkNativeAC`]: null });
  }
}

function primary(actor) {
  const item = classItem(actor);
  const original = actor.system.details?.originalClass;
  return item && (original ? original === item.id : actor.itemTypes.class.length === 1);
}

async function grantGear(actor) {
  if (!primary(actor) || actor.getFlag(MODULE, "monkGear")) return;
  const documents = (await game.packs.get(GEAR)?.getDocuments() ?? []).filter(item => sourceAllowed(item));
  const withKey = key => documents.find(item => (item.getFlag(MODULE, "gearKey") ?? item.system.identifier) === key);
  const sword = withKey("shortsword");
  const dart = withKey("dart");
  const kits = ["dungeoneers-pack", "explorers-pack"].map(withKey).filter(Boolean);
  if (!sword || !dart || !kits.length) return;
  const weapons = documents.filter(item => standardWeapon(item) && ["simpleM", "simpleR"].includes(item.system.type.value))
    .sort((a, b) => a.name.localeCompare(b.name, contentLanguage()));
  const byId = item => [item.id, item];
  const choice = await pickEquipment(actor, [
    ["weapon", monkText("GearWeapon"), [sword, ...weapons].map(byId)],
    ["pack", monkText("GearPack"), kits.map(byId)]
  ]);
  if (!choice) return;
  const weaponId = choice.get("weapon");
  const packId = choice.get("pack");
  if (!packId || actor.getFlag(MODULE, "monkGear")) return;
  const kit = kits.find(item => item.id === packId);
  function copy(item, quantity=item.system.quantity, container=null) {
    const data = item.toObject();
    data._id = foundry.utils.randomID();
    data._stats = { compendiumSource: item.uuid };
    Object.assign(data.system, { quantity, container });
    return data;
  }
  const bag = copy(kit, 1);
  const children = (kit.getFlag(MODULE, "gearChildren") ?? []).map(id => documents.find(item => item.id === id)).filter(Boolean);
  const gear = [copy(documents.find(item => item.id === weaponId), 1), copy(dart, 10), bag,
    ...children.map(item => copy(item, item.system.quantity, bag._id))];
  await actor.createEmbeddedDocuments("Item", gear, { keepId: true });
  await actor.setFlag(MODULE, "monkGear", true);
}

async function offerOptions(actor) {
  if (!optionAllowed("monk")) return;
  const level = monkLevel(actor);
  const previous = actor.getFlag(MODULE, "monkOptionalChoices") ?? {};
  for (const [key, unlock] of OPTIONAL) {
    if (!optionAllowed("monk", key) || level < unlock || Object.hasOwn(previous, key) || feature(actor, key)) continue;
    const source = await monkDocument(key);
    if (!source || !sourceAllowed(source)) continue;
    const answer = await form(source.name, source.system.description.value, { modal: true });
    if (answer) await addItem(actor, key);
    previous[key] = !!answer;
    await actor.setFlag(MODULE, "monkOptionalChoices", { ...previous });
  }
}

export async function dedicateWeapon(actor, { notifyEmpty=true }={}) {
  const item = feature(actor, "dedicated-weapon");
  if (!item) return;
  const choices = dedicatedWeapons(actor);
  if (!choices.length) {
    if (notifyEmpty) ui.notifications.info(monkText("NoDedicatedWeapons"));
    return;
  }
  const selected = await chooseValue(item.name, choices.map(weapon => [weapon.id, weapon.name]));
  if (!selected) return;
  const weapon = dedicatedWeapons(actor).find(candidate => candidate.id === selected);
  if (!weapon) return ui.notifications.info(monkText("NoDedicatedWeapons"));
  await actor.setFlag(MODULE, "monkDedicatedWeapon", selected);
  const other = blockingWeapon(actor);
  const message = hasArmor(actor) ? "DedicatedArmor" : other ? "DedicatedOtherWeapon" : "DedicatedReady";
  ui.notifications.info(monkText(message, { weapon: weapon.name, other: other?.name }));
}

async function chooseKenseiWeapons(actor) {
  const item = feature(actor, "path-of-the-kensei");
  if (!item) return;
  const weapons = (await game.packs.get(GEAR)?.getDocuments() ?? []).filter(weapon => sourceAllowed(weapon) && standardWeapon(weapon)
    && !weapon.system.properties.has("spc") && (!weapon.system.properties.has("hvy") || weaponKey(weapon) === "longbow")
    && !["unarmed-strike", "net"].includes(weapon.system.identifier));
  const picks = [...(actor.getFlag(MODULE, "kenseiWeapons") ?? [])];
  const level = monkLevel(actor);
  const total = 2 + [6,11,17].filter(l => level >= l).length;
  while (picks.length < total) {
    const options = weapons.filter(weapon => !picks.includes(weaponKey(weapon)) && (picks.length > 1
      || (picks.length === 0 ? weapon.system.type.value.endsWith("M") : weapon.system.type.value.endsWith("R"))));
    const pick = await chooseValue(item.name, options.map(weapon => [weaponKey(weapon), weapon.name]));
    if (!pick) break;
    picks.push(pick);
    await actor.setFlag(MODULE, "kenseiWeapons", picks.slice());
  }
  if (picks.length) {
    const profs = [...actor.system.traits.weaponProf.value];
    const extra = picks.filter(key => weapons.some(weapon => weaponKey(weapon) === key));
    if (extra.some(key => !profs.includes(key))) await actor.update({ "system.traits.weaponProf.value": [...new Set([...profs, ...extra])] });
  }
}

async function dragonLanguage(actor) {
  const item = feature(actor, "draconic-disciple");
  if (!item || actor.getFlag(MODULE, "monkDragonLanguage")) return;
  const known = [...actor.system.traits.languages.value];
  const languages = Object.entries(CONFIG.DND5E.languages).flatMap(([key, data]) =>
    data.children ? Object.entries(data.children) : [[key, data]]);
  const choice = known.includes("draconic")
    ? await chooseValue(item.name, languages.filter(([key]) => !known.includes(key))
      .map(([key, data]) => [key, data.label ?? data])) : "draconic";
  if (choice) await actor.update({ "system.traits.languages.value": [...known, choice], [`flags.${MODULE}.monkDragonLanguage`]: choice });
}

async function syncTradition(actor) {
  if (feature(actor, "shadow-arts")) for (const key of ["minor-illusion", "darkness", "darkvision", "pass-without-trace", "silence"]) {
    if (!actor.itemTypes.spell.some(item => item.system.identifier === key && item.getFlag(MODULE, "monkSpell"))) await addItem(actor, key);
  }
  if (feature(actor, "radiant-sun-bolt") && !actor.itemTypes.weapon.some(weapon => weapon.system.identifier === "radiant-bolt")) await addItem(actor, "radiant-bolt");
  await chooseKenseiWeapons(actor);
  await dragonLanguage(actor);
}

export function registerProgression(supported) {
  game.settings.register(MODULE, "monkOptions", { name: "DLA.Monk.Options", hint: "DLA.Monk.OptionsHint", scope: "world", config: false, type: Boolean, default: true });
  Hooks.on("renderSubclassFlow", (flow, html) => {
    if (supported()) void openNativeSubclass(flow, html, "DlaMonasticPath1", monkText("Tradition"),
      async () => (await monkDocuments()).filter(item => item.type === "subclass"));
  });
  Hooks.on("dnd5e.advancementManagerComplete", ({ actor }) => {
    if (!supported() || !actor.isOwner || !classItem(actor)) return;
    void runOnce(`${actor.uuid}.monk-development`, async () => {
      await syncArmor(actor);
      if (primary(actor) && !actor.getFlag(MODULE, "monkGear") && !AUTO_GEAR.has(actor.uuid)
        && !actor.itemTypes.weapon.some(item => !item.getFlag(MODULE, "monkWeapon"))) {
        AUTO_GEAR.add(actor.uuid);
        await grantGear(actor);
      }
      await offerOptions(actor);
      await syncTradition(actor);
    });
  });
  Hooks.on("renderCharacterActorSheet", (sheet, html) => {
    const actor = sheet.actor;
    if (!supported() || !actor?.isOwner || !classItem(actor)) return;
    void runOnce(`${actor.uuid}.monk-ac`, () => syncArmor(actor));
    if (!primary(actor) || actor.getFlag(MODULE, "monkGear") || html.querySelector("[data-dla-monk-gear]")) return;
    const root = html.querySelector(".sheet-header") ?? html;
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.dlaMonkGear = "true";
    button.textContent = monkText("ChooseGear");
    button.addEventListener("click", () => void runOnce(`${actor.uuid}.monk-development`, () => grantGear(actor)));
    root.append(button);
  });
  Hooks.on("deleteItem", (item, _options, userId) => {
    if (supported() && userId === game.user.id && item.actor?.isOwner && item.getFlag(MODULE, "monkFeature") === "monk-unarmored-defense") {
      void runOnce(`${item.actor.uuid}.monk-ac`, () => syncArmor(item.actor));
    }
  });
}
