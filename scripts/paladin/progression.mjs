import { automationEnabled, ruleValue } from "../rule-config.mjs";
import { toSceneDistance } from "../geometry.mjs";
import { activeToken, availableUses, escape, form, local, noTotalCover, paladinDocuments,
  readDocument, select, spendUses, targetTokens, warn } from "./foundry.mjs";
import { MODULE, PALADIN_PACK, paladinLevel, spellSlots } from "./rules.mjs";

const PREFIX = `Compendium.${PALADIN_PACK}.Item.`;
const TRANSFORMS = new Set(["holy-nimbus", "elder-champion", "avenging-angel", "exalted-champion",
  "invincible-conqueror", "living-legend", "mortal-bulwark", "dread-lord"]);
const incapacitating = ["incapacitated", "unconscious", "dead", "stunned", "paralyzed", "petrified"];
let catalogue;

export function conscious(actor) {
  return actor && !["unconscious", "dead"].some(status => actor.statuses?.has(status));
}

export function canAct(actor) {
  return actor && !incapacitating.some(status => actor.statuses?.has(status));
}

export function lateFeature(actor, key) {
  const item = actor?.itemTypes?.feat?.find(feat => feat.system.identifier === key
    && feat.getFlag(MODULE, "paladinLate"));
  const rules = automationEnabled("paladin", item) && item?.getFlag(MODULE, "paladinLate");
  if (!rules || paladinLevel(actor) < rules.level) return;
  if (rules.oath && !actor.itemTypes.subclass.some(sub => sub.system.classIdentifier === "paladin"
    && sub.system.identifier === rules.oath)) return;
  return item;
}

export function lateRule(actor, key, field) {
  return ruleValue(key, field, lateFeature(actor, key) ?? actor);
}

export function activePower(actor, key) {
  if (!lateFeature(actor, key)) return;
  return actor.effects.find(effect => {
    const power = effect.getFlag(MODULE, "paladinPower");
    return power?.key === key && power.expires > game.time.worldTime && !effect.disabled && !effect.system?.expired;
  });
}

export function powerData(actor, key) {
  return activePower(actor, key)?.getFlag(MODULE, "paladinPower");
}

export function isPaladinSpell(item) {
  return item?.type === "spell" && item.system.sourceItem === "class:paladin";
}

async function ownedData(document) {
  const data = document.toObject();
  delete data._id;
  data._stats = { compendiumSource: document.uuid };
  return data;
}

export async function syncLateProgression(actor) {
  const pack = game.packs.get(PALADIN_PACK);
  if (!pack || !actor.isOwner) return;
  catalogue ??= paladinDocuments({ type: "feat" }).catch(error => {
    catalogue = undefined;
    throw error;
  });
  const feats = await catalogue;
  const level = paladinLevel(actor);
  const cls = actor.classes?.paladin;
  const sub = actor.itemTypes.subclass.find(item => item.system.classIdentifier === "paladin");
  const specs = feats.filter(item => {
    const spec = item.getFlag(MODULE, "paladinLate");
    return spec && (!spec.oath || spec.oath === sub?.system.identifier);
  });
  const byId = new Map(actor.itemTypes.feat.map(item => [item.system.identifier, item]));
  const create = [];
  const upgrade = [];
  for (const source of specs) {
    const key = source.system.identifier;
    const owned = byId.get(key);
    if (!owned && level >= source.getFlag(MODULE, "paladinLate").level) create.push(await ownedData(source));
    else if (owned && !owned.getFlag(MODULE, "paladinLate")) {
      const flags = source.getFlag(MODULE, "paladinLate");
      upgrade.push({ _id: owned.id, [`flags.${MODULE}.paladinLate`]: flags,
        ...(source.system.uses?.max && !owned.system.uses?.max ? {
          "system.uses.max": source.system.uses.max, "system.uses.recovery": source.system.uses.toObject().recovery
        } : {}) });
    }
  }
  if (create.length) {
    for (const item of await actor.createEmbeddedDocuments("Item", create)) byId.set(item.system.identifier, item);
  }
  for (const owner of [cls, sub].filter(Boolean)) {
    const uuid = owner._stats.compendiumSource;
    if (!uuid?.startsWith(PREFIX)) continue;
    const template = await pack.getDocument(uuid.slice(PREFIX.length));
    const present = new Set(owner.system.advancement.keys());
    const missing = template?.system.advancement.filter(a => a.type === "ItemGrant" && a.level >= 7 && !present.has(a.id));
    if (!missing?.length) continue;
    const additions = missing.map(grant => {
      const source = grant.toObject();
      const grants = source.configuration.items;
      const owned = [...byId.values()].filter(item => grants.some(entry => entry.uuid === item._stats.compendiumSource));
      if (owned.length) source.value = {
        added: Object.fromEntries(owned.map(item => [item.id, item._stats.compendiumSource]))
      };
      return source;
    });
    upgrade.push({ _id: owner.id, ...Object.fromEntries(additions.map(entry => [
      `system.advancement.${entry._id}`, entry
    ])) });
  }
  if (upgrade.length) await actor.updateEmbeddedDocuments("Item", upgrade);
}

