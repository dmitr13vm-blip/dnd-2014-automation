import { registerFeatActions } from "./actions.mjs";
import { registerBonusAttacks } from "./bonus-attacks.mjs";
import { registerAdvancedFeatCombat } from "./advanced-combat.mjs";
import { registerChoices } from "./choices.mjs";
import { registerFeatCombat } from "./combat.mjs";
import { registerMetamagic } from "./metamagic.mjs";

export function registerFeats(supported) {
  registerChoices(supported);
  registerFeatCombat(supported);
  registerFeatActions(supported);
  registerMetamagic(supported);
  registerAdvancedFeatCombat(supported);
  registerBonusAttacks(supported);
}
