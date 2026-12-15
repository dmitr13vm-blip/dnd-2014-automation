import { has as classFeature } from "../classes/shared.mjs";
import { automationEnabled } from "../rule-config.mjs";
import { feat, identifier, selected, text } from "./data.mjs";
import { invocationAllowed } from "../sources.mjs";
import { invocations } from "./invocation-data.mjs";
export { invocations };

export function invocationOptions(actor, item) {
  const known = [...actor.items].filter(other => other.id !== item.id).map(identifier);
  const level = actor.classes?.warlock?.system?.levels ?? 0;
  return Object.entries(invocations).filter(([key, [, , , min=0, feature]]) =>
    invocationAllowed(key) && !known.includes(key) && ((!min && !feature) || (level >= Math.max(1, min)
      && (!feature || known.includes(feature) || (feature === "hex" && known.some(key => /curse/.test(key)))))))
    .map(([key, [en, ru]]) => [key, text(en, ru)]);
}

export function activeInvocation(actor, key) {
  const item = feat(actor, "eldritch-adept");
  return !!classFeature(actor, "warlock", key) || (item && automationEnabled("feats", item) && selected(item)?.invocation === key);
}
