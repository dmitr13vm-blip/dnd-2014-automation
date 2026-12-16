import { has } from "../classes/shared.mjs";
import { revisedDocument } from "../sources.mjs";
import { materials, meleeComponent } from "../classes/materials.mjs";
import { MODULE } from "./rules.mjs";
import { activeToken, confirmRule, local, readDocument, runOnce, warn } from "./foundry.mjs";
import { automationEnabled } from "../rule-config.mjs";
import { isSubtle } from "../feats/metamagic.mjs";
import { feature } from "../barbarian/rules.mjs";

const RESURRECTION = new Set(["revivify", "raise-dead", "reincarnate", "resurrection", "true-resurrection"]);

const NORMALIZATIONS = {
  "ceremony": /powdered.silver|silver.dust|толч[её]н.*серебр|серебр.*порош/i,
  "find-familiar": /charcoal.*incense|уголь.*благовони/i,
  "revivify": /diamond|алмаз/i,
  "raise-dead": /diamond|алмаз/i,
  "chromatic-orb": /diamond|алмаз/i,
  "stoneskin": /diamond.dust|алмазн.*пыл/i,
  "nondetection": /diamond.dust|алмазн.*пыл/i,
  "identify": /pearl|жемчуж/i,
  "magic-circle": /holy.water.*silver|свят.*вод.*серебр/i
};

const hasStatus = (actor, id) => actor.statuses?.has(id);
const inventory = actor => [...(actor.items ?? [])].filter(item => item.system.quantity > 0 && !revisedDocument(item));
const identifier = item => item.system.identifier;
const held = item => item.system.equipped && (item.type === "weapon"
  && !["natural", "unarmed"].includes(item.system.type?.value) && identifier(item) !== "unarmed-strike"
  || item.system.type?.value === "shield" || item.system.properties?.has("foc") && identifier(item) !== "emblem");

function materialCost(item) {
  const price = item.system.price;
  const scale = { cp: 0.01, sp: 0.1, ep: 0.5, gp: 1, pp: 10 };
  return Number(price?.value) * (scale[price?.denomination] ?? 0);
}

function specificMaterials(actor, spell) {
  const { cost=0, value="" } = spell.system.materials ?? {};
  const name = identifier(spell);
  return inventory(actor).filter(item => {
    if (meleeComponent.has(name) && item.type==="weapon" && item.system.equipped
      && ["simpleM","martialM"].includes(item.system.type?.value) && materialCost(item)>=cost) return true;
    if (spell.flags?.[MODULE]?.supplement && materials[name]?.some(label=>label.toLowerCase()===item.name?.toLowerCase())
      && (!cost || materialCost(item)>=cost)) return true;
    const component = item.getFlag?.(MODULE, "spellComponent");
    if (component?.spells?.includes(name)) return !cost || materialCost(item) >= cost || Number(component.value) >= cost;
    const matcher = NORMALIZATIONS[name];
    const longName = value.toLowerCase().trim();
    return (!cost || materialCost(item) >= cost) && (matcher?.test(`${identifier(item)} ${item.name}`)
      || (longName.length > 3 && [identifier(item)?.replaceAll("-", " "), item.name.toLowerCase()].includes(longName)));
  });
}

function verbalBlocked(actor) {
  const token = activeToken(actor);
  if (hasStatus(actor, "silenced") || hasStatus(actor, "mute")) return true;
  return token && [...(token.parent.regions ?? [])].some(region => /\[silence\]/i.test(region.name)
    && (region.includedInLevel?.(token.level) ?? true) && region.testPoint(token.getCenterPoint()));
}

function freeResurrection(activity, message) {
  if (!RESURRECTION.has(identifier(activity.item))) return false;
  const targets = message?.data?.system?.targets ?? [];
  return targets.length === 1 && !!feature(readDocument(targets[0].token)?.actor, "warrior-of-the-gods");
}

