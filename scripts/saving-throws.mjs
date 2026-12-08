import { resolveAura } from "./aura-engine.mjs";

function matchingActor(token, actor) {
  return token?.actor?.uuid === actor.uuid;
}

export function resolveRollToken(actor, speaker, scene) {
  // Synthetic actors already identify their unique token.
  if (actor.isToken) return actor.token;
  if (!scene) return null;

  if (speaker?.scene === scene.id && speaker.token) {
    const token = scene.tokens.get(speaker.token);
    if (matchingActor(token, actor)) return token;
  }

  let match = null;
  for (const token of scene.tokens) {
    if (!token.actorLink || !matchingActor(token, actor)) continue;
    if (match) return null;
    match = token;
  }
  return match;
}

export function areAllies(source, target, dispositions) {
  return source.disposition === target.disposition
    && [dispositions.FRIENDLY, dispositions.HOSTILE].includes(source.disposition);
}

export function savingThrowAuraBonus(aura, actor, speaker, scene, dispositions) {
  const target = resolveRollToken(actor, speaker, scene);
  return resolveAura(aura, actor, target, (source, recipient) => areAllies(source, recipient, dispositions));
}

export function applySavingThrowAuras(auras, config, message, scene, dispositions) {
  const actor = config.subject;
  if (!actor || !config.rolls?.length) return;

  for (const aura of auras) {
    const bonus = savingThrowAuraBonus(aura, actor, message?.data?.speaker, scene, dispositions);
    const key = aura.formulaTerm.slice(1);
    for (const roll of config.rolls) {
      const termIndex = roll.parts?.indexOf(aura.formulaTerm) ?? -1;
      if (bonus) {
        roll.parts ??= [];
        roll.data ??= {};
        if (termIndex < 0) roll.parts.push(aura.formulaTerm);
        roll.data[key] = bonus;
      } else if (termIndex >= 0) {
        roll.parts.splice(termIndex, 1);
        delete roll.data?.[key];
      }
    }
  }
}