function spellOn(effect) {
  const origin = readDocument(effect.origin);
  const item = origin?.item ?? origin;
  return item?.type === "spell" ? item : null;
}

async function cleansingTouch(item) {
  const actor = item.actor;
  const origin = activeToken(actor);
  if (!origin) return warn("SelectPaladin");
  const targets = targetTokens(origin, 5, target => target.actor.isOwner && noTotalCover(origin, target));
  const options = [];
  for (const target of targets) {
    for (const effect of target.actor.effects) {
      if (!effect.disabled && spellOn(effect)) options.push({ target, effect });
    }
  }
  if (!options.length) return warn("NoCleansingSpell");
  const selection = await form(item.name, `<p>${escape(local("CleansingWilling"))}</p>`
    + select("spell", local("Spell"), options.map(({ target, effect }, index) => [index, `${target.name} · ${effect.name}`])));
  if (!selection) return;
  const chosen = options[Number(selection.get("spell"))];
  if (!chosen?.target.actor.effects.has(chosen.effect.id) || !(await spendUses(item, 1))) return;
  await chosen.effect.delete();
}

async function sentinelSelection(item) {
  const source = activeToken(item.actor);
  if (!source) return warn("SelectPaladin");
  const targets = [...source.parent.tokens].filter(target => target !== source && target.actor && !target.hidden);
  const prior = item.actor.getFlag(MODULE, "sentinelRecipients") ?? [];
  const choice = await form(item.name, targets.map(target => `<label class="form-group">
    <input type="checkbox" name="target" value="${escape(target.uuid)}" ${prior.includes(target.uuid) ? "checked" : ""}>
    ${escape(target.name)}</label>`).join(""));
  if (choice) await item.actor.setFlag(MODULE, "sentinelRecipients", choice.getAll("target").filter(uuid =>
    targets.some(target => target.uuid === uuid)));
}

