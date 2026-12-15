import { customizeOrigin, originOptions } from "./custom-origin.mjs";
import { contentLanguage } from "../content-language.mjs";
import { heritageManager } from "../half-elf.mjs";
import { escape, form, runOnce, select } from "../paladin/foundry.mjs";
import { automationEnabled, MODULE } from "../rule-config.mjs";

export const PACK = `${MODULE}.races-2014`;
export const edition = item => item?.getFlag?.(MODULE, "speciesEdition");
export const tr = (en, ru) => contentLanguage() === "ru" ? ru : en;
const variants = item => item.getFlag(MODULE, "speciesVariants");
const requiresChoice = item => {
  const traits = edition(item)?.traits;
  return variants(item) || traits?.abilityPatterns || traits?.castingAbility || traits?.feral || traits?.season || traits?.ancestralLegacy
    || originOptions(item.toObject()).length > 0;
};

const abilityKeys = ["str", "dex", "con", "int", "wis", "cha"];
const seasons = {
  autumn: ["Autumn", "Осень"], winter: ["Winter", "Зима"], spring: ["Spring", "Весна"], summer: ["Summer", "Лето"]
};
const count = arr => new Set(arr).size;
const poolLabel = id => CONFIG.DND5E.abilities[id]?.label ?? id;
const originalChoices = item => item?.getFlag(MODULE, "speciesChoices") ?? {};

export function choiceData(item, variant, choices) {
  const data = item.toObject();
  const entry = data.flags[MODULE];
  const option = entry.speciesVariants?.[variant];
  if (option) {
    Object.assign(data.system, foundry.utils.deepClone(option.system));
    data.effects = foundry.utils.deepClone(option.effects);
    const locale = option.flags.contentLocale;
    entry.speciesEdition = foundry.utils.deepClone(option.flags.speciesEdition);
    entry.contentLocale = { ...locale, name: entry.contentLocale.name };
    entry.speciesLocale = { en: data.system.description.value, ru: locale.description };
  }
  for (const effect of data.effects ?? []) delete effect._key;
  delete data.folder;
  delete entry.speciesVariants;
  entry.speciesChoices = { ...choices, variant: variant || null };
  entry.speciesResolved = true;
  const advancements = Object.values(data.system.advancement);
  const increase = advancements.find(step => step.type === "AbilityScoreImprovement");
  if (increase && (choices.ability || choices.feral)) {
    const fixed = Object.fromEntries(abilityKeys.map(id => [id, 0]));
    for (const [id, amount] of Object.entries(choices.ability ?? { dex: 2, int: 1 })) fixed[id] = amount;
    increase.configuration = { ...increase.configuration, fixed, points: 0, cap: 2, locked: Object.keys(fixed) };
  }
  if (choices.casting) for (const step of advancements) {
    const spell = step.configuration.spell;
    if (spell?.ability?.length) spell.ability = [choices.casting];
  }
  if (choices.legacy) {
    const { movement, skills } = choices.legacy;
    const retained = ["climb", "fly", "swim"].filter(key => movement?.[key]);
    for (const key of retained) data.system.movement[key] = movement[key];
    const chosen = advancements.find(step => step.type === "Trait");
    if (chosen) {
      chosen.configuration.choices = chosen.configuration.choices.filter(row => !row.pool.includes("skills:*"));
      chosen.configuration.grants.push(...skills.map(key => `skills:${key}`));
    }
  }
  data._stats = { compendiumSource: item.uuid };
  return data;
}

function formRow(name, label, rows, selected) {
  const options = rows.some(([key]) => key === selected)
    ? [...rows.filter(([key]) => key === selected), ...rows.filter(([key]) => key !== selected)] : rows;
  return select(name, label, options);
}

