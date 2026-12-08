import { measureWithin } from "./geometry.mjs";

/**
 * Resolve an aura against one roll recipient. Aura definitions own their
 * eligibility rules. Each definition contributes only its strongest bonus.
 */
export function resolveAura(definition, actor, target, areAllies) {
  const ownAura = definition.read(actor);
  let bonus = ownAura?.bonus ?? 0;
  if (!target) return bonus;

  for (const token of target.parent.tokens) {
    if (token === target || !areAllies(token, target)) continue;
    const aura = definition.read(token.actor);
    if (!aura || aura.bonus <= bonus) continue;
    if (measureWithin(token, target, aura.radiusFeet)) bonus = aura.bonus;
  }
  return bonus;
}
