import { pickEquipment } from "../native-equipment.mjs";
import { sourceAllowed } from "../sources.mjs";
import { contentLanguage } from "../content-language.mjs";
import { OATH_ADVANCEMENT, oathDocuments } from "./actions.mjs";
import { local, runOnce, warn } from "./foundry.mjs";
import { MODULE, paladinLevel } from "./rules.mjs";

const EQUIPMENT_PACK = `${MODULE}.equipment-2014`;
const offeredEquipment = new Set();

function startingPaladin(actor) {
  const item = actor.classes?.paladin;
  const originalClass = actor.system.details?.originalClass;
  return item && paladinLevel(actor) > 0 && (originalClass
    ? originalClass === item.id : actor.itemTypes.class?.length === 1);
}

function hasWeapons(actor) {
  return actor.itemTypes.weapon?.some(item => item.system.identifier !== "unarmed-strike"
    && item.system.quantity > 0);
}

function copyGear(source, quantity, equipped, container=null) {
  const data = source.toObject();
  data._id = foundry.utils.randomID();
  data._stats = { compendiumSource: source.uuid };
  data.system.container = container;
  data.system.quantity = quantity;
  if ("equipped" in data.system) data.system.equipped = equipped;
  return data;
}

export async function startingEquipment(actor) {
  if (!startingPaladin(actor) || actor.getFlag(MODULE, "startingGear")) return;
  const pack = game.packs.get(EQUIPMENT_PACK);
  if (!pack) return warn("GearUnavailable");
  if (!sourceAllowed(actor.classes.paladin)) return;
  const items = (await pack.getDocuments()).filter(item => sourceAllowed(item));
  const byKey = new Map(items.flatMap(item => {
    const key = item.getFlag(MODULE, "gearKey") ?? item.getFlag(MODULE, "legacyWeapon");
    return key ? [[key, item]] : [];
  }));
  if (!["priests-pack", "explorers-pack", "chain-mail", "emblem", "unarmed-strike", "shield", "javelin"].every(key => byKey.has(key))) return warn("GearUnavailable");
  function choices(types) {
    return [...byKey].filter(([, item]) => types.includes(item.system.type?.value))
      .map(([key, item]) => [key, item.name])
      .sort((a, b) => a[1].localeCompare(b[1], contentLanguage()));
  }
  const martial = choices(["martialM", "martialR"]);
  const longsword = martial.findIndex(([key]) => key === "longsword");
  if (longsword > 0) martial.unshift(...martial.splice(longsword, 1));
  const simple = choices(["simpleM"]).filter(([key]) => key !== "unarmed-strike");
  const bundle = ["priests-pack", "explorers-pack"].map(key => [key, byKey.get(key).name]);
  const gearRows = rows => rows.map(([key]) => [key, byKey.get(key)]);
  const choice = await pickEquipment(actor, [
    ["first", local("FirstWeapon"), gearRows(martial)],
    ["second", local("SecondWeapon"), [["shield", byKey.get("shield")], ...gearRows(martial)]],
    ["simple", local("SimpleWeapon") + " · " + local("FiveJavelins"), [["javelins", byKey.get("javelin")], ...gearRows(simple)]],
    ["pack", local("EquipmentPack"), gearRows(bundle)]
  ]);
  if (!choice || actor.getFlag(MODULE, "startingGear")) return;

  const first = byKey.get(choice.get("first"));
  const second = byKey.get(choice.get("second"));
  const fiveJavelins = choice.get("simple") === "javelins";
  const backup = byKey.get(fiveJavelins ? "javelin" : choice.get("simple"));
  const supplies = byKey.get(choice.get("pack"));
  if (![first, second, backup, supplies].every(Boolean)) return warn("GearUnavailable");

  const bag = copyGear(supplies, 1, false);
  const entries = [
    copyGear(first, 1, true), copyGear(second, 1, second.system.type.value === "shield"),
    copyGear(backup, fiveJavelins ? 5 : 1, false), copyGear(byKey.get("chain-mail"), 1, true),
    copyGear(byKey.get("emblem"), 1, true), bag
  ];
  for (const id of supplies.getFlag(MODULE, "gearChildren") ?? []) {
    const child = items.find(item => item.id === id);
    if (!child) return warn("GearUnavailable");
    entries.push(copyGear(child, child.system.quantity, false, bag._id));
  }
  if (!actor.itemTypes.weapon?.some(item => item.system.identifier === "unarmed-strike")) {
    entries.push(copyGear(byKey.get("unarmed-strike"), 1, true));
  }
  const ammunition = new Set([first, second, backup].map(item => item.system.ammunition?.type).filter(Boolean));
  for (const type of ammunition) {
    const ammo = [...byKey.values()].find(item => item.type === "consumable" && item.system.type?.subtype === type);
    if (ammo) entries.push(copyGear(ammo, ammo.system.quantity, false));
  }
  await actor.createEmbeddedDocuments("Item", entries, { keepId: true });
  await actor.setFlag(MODULE, "startingGear", true);
}