async function chooseConfiguration(actor, item, existing) {
  const known = originalChoices(existing);
  const chosen = {};
  const rows = variants(item);
  let profile = edition(item);
  let variant;
  if (rows) {
    const response = await form(item.name, formRow("variant", tr("Heritage", "Подраса или наследие"),
      Object.entries(rows).map(([id, entry]) => {
        const { label, labelRu } = entry.flags.speciesEdition;
        return [id, tr(label, labelRu)];
      }), known.variant), { modal: true });
    variant = response?.get("variant");
    if (!rows[variant]) return;
    profile = rows[variant].flags.speciesEdition;
  }
  const traits = profile.traits;
  if (traits.abilityPatterns) {
    const options = traits.abilityPatterns.map(key => [key, `+${key.replaceAll("-", " / +")}`]);
    const pattern = options.length === 1 ? options[0][0] : (await form(item.name,
      formRow("pattern", tr("Ability score increases", "Повышения характеристик"), options, known.abilityPattern), { modal: true }))?.get("pattern");
    if (!traits.abilityPatterns.includes(pattern)) return;
    const amounts = pattern.split("-").map(Number);
    const stock = Object.keys(known.ability ?? {});
    const names = abilityKeys.map(id => [id, poolLabel(id)]);
    const fields = amounts.map((n, i) => formRow(`ability-${i}`, tr(`Ability +${n}`, `Характеристика +${n}`), names,
      stock[i] ?? abilityKeys[i])).join("");
    for (;;) {
      const response = await form(item.name, fields, { modal: true });
      if (!response) return;
      const keys = amounts.map((_, i) => response.get(`ability-${i}`));
      if (count(keys) === keys.length && keys.every(id => abilityKeys.includes(id))) {
        chosen.ability = Object.fromEntries(keys.map((id, i) => [id, amounts[i]]));
        chosen.abilityPattern = pattern;
        break;
      }
      ui.notifications.warn(tr("Select different abilities.", "Выберите разные характеристики."));
    }
  }
  if (traits.castingAbility) {
    const options = traits.castingAbility.map(id => [id, poolLabel(id)]);
    const response = await form(item.name, formRow("casting", tr("Spellcasting ability", "Характеристика заклинаний"),
      options, known.casting), { modal: true });
    chosen.casting = response?.get("casting");
    if (!traits.castingAbility.includes(chosen.casting)) return;
  }
  if (traits.feral) {
    const response = await form(item.name, formRow("feral", tr("Ability score profile", "Прибавки к характеристикам"),
      [["classic", tr("Charisma +2, Intelligence +1", "Харизма +2, Интеллект +1")],
        ["feral", tr("Dexterity +2, Intelligence +1", "Ловкость +2, Интеллект +1")]], known.feral ? "feral" : "classic"),
      { modal: true });
    if (!response) return;
    chosen.feral = response.get("feral") === "feral";
  }
  if (traits.season) {
    const response = await form(item.name, formRow("season", tr("Season", "Сезон"),
      Object.entries(seasons).map(([id, [en, ru]]) => [id, tr(en, ru)]), known.season), { modal: true });
    chosen.season = response?.get("season");
    if (!seasons[chosen.season]) return;
    if (profile.book === "MPMM" && profile.family === "eladrin") {
      const options = ["int", "wis", "cha"].map(id => [id, poolLabel(id)]);
      const ability = await form(item.name, formRow("cast", tr("Fey Step saving throw DC ability", "Характеристика для Сл шага феи"),
        options, known.feyAbility), { modal: true });
      if (!ability) return;
      chosen.feyAbility = ability.get("cast");
    }
  }
  if (traits.ancestralLegacy && existing) {
    const response = await form(item.name, `<p>${escape(tr(
      "Keep skill proficiencies and climbing, flying or swimming speeds from the previous ancestry?",
      "Сохранить владения навыками и скорости лазания, полёта и плавания предыдущей расы?"))}</p>`
      + formRow("legacy", tr("Ancestral legacy", "Наследие предков"),
        [["new", tr("Choose two skills", "Выбрать два навыка")],
          ["keep", tr("Keep ancestral benefits", "Сохранить владения и скорости")]], known.legacy ? "keep" : "new"),
      { modal: true });
    if (!response) return;
    if (response.get("legacy") === "keep") {
      const traitSkills = existing.system.advancement.filter(step => step.type === "Trait")
        .flatMap(step => [...(step.configuration.grants ?? []), ...(step.value.chosen ?? [])])
        .filter(key => key.startsWith("skills:")).map(key => key.split(":")[1]);
      chosen.legacy = known.legacy ?? { skills: [...new Set(traitSkills)], movement: existing.system.toObject().movement };
    }
  }
  return { variant, choices: chosen };
}

