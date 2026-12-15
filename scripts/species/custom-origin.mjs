import { groups, optionAllowed } from "../sources.mjs";
import { contentLanguage } from "../content-language.mjs";
import { escape, form, select } from "../paladin/foundry.mjs";
import { MODULE } from "../rule-config.mjs";

const tr = (en, ru) => contentLanguage() === "ru" ? ru : en;
const attributes = ["str", "dex", "con", "int", "wis", "cha"];
const languages = [
  ..."common draconic dwarvish elvish giant gnomish goblin halfling orc".split(" ").map(k => "languages:standard:" + k),
  ..."abyssal celestial deep infernal primordial sylvan undercommon".split(" ").map(k => "languages:exotic:" + k)
];
const category = key => ({ skills: "skills", languages: "languages",
  weapon: "proficiencies", armor: "proficiencies", tool: "proficiencies" })[key.split(":")[0]];
const steps = data => Object.values(data.system.advancement ?? {});
const increases = data => steps(data).find(s => s.type === "AbilityScoreImprovement")?.configuration;
const traits = data => steps(data).filter(s => s.type === "Trait" && (!s.configuration.mode || s.configuration.mode === "default"));

function bonuses(data) {
  const config = increases(data);
  const fixed = Object.entries(config?.fixed ?? {}).filter(([, n]) => n > 0);
  if (!fixed.length || fixed.length === 6 || data.flags[MODULE].speciesEdition?.traits?.abilityPatterns) return [];
  let points = config.points ?? 0;
  while (points > 0) {
    const n = Math.min(points, config.cap || 1);
    fixed.push([attributes.find(k => !fixed.some(([id]) => id === k)), n]);
    points -= n;
  }
  return fixed;
}

export function originOptions(data) {
  const options = new Set();
  if (bonuses(data).length) options.add("abilities");
  for (const { configuration: config } of traits(data)) {
    for (const key of config.grants ?? []) if (category(key)) options.add(category(key));
    for (const { pool } of config.choices ?? []) for (const key of pool) {
      if (category(key) && !["skills:*", "languages:*"].includes(key)) options.add(category(key));
    }
  }
  return [...options].filter(key => optionAllowed("origin", key));
}

function replacement(key, enabled) {
  if (!enabled.has(category(key))) return [key];
  if (key.startsWith("skills:")) return ["skills:*"];
  if (key.startsWith("languages:")) return [key, ...languages];
  const martial = key.startsWith("armor:") || key.startsWith("weapon:mar:");
  return [key, "tool:*", "weapon:sim:*", ...(martial ? ["weapon:mar:*"] : [])];
}

export function customizeTraits(data, enabled) {
  for (const { configuration: config } of traits(data)) {
    config.choices ??= [];
    for (const choice of config.choices) {
      choice.pool = [...new Set(choice.pool.flatMap(key => replacement(key, enabled)))];
    }
    config.grants = (config.grants ?? []).filter(key => {
      if (!enabled.has(category(key))) return true;
      config.choices.push({ count: 1, pool: [...new Set(replacement(key, enabled))] });
      return false;
    });
  }
}

export function assignBonuses(data, selected, base) {
  const rows = bonuses(data);
  if (!rows.length || selected.length !== rows.length || new Set(selected).size !== rows.length) return false;
  const fixed = Object.fromEntries(attributes.map(id => [id, 0]));
  for (const [i, id] of selected.entries()) {
    const n = rows[i][1];
    if (!attributes.includes(id) || (base[id] ?? 0) + n > 20) return false;
    fixed[id] = n;
  }
  Object.assign(increases(data), { fixed, points: 0, cap: 2, locked: [...attributes] });
  return true;
}

export async function customizeOrigin(actor, data, existing) {
  const previous = existing?.getFlag?.(MODULE, "customOrigin");
  delete data.flags[MODULE].customOrigin;
  const options = originOptions(data);
  if (!options.length) return true;
  const fields = options.map(key => `<label class="form-group">
    <input type="checkbox" name="${key}" ${previous?.enabled?.includes(key) ? "checked" : ""}>
    ${escape(tr(...groups.origin[2][key]))}</label>`).join("");
  const choice = await form(tr(...groups.origin), fields, { modal: true });
  if (!choice) return false;
  const enabled = new Set(options.filter(key => choice.has(key) && optionAllowed("origin", key)));
  if (!enabled.size) return true;
  const record = { enabled: [...enabled] };
  if (enabled.has("abilities")) {
    const base = Object.fromEntries(attributes.map(k => [k, actor.system._source?.abilities?.[k]?.value ?? 0]));
    for (const step of existing?.system.advancement ?? []) {
      if (step.type !== "AbilityScoreImprovement") continue;
      for (const [id, n] of Object.entries(step.value.assignments ?? {})) base[id] -= n;
    }
    const rows = bonuses(data);
    const fields = rows.map(([original, amount], i) => {
      const first = previous?.abilities?.[i] ?? original;
      const names = [first, ...attributes.filter(k => k !== first)].map(id => [id, CONFIG.DND5E.abilities[id].label]);
      return select("bonus-" + i, "+" + amount, names);
    }).join("");
    for (;;) {
      const result = await form(tr(...groups.origin[2].abilities), fields, { modal: true });
      if (!result) return false;
      const selected = rows.map((_, i) => result.get("bonus-" + i));
      if (assignBonuses(data, selected, base)) { record.abilities = selected; break; }
      ui.notifications.warn(tr("Choose different abilities. The maximum is 20.", "Выберите разные характеристики. Максимум — 20."));
    }
  }
  customizeTraits(data, enabled);
  data.flags[MODULE].customOrigin = record;
  return true;
}
