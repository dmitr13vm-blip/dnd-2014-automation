import { registerFeatActions } from "./actions.mjs";
import { registerChoices } from "./choices.mjs";
import { registerFeatCombat } from "./combat.mjs";
import { registerMetamagic } from "./metamagic.mjs";

export function registerFeats(supported) {
  registerChoices(supported);
  registerFeatCombat(supported);
  registerFeatActions(supported);
  registerMetamagic(supported);
}