async function resolveSpecies(actor, item, existing) {
  const selection = await chooseConfiguration(actor, item, existing);
  if (!selection || actor.itemTypes.race[0]?.id !== existing?.id) return;
  const data = choiceData(item, selection.variant, selection.choices);
  if (existing && edition(existing)?.book === edition(item)?.book && edition(existing)?.family === edition(item)?.family) {
    const source = existing.toObject();
    const flags = source.flags[MODULE];
    if (source.name !== item._source.name && source.name !== flags.contentLocale?.name) data.name = source.name;
    data.img = source.img;
    const old = flags.speciesLocale;
    if (old && ![old.en, old.ru].includes(source.system.description.value)) data.system.description = source.system.description;
    if (flags.automationRules) data.flags[MODULE].automationRules = flags.automationRules;
  }
  if (!await customizeOrigin(actor, data, existing) || actor.itemTypes.race[0]?.id !== existing?.id) return;
  heritageManager(actor, data, existing).render(true);
}

function showChoiceButton(sheet, html, actor, item) {
  const config = edition(item);
  if (!config || !actor.isOwner || !automationEnabled("origins", item) || !html?.querySelector
    || html.querySelector("[data-dla-species-choice]")) return;
  const header = html.querySelector(".sheet-header, .window-header") ?? html.querySelector("header");
  const source = item._stats.compendiumSource;
  if (!header || !source?.startsWith(`Compendium.${PACK}.`)) return;
  if (!originalChoices(item).variant && !Object.keys(originalChoices(item)).some(key => key !== "variant")
    && !originOptions(item.toObject()).length && !item.getFlag(MODULE, "customOrigin")) return;
  const button = header.ownerDocument.createElement("button");
  button.type = "button";
  button.dataset.dlaSpeciesChoice = "";
  button.textContent = tr("Ancestry choices", "Варианты наследия");
  const selected = tr(config.label, config.labelRu);
  const season = seasons[originalChoices(item).season];
  button.title = [config.book, selected, season && tr(...season)].filter(Boolean).join(" · ");
  if (sheet.isEditable !== false) button.addEventListener("click", () => void runOnce(`${actor.uuid}.species`, async () => {
    const template = await game.packs.get(PACK)?.getDocument(source.split(".").at(-1));
    if (template && (requiresChoice(template) || item.getFlag(MODULE, "customOrigin"))) await resolveSpecies(actor, template, item);
  }));
  header.append(button);
}

export function registerSpeciesChoices(supported) {
  const eligible = actor => supported() && actor?.type === "character" && actor.isOwner && automationEnabled("origins", actor);
  const template = item => item?.type === "race" && edition(item) && !item.getFlag(MODULE, "speciesResolved")
    && requiresChoice(item) && automationEnabled("origins", item);
  const use = (actor, item) => void runOnce(`${actor.uuid}.species`, () => resolveSpecies(actor, item, actor.itemTypes.race[0]));
  Hooks.once("setup", () => {
    const exotic = CONFIG.DND5E.languages.exotic.children;
    for (const [id, en, ru] of [["quori", "Quori", "Куори"], ["grung", "Grung", "Грунг"],
      ["leonin","Leonin","Леонин"], ["sphinx","Sphinx","Сфинкс"], ["loxodon","Loxodon","Локсодонский"],
      ["vedalken","Vedalken","Ведалкенский"], ["minotaur","Minotaur","Минотаврский"]]) exotic[id] ??= tr(en, ru);
  });
  Hooks.on("dnd5e.dropCreateItems", (sheet, items, options) => {
    const actor = sheet.actor ?? sheet.inventorySource;
    const item = items.find(template);
    if (!eligible(actor) || !item || options?.behavior === "move") return;
    use(actor, item);
    return false;
  });
  Hooks.on("dnd5e.preAdvancementManagerRender", manager => {
    if (!eligible(manager.actor)) return;
    const item = manager.clone.itemTypes.race.find(candidate => !manager.actor.items.has(candidate.id) && template(candidate));
    if (!item) return;
    const source = item._stats?.compendiumSource ?? item.getFlag("dnd5e", "sourceId");
    if (!source?.startsWith(`Compendium.${PACK}.`)) return;
    void runOnce(`${manager.actor.uuid}.species`, async () => {
      const original = await game.packs.get(PACK)?.getDocument(source.split(".").at(-1));
      if (original) await resolveSpecies(manager.actor, original, manager.actor.itemTypes.race[0]);
    });
    return false;
  });
  Hooks.on("renderItemSheet5e", (sheet, html) => {
    const item = sheet.item ?? sheet.document;
    if (eligible(item?.actor)) showChoiceButton(sheet, html, item.actor, item);
  });
}
