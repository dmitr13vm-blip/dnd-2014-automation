import { MODULE } from "./rule-config.mjs";

const PROFILE_FLAG = "effectProfiles";
export const EFFECT_CATEGORIES = ["appearance", "duration", "statuses", "changes"];

function sourceDocument(origin) {
  const document = origin && globalThis.fromUuidSync?.(origin);
  return document?.documentName === "Item" ? document : document?.item;
}

export function effectProfileKey(effect) {
  const flags = effect.flags?.[MODULE];
  if (!flags || !effect.origin) return;
  for (const [family, mark] of Object.entries(flags)) {
    if (family === PROFILE_FLAG) continue;
    const key = mark?.key ?? mark?.spell ?? mark?.mode;
    const profile = mark?.profile;
    return [family, key, profile].filter(value => typeof value === "string")
      .map(value => value.replace(/[^\w-]/g, "-")).join(":");
  }
}

export function effectSnapshot(effect, categories) {
  const source = effect.toObject();
  const profile = {};
  if (categories.includes("appearance")) {
    const { name, img, description, tint, showIcon } = source;
    Object.assign(profile, { name, img, description, tint, showIcon });
  }
  if (categories.includes("duration")) {
    const { units, value, expiry } = source.duration ?? {};
    profile.duration = { units, value, expiry };
  }
  if (categories.includes("statuses")) profile.statuses = source.statuses ?? [];
  if (categories.includes("changes")) {
    profile.system = Object.fromEntries(["changes", "conditions", "magical"].filter(key => key in (source.system ?? {}))
      .map(key => [key, source.system[key]]));
  }
  return profile;
}

export function storedEffectProfiles(item) {
  return item?.getFlag?.(MODULE, PROFILE_FLAG) ?? {};
}

export async function saveEffectProfile(item, key, profile) {
  if (!item?.isOwner || !key) return;
  const profiles = { ...storedEffectProfiles(item) };
  if (profile) profiles[key] = profile;
  else delete profiles[key];
  await item.update({ [`flags.${MODULE}.${PROFILE_FLAG}`]: new foundry.data.operators.ForcedReplacement(profiles) });
}

export function runtimeEffectSources(item) {
  const effects = new Map((item.actor?.allApplicableEffects ? [...item.actor.allApplicableEffects()] : [])
    .filter(effect => effect.origin === item.uuid && effectProfileKey(effect)).map(effect => [effect.uuid, effect]));
  const scene = globalThis.canvas?.scene;
  for (const actor of [...game.actors, ...[...(scene?.tokens ?? [])].map(token => token.actor)].filter(Boolean)) {
    for (const effect of actor.effects) if (effect.isOwner && effect.origin === item.uuid && effectProfileKey(effect)) {
      effects.set(effect.uuid, effect);
    }
    if (actor.uuid !== item.actor?.uuid) continue;
    for (const owned of actor.items) for (const effect of owned.effects) {
      if (effect.isOwner && effect.origin === item.uuid && effectProfileKey(effect)) effects.set(effect.uuid, effect);
    }
  }
  return [...effects.values()];
}

export function applyEffectProfile(effect, item, key) {
  const result = storedEffectProfiles(item)[key];
  if (!result) return;
  const patch = {};
  for (const name of ["name", "img", "description", "statuses", "tint", "showIcon"]) {
    if (Object.hasOwn(result, name)) patch[name] = result[name];
  }
  for (const name of ["changes", "conditions", "magical"]) if (Object.hasOwn(result.system ?? {}, name)) {
    patch[`system.${name}`] = result.system[name];
  }
  if (result.duration) for (const name of ["units", "value", "expiry"]) {
    if (Object.hasOwn(result.duration, name)) patch[`duration.${name}`] = result.duration[name];
  }
  effect.updateSource(patch);
}

export function registerEffectProfiles() {
  Hooks.on("preCreateActiveEffect", effect => {
    const key = effectProfileKey(effect);
    const item = key && sourceDocument(effect.origin);
    if (item) applyEffectProfile(effect, item, key);
  });
}
