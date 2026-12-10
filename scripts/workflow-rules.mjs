import { ruleValue } from "./rule-config.mjs";

export function resolveWorkflowSave(group, document, {
  ability, dc, half=false, abilityField="saveAbility", data={}
}) {
  const resolvedAbility = ruleValue(group, abilityField, document, ability);
  const formula = ruleValue(group, "saveDC", document);
  const dcAbility = ruleValue(group, "dcAbility", document);
  const actor = document?.actor ?? (document?.documentName === "Actor" ? document : undefined);
  let resolvedDC = dcAbility ? actor?.system?.abilities?.[dcAbility]?.dc ?? dc : dc;
  if (formula) {
    try {
      const source = document?.actor?.getRollData() ?? document?.getRollData?.() ?? {};
      const roll = new Roll(formula, { ...source, ...data, dc: resolvedDC });
      if (roll.isDeterministic) {
        const total = roll.evaluateSync().total;
        if (Number.isFinite(total)) resolvedDC = Math.max(0, Math.trunc(total));
      }
    } catch (error) {
      console.warn("D&D 2014 Automation | Could not evaluate saving throw DC", formula, error);
    }
  }
  return { ability: resolvedAbility, dc: resolvedDC, half: ruleValue(group, "halfOnSave", document, half) };
}
