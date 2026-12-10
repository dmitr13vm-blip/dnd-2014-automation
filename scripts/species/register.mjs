import { registerSpeciesChoices } from "./choices.mjs";
import { registerSpeciesSpells } from "./spells.mjs";
import { registerSpeciesTraits } from "./traits.mjs";

export function registerSpecies(supported) {
  registerSpeciesChoices(supported);
  registerSpeciesSpells(supported);
  registerSpeciesTraits(supported);
}
