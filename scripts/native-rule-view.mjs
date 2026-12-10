import { effectProfileKey, runtimeEffectSources, storedEffectProfiles } from "./effect-profiles.mjs";
import { moduleText } from "./content-language.mjs";

const label = key => moduleText(`Rules.${key}`);
const row = (key, value) => ({ label: label(key), value: value === 0 ? 0 : (value?.label ?? value?.simple ?? value) || "—" });
const entries = (data, definition) => Array.from(data ?? [], value => definition?.[value]?.label ?? value).join(", ");
const measure = ({ value, units }={}) => [value, units].filter(value => value != null && value !== "").join(" ");

function activityRows(activity) {
  const { activation, consumption, damage, duration, labels, range, save, target } = activity;
  const { affects, template } = target ?? {};
  const resources = consumption?.targets.map(target => [
    target.value, CONFIG.DND5E.activityConsumptionTypes[target.type]?.label ?? target.type,
    activity.actor?.items.get(target.target)?.name ?? target.target, target.scaling?.formula
  ].filter(Boolean).join(" · ")).join(", ");
  const area = template?.type
    ? [template.type, template.size, template.width, template.height, template.units].filter(Boolean).join(" ") : "";
  const targets = [affects?.count, affects?.type, affects?.choice ? label("Chosen") : null].filter(Boolean).join(" ");
  const dc = [save?.dc?.value, save?.dc?.formula || save?.dc?.calculation].filter(value => value !== undefined && value !== "").join(" · ");
  return [
    row("Activation", labels.activation ?? [activation?.value, activation?.type].filter(Boolean).join(" ")),
    row("Resources", resources ?? ""),
    row("Range", labels.range ?? measure(range)),
    row("Area", area),
    row("Targets", targets),
    row("Duration", labels.duration ?? measure(duration)),
    row("Damage", (labels.damage ?? []).map(roll => roll.label).join(", ")),
    ...(save ? [row("SaveAbility", entries(save.ability, CONFIG.DND5E.abilities)), row("SaveDC", dc),
      row("OnSave", damage?.onSave)] : []),
    row("Effects", activity.effects?.map(effect => activity.item.effects.get(effect._id)?.name ?? effect._id).join(", "))
  ];
}

function effectRows(effect) {
  const data = effect.toObject?.() ?? effect;
  const statuses = Array.from(data.statuses ?? [], status => CONFIG.statusEffects[status]?.name ?? status).join(", ");
  const changes = (data.system?.changes ?? data.changes ?? []).map(({ key, type, value }) =>
    `${key} · ${type ?? ""} · ${value}`).join("\n");
  return [row("Duration", measure(data.duration)), row("Statuses", statuses), row("Changes", changes)];
}

export function nativeRuleView(document) {
  const editable = new Map();
  if (!document) return { editable, panels: [] };
  const panels = [];
  const panel = (key, records) => {
    if (records.length) panels.push({ title: label(key), records });
  };
  const makeRecord = (record, rows) => {
    editable.set(record.uuid, record);
    return { id: record.uuid, name: record.name, rows, edit: true };
  };
  if (document.documentName === "Actor") {
    const movement = document.system._source.attributes?.movement;
    if (movement) panels.push({ title: label("NativeActor"), records: [
      { id: "movement", name: label("Movement"), rows: [row("MovementBonus", movement.bonus)], movement: true }
    ] });
  }
  panel("NativeActivities", Array.from(document.system.activities ?? [], activity => makeRecord(activity, activityRows(activity))));
  panel("NativeEffects", Array.from(document.effects ?? [], effect => makeRecord(effect, effectRows(effect))));
  if (document.documentName === "Item") {
    const stored = storedEffectProfiles(document);
    panel("LiveEffects", runtimeEffectSources(document).map(effect => ({
      ...makeRecord(effect, effectRows(effect)), useTemplate: true, profileKey: effectProfileKey(effect)
    })));
    panel("SavedEffects", Object.entries(stored).map(([key, profile]) => ({
      name: profile.name ?? key, rows: effectRows(profile), profileKey: key, resetTemplate: true
    })));
  }
  return { editable, panels };
}