async function transform(item, key) {
  const actor = item.actor;
  const source = activeToken(actor);
  const rules = field => ruleValue(key, field, item);
  const duration = rules("duration");
  const shadowsEnabled = key === "dread-lord";
  const light = key === "holy-nimbus" ? [rules("bright"), rules("dim")] : shadowsEnabled ? [0, rules("radius")] : null;
  const slotLevel = rules("slotLevel");
  if (activePower(actor, key)) return warn("PowerActive");
  if (light && !source) return warn("SelectPaladin");
  const slots = slotLevel ? spellSlots(actor).filter(slot => slot.level === Math.trunc(slotLevel)) : [];
  const resources = [...(availableUses(item) ? [["use", local("FeatureUse")]] : []),
    ...slots.map(slot => [slot.key, `${local("Slot")} ${slot.level}`])];
  if (!resources.length) return warn("NoUses");
  const shadows = shadowsEnabled ? targetTokens(source, rules("radius"), token => token !== source && noTotalCover(source, token)) : [];
  const choice = await form(item.name, select("payment", local("Payment"), resources)
    + shadows.map(token => `<label class="form-group"><input type="checkbox" name="shadow"
      value="${escape(token.uuid)}">${escape(token.name)}</label>`).join(""));
  const payment = choice?.get("payment");
  if (!resources.some(([value]) => value === payment) || activePower(actor, key)) return;
  if (payment === "use") {
    if (!(await spendUses(item, 1))) return;
  } else {
    const current = spellSlots(actor).find(slot => slot.key === payment && slot.level === Math.trunc(slotLevel));
    if (!current) return warn("NoUses");
    await actor.update({ [`system.spells.${current.key}.value`]: current.value - 1 });
  }
  const changes = [];
  const power = { key, expires: game.time.worldTime + duration,
    ...(shadowsEnabled ? { shadows: choice.getAll("shadow").filter(uuid => shadows.some(token => token.uuid === uuid)) } : {}) };
  if (key === "avenging-angel") changes.push({
    key: "system.attributes.movement.speeds.fly", type: "upgrade", value: String(rules("flight"))
  });
  if (key === "mortal-bulwark") changes.push({
    key: "system.attributes.senses.ranges.truesight", type: "upgrade", value: String(rules("sight"))
  });
  if (light) {
    const [bright, dim] = light.map(feet => toSceneDistance(source.parent.grid, feet));
    const previous = { bright: source.light.bright, dim: source.light.dim };
    const next = key === "holy-nimbus" ? {
      bright: Math.max(previous.bright, bright), dim: Math.max(previous.dim, dim)
    } : { bright, dim: Math.max(previous.dim, previous.bright, dim) };
    power.light = { token: source.uuid, previous, next };
  }
  try {
    await actor.createEmbeddedDocuments("ActiveEffect", [{
      name: item.name, img: item.img, origin: item.uuid, type: "base",
      duration: { value: duration, units: "seconds" }, system: { changes },
      flags: { [MODULE]: { paladinPower: power } }
    }]);
  } catch (error) {
    if (payment === "use") await item.update({ "system.uses.spent": Math.max(0, item.system.uses.spent - 1) });
    else await actor.update({ [`system.spells.${payment}.value`]: actor.system.spells[payment].value + 1 });
    throw error;
  }
  if (power.light) await source.update({ "light.bright": power.light.next.bright, "light.dim": power.light.next.dim });
}

export async function restorePowerLight(effect, userId) {
  if (game.user.id !== userId) return;
  const light = effect.getFlag(MODULE, "paladinPower")?.light;
  const token = readDocument(light?.token);
  if (!token?.isOwner || token.light.bright !== light.next.bright || token.light.dim !== light.next.dim) return;
  await token.update({ "light.bright": light.previous.bright, "light.dim": light.previous.dim });
}

export async function maintainPowers(actor) {
  if (!actor.isOwner) return;
  const expired = actor.effects.filter(effect => {
    const data = effect.getFlag(MODULE, "paladinPower");
    return data && (data.expires <= game.time.worldTime || effect.system?.expired
      || (data.key === "exalted-champion" && !canAct(actor)));
  });
  if (expired.length) await actor.deleteEmbeddedDocuments("ActiveEffect", expired.map(effect => effect.id));
}

export function lateActivation(activity) {
  const key = activity.item.getFlag(MODULE, "paladinLate")?.key;
  const item = lateFeature(activity.actor, key);
  if (!item || item.id !== activity.item.id) return;
  if (key === "cleansing-touch") return () => cleansingTouch(item);
  if (key === "aura-of-the-sentinel") return () => sentinelSelection(item);
  if (key === "relentless-avenger") return;
  if (TRANSFORMS.has(key)) return () => transform(item, key);
}