export function castingRequirements(activity, message) {
  const { actor, item } = activity;
  const properties = item.system.properties;
  const materials = item.system.materials;
  const errors = [];
  const archdruid = item.system.sourceItem==="class:druid" && has(actor,"druid","archdruid");
  const subtle = archdruid || isSubtle(activity, message);
  if (!subtle && properties?.has("vocal") && verbalBlocked(actor)) errors.push({ key: "CastSilenced" });
  if (hasStatus(actor, "incapacitated") || hasStatus(actor, "unconscious")) errors.push({ key: "CastIncapacitated" });

  const equipment = inventory(actor);
  const hands = equipment.filter(held).reduce((count, item) => count + (item.getFlag?.(MODULE, "heldHands") === 2 ? 2 : 1), 0);
  const hasFreeHand = hands < 2;
  const somatic = !subtle && properties?.has("somatic");
  const material = properties?.has("material") && !freeResurrection(activity, message)
    && (!archdruid || materials?.cost > 0 || materials?.consumed);
  const specific = material && (materials?.cost > 0 || materials?.consumed);
  const candidates = material ? specificMaterials(actor, item) : [];
  const component = candidates[0];
  const usesSupply = specific && !component && materials?.supply > 0;
  const emblem = equipment.some(item => identifier(item) === "emblem" && item.system.equipped);
  const focusInHand = emblem || equipment.some(item => item.system.equipped && item.system.properties?.has("foc"));
  const pouch = equipment.some(item => identifier(item) === "component-pouch");
  const named = identifier(item) === "ceremony" ? local("CeremonySilver") : materials?.value;
  const warCaster = actor.itemTypes?.feat?.some(feat => feat.system.identifier === "war-caster" && automationEnabled("feats",feat));
  if (material && (specific ? !component && !usesSupply : !component && !focusInHand && !pouch)) {
    errors.push({ key: "CastMissingMaterial", data: { component: named || local("CastFocus") } });
  }
  if (!hasFreeHand && (somatic && !warCaster || material) && !(material && ((!specific && focusInHand) || (meleeComponent.has(identifier(item)) && component?.system.equipped)))) {
    errors.push({ key: "CastHands" });
  }
  return { errors, component: materials?.consumed ? component : null, usesSupply: materials?.consumed && usesSupply };
}

function enabled(activity) {
  return !activity.flags?.[MODULE]?.continuation && activity.item?.type === "spell" && activity.actor?.isOwner && automationEnabled("spells", activity.item)
    && game.settings.get(MODULE, "checkCastingComponents")
    && !activity.item.getFlag(MODULE, "ignoreCastingComponents");
}

export function registerCastingRequirements(supported=()=>true) {
  game.settings.register(MODULE, "checkCastingComponents", {
    name: "DLA.Settings.CastingRequirements.Name", hint: "DLA.Settings.CastingRequirements.Hint",
    config: true, scope: "world", type: Boolean, default: true
  });

  Hooks.on("dnd5e.preUseActivity", (activity, usage, dialog, message) => {
    if (!supported() || !enabled(activity) || usage.dlaCastingConfirmed) return;
    const { errors } = castingRequirements(activity, message);
    if (!errors.length) return;
    const proceed = async () => {
      for (const { key, data } of errors) if (!await confirmRule(false, key, data, activity.item)) return;
      await activity.use({ ...usage, dlaCastingConfirmed: true }, dialog, message);
    };
    void runOnce(`${activity.uuid}.casting-components`, proceed);
    return false;
  });

  Hooks.on("dnd5e.activityConsumption", (activity, usage, message, updates) => {
    if (!supported() || !enabled(activity) || usage.consume === false) return;
    const { errors, component, usesSupply } = castingRequirements(activity, message);
    if (errors.length && !usage.dlaCastingConfirmed) return warn(errors[0].key, errors[0].data);
    if (!component && !usesSupply) return;
    const owner = activity.actor;
    const id = (component ?? activity.item).id;
    const inventoryItem = owner.items.get(id);
    const path = component ? "system.quantity" : "system.materials.supply";
    const current = component ? inventoryItem?.system.quantity : inventoryItem?.system.materials.supply;
    if (!(current > 0)) return warn("CastMissingMaterial", { component: activity.item.system.materials.value });
    const entry = updates.item.find(update => update._id === id);
    if (entry?.[path] !== undefined || updates.delete.includes(id)) return;
    if (entry) entry[path] = current - 1;
    else updates.item.push({ _id: id, [path]: current - 1 });
  });
}