function hasActiveAdvancement(actor, closing) {
  return [...(foundry.applications.instances?.values() ?? [])].some(app =>
    app !== closing && app.constructor.name === "AdvancementManager" && app.actor === actor && app.rendered);
}

export async function offerStartingOptions(actor, closing) {
  if (!actor?.isOwner || !actor.getFlag || hasActiveAdvancement(actor, closing)) return;
  if (startingPaladin(actor) && !hasWeapons(actor) && !actor.getFlag(MODULE, "startingGear")
    && !offeredEquipment.has(actor.uuid)) {
    offeredEquipment.add(actor.uuid);
    await startingEquipment(actor);
  }
}

export async function openNativeOath(flow, html) {
  return openNativeSubclass(flow, html, OATH_ADVANCEMENT, local("SacredOath"), oathDocuments);
}

export async function openNativeSubclass(flow, html, advancementId, label, loadChoices, canChoose=()=>true) {
  const actor = flow.manager?.actor;
  const advancement = flow.advancement;
  const placeholder = html?.querySelector('[data-action="browse"]');
  if (!actor?.isOwner || advancement?.id !== advancementId || advancement.value?.uuid || !placeholder) return;
  const choices = (await loadChoices()).filter(item => sourceAllowed(item));
  if (!choices.length || advancement.value?.uuid || !placeholder.isConnected) return;

  const field = placeholder.ownerDocument.createElement("select");
  field.className = "full-width";
  field.setAttribute("aria-label", label);
  field.add(new Option(placeholder.textContent.trim(), "", true, true));
  field.options[0].disabled = true;
  for (const item of choices) field.add(new Option(item.name, item.uuid));
  placeholder.replaceWith(field);
  field.addEventListener("change", async () => {
    const item = choices.find(item => item.uuid === field.value);
    if (!item || !flow.rendered) return;
    field.disabled = true;
    try {
      if (!await canChoose(item, flow.manager.clone ?? actor)) {
        field.value = "";
        return;
      }
      await advancement.apply(flow.level, { uuid: field.value });
      if (flow.rendered) await flow.render();
    } finally {
      field.disabled = false;
    }
  });
}

export function addEquipmentButton(app, html) {
  const actor = app.actor;
  if (!actor?.isOwner || !startingPaladin(actor) || actor.getFlag(MODULE, "startingGear")
    || html.querySelector("[data-dla-starting-gear]")) return;
  const root = html.querySelector(".sheet-header") ?? html;
  const button = document.createElement("button");
  button.type = "button";
  button.dataset.dlaStartingGear = "true";
  button.textContent = local("StartingEquipment");
  button.addEventListener("click", () => void runOnce(`${actor.uuid}.paladin-options`, () => startingEquipment(actor)));
  root.append(button);
}
