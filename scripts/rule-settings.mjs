import { AUTOMATION_RULES } from "./automation-rules.mjs";
import { contentLanguage, moduleText } from "./content-language.mjs";
import { content } from "./generated/content.mjs";
import { EFFECT_CATEGORIES, effectProfileKey, effectSnapshot, saveEffectProfile, storedEffectProfiles } from "./effect-profiles.mjs";
import { nativeRuleView } from "./native-rule-view.mjs";
import { isVampireSpawn } from "./vampire-spawn.mjs";
import { AUTOMATION_SECTIONS, CHECK_MODES, CHECK_SETTING, MODULE, RULE_FLAG, RULE_SETTING,
  normalizeRuleValue, ownRules, resolvedRule, worldRules } from "./rule-config.mjs";

const label = (key, data) => moduleText(`Rules.${key}`, data);
const names = new Map(Object.values(content).flatMap(pack => Object.values(pack).map(entry => [entry.key, entry.names])));
function fieldLabel(group, field) {
  const key = `RuleFields.${group}.${field}`;
  const message = moduleText(key);
  if (message !== `DLA.${key}`) return message;
  return field === "Title" ? names.get(group)?.[contentLanguage()] ?? group : label(`Fields.${field}`);
}
const modes = () => Object.fromEntries(CHECK_MODES.map(mode => [mode, label(`Modes.${mode}`)]));
const rageRules = new Set(["rage", "relentless-rage", "totem-3-elk"]);
const pathRules = new Set(["storm-aura", "raging-storm", "spiked-retribution", "call-the-hunt", "spirit-shield"]);
const isModuleItem = document => {
  const flags = document.flags?.[MODULE];
  const uuid = document._stats?.compendiumSource;
  return !!flags?.contentLocale || !!flags?.paladinStyle || !!flags?.legacyWeapon
    || uuid?.startsWith(`Compendium.${MODULE}.`);
};

function groupsFor(document) {
  if (!document) return Object.keys(AUTOMATION_RULES);
  if (document.documentName === "Actor") return [...new Set([
    ...(isVampireSpawn(document) ? ["vampire"] : []),
    ...Array.from(document.items ?? []).flatMap(groupsFor)
  ])];
  if (document.type === "background") return ["background"];
  if (document.type === "race" && document.system.identifier?.startsWith("half-elf")) return ["half-elf"];
  if (document.getFlag(MODULE, "speciesTrait") && ["fey-step", "starlight-step", "blessing-of-the-raven-queen"].includes(document.getFlag(MODULE, "speciesTrait"))) return ["ancestry"];
  const key = document.system.identifier;
  if (key === "ki" && document.getFlag(MODULE, "monkFeature")) return ["flurry-of-blows", "patient-defense", "step-of-the-wind"];
  if (document.getFlag(MODULE, "monkDiscipline")?.spell) return ["monk-discipline"];
  if (document.getFlag(MODULE, "barbarianFeature")) {
    if (key === "storm-aura") return ["barbarian-paths", "storm-desert", "storm-sea"];
    if (key === "raging-storm") return ["barbarian-paths", "storm-retaliation", "storm-sea-retaliation", "storm-tundra"];
    if (key === "wild-surge") return ["wild-tendrils", "wild-spirit", "wild-light", "wild-retribution"];
    if (rageRules.has(key)) return ["barbarian-rage"];
    if (pathRules.has(key)) return ["barbarian-paths"];
  }
  if (Object.hasOwn(AUTOMATION_RULES, key)) return [key];
  if (document.actor && isVampireSpawn(document.actor)) return ["vampire"];
  return [];
}

function fieldContext(group, field, definition, settings, document, prefix) {
  const key = `${group}.${field}`;
  const value = String(settings.values?.[key] ?? "");
  const native = group === "monk-discipline" && field === "kiCost" ? document?.getFlag(MODULE, "monkDiscipline")?.cost : undefined;
  const { value: inherited, source } = document ? resolvedRule(group, field, document, native, { inherit: true })
    : { value: definition.default, source: "Default" };
  const type = definition.type;
  const hint = inherited == null ? label("Native") : type === "boolean" ? label(inherited ? "Yes" : "No")
    : type === "ability" ? CONFIG.DND5E.abilities[inherited]?.label ?? inherited : String(inherited);
  let choices;
  if (type === "boolean") choices = {
    "": label("InheritValue", { value: hint }), true: label("Yes"), false: label("No")
  };
  if (type === "damage") choices = {
    "": label("InheritValue", { value: CONFIG.DND5E.damageTypes[inherited]?.label ?? hint }),
    ...Object.fromEntries(Object.entries(CONFIG.DND5E.damageTypes).map(([id, entry]) => [id, entry.label]))
  };
  if (type === "ability") choices = {
    "": label("InheritValue", { value: hint }),
    ...Object.fromEntries(Object.entries(CONFIG.DND5E.abilities).map(([id, entry]) => [id, entry.label]))
  };
  const number = type === "number" || type === "integer";
  return { name: key, id: `${prefix}-${key}`, label: fieldLabel(group, field), value, choices, placeholder: hint,
    source: label(value !== "" ? "LocalSource" : `Source${inherited == null ? "Native" : source}`),
    number, input: number ? "number" : "text", min: definition.min, max: definition.max, step: type === "integer" ? "1" : "any" };
}

function fieldValue(formData, name) {
  return formData.object && Object.hasOwn(formData.object, name) ? formData.object[name] : formData.get?.(name);
}

async function saveSettings(_event, _form, formData) {
  const document = this.ruleDocument;
  if (document ? !document.isOwner : !game.user.isGM) return;
  const current = document ? ownRules(document) : worldRules();
  const values = { ...current.values };
  for (const group of groupsFor(document)) for (const [field, definition] of Object.entries(AUTOMATION_RULES[group])) {
    const key = `${group}.${field}`;
    const value = fieldValue(formData, key);
    if (value === "" || value === null) {
      delete values[key];
      continue;
    }
    const normalized = normalizeRuleValue(definition, value);
    if (normalized === undefined) {
      ui.notifications.warn(label("Invalid", { field: fieldLabel(group, field) }));
      return;
    }
    values[key] = normalized;
  }

  if (document) {
    const enabled = fieldValue(formData, "enabled");
    const mode = fieldValue(formData, "mode");
    // Replace the object so clearing a field actually removes its override from a flag.
    await document.update({ [`flags.${MODULE}.${RULE_FLAG}`]: new foundry.data.operators.ForcedReplacement({
      ...current, values, enabled: enabled === "" ? null : enabled !== "false", mode: CHECK_MODES.includes(mode) ? mode : null
    }) });
  } else {
    const data = formData.object;
    const sections = Object.fromEntries(AUTOMATION_SECTIONS.map(id => [id, Boolean(data[`section-${id}`])]));
    await game.settings.set(MODULE, RULE_SETTING, { values, sections });
  }
  ui.notifications.info(label("Saved"));
  await this.close();
}

export function registerRuleSettings(onChange) {
  game.settings.register(MODULE, CHECK_SETTING, {
    name: "DLA.Rules.ModeTitle", hint: "DLA.Rules.ModeHint", scope: "world", config: true, type: String,
    choices: Object.fromEntries(CHECK_MODES.map(mode => [mode, `DLA.Rules.Modes.${mode}`])), default: "strict"
  });
  game.settings.register(MODULE, RULE_SETTING, {
    scope: "world", config: false, type: Object, default: {}, onChange
  });

  const api = globalThis.foundry?.applications?.api;
  if (!api?.ApplicationV2 || !game.settings.registerMenu) return;
  class RuleConfig extends api.HandlebarsApplicationMixin(api.ApplicationV2) {
    static DEFAULT_OPTIONS = {
      tag: "form", classes: ["standard-form", "dla-rules-app"], position: { width: 730, height: 700 },
      actions: { editNative: RuleConfig.editNative, movement: RuleConfig.movement,
        saveProfile: RuleConfig.saveProfile, resetProfile: RuleConfig.resetProfile },
      form: { handler: saveSettings, closeOnSubmit: false }
    };

    static PARTS = { form: { template: `modules/${MODULE}/templates/automation-rules.hbs`, scrollable: [".dla-rules"] } };

    constructor({ document }={}) {
      super();
      this.ruleDocument = document;
    }

    get title() {
      return this.ruleDocument ? `${label("Button")} · ${this.ruleDocument.name}` : label("Title");
    }

    static editNative(_event, target) {
      const source = this.editable.get(target.dataset.uuid);
      source?.sheet?.render(true);
    }

    static movement() {
      const Movement = dnd5e.applications.shared.MovementSensesConfig;
      new Movement({ document: this.ruleDocument, type: "movement" }).render(true);
    }

    static async saveProfile(_event, target) {
      const effect = this.editable.get(target.dataset.uuid);
      const key = effect && effectProfileKey(effect);
      if (!key || !effect.isOwner) return;
      const choices = api.DialogV2;
      const document = this.ruleDocument;
      const content = `<p>${label("ProfileIntro")}</p>` + EFFECT_CATEGORIES.map(category =>
        `<label class="form-group"><span>${label(`Profile.${category}`)}</span>
          <input type="checkbox" name="${category}"></label>`).join("");
      const categories = await choices.prompt({ window: { title: effect.name }, content, rejectClose: false,
        ok: { label: label("Save"), callback: (_event, button) => EFFECT_CATEGORIES.filter(category => button.form.elements[category].checked) } });
      if (!categories?.length) return;
      const old = storedEffectProfiles(document)[key] ?? {};
      await saveEffectProfile(document, key, { ...old, ...effectSnapshot(effect, categories) });
      ui.notifications.info(label("Saved"));
      await this.render();
    }

    static async resetProfile(_event, target) {
      await saveEffectProfile(this.ruleDocument, target.dataset.profile);
      await this.render();
    }

    _onRender(context, options) {
      super._onRender(context, options);
      const filter = this.element.querySelector("[data-rule-search]");
      if (!filter) return;
      filter.addEventListener("input", () => {
        const query = filter.value.trim().toLocaleLowerCase();
        for (const section of this.element.querySelectorAll("[data-rule-searchable]")) {
          section.hidden = !section.textContent.toLocaleLowerCase().includes(query);
          if (query && !section.hidden) section.open = true;
        }
      });
    }

    async _prepareContext() {
      const document = this.ruleDocument;
      const settings = document ? ownRules(document) : worldRules();
      const { editable, panels } = nativeRuleView(document);
      this.editable = editable;
      return {
        title: this.title, itemSettings: !!document, intro: label(document ? "ItemIntro" : "Intro"),
        enabled: settings.enabled == null ? "" : String(settings.enabled), enabledLabel: label("Enabled"),
        enabledChoices: { "": label("Inherit"), true: label("Yes"), false: label("No") },
        mode: settings.mode ?? "", modeLabel: label("ModeTitle"), modeChoices: { "": label("Inherit"), ...modes() },
        sectionsLabel: label("Sections"), save: label("Save"),
        panels, editNative: label("EditNative"), saveTemplate: label("SaveTemplate"), resetTemplate: label("ResetTemplate"),
        profileIntro: label("LiveEffectHelp"), searchLabel: label("Search"), ruleHelp: label("FormulaHelp"),
        sections: AUTOMATION_SECTIONS.map(id => ({
          name: `section-${id}`, label: label(`SectionsById.${id}`), enabled: settings.sections?.[id] !== false
        })),
        groups: groupsFor(document).map(group => ({
          title: fieldLabel(group, "Title"), key: group,
          fields: Object.entries(AUTOMATION_RULES[group])
            .map(([field, definition]) => fieldContext(group, field, definition, settings, document, this.id))
        }))
      };
    }
  }

  game.settings.registerMenu(MODULE, "ruleConfig", {
    name: "DLA.Rules.Title", label: "DLA.Rules.Button", hint: "DLA.Rules.Hint",
    icon: "fa-solid fa-sliders", type: RuleConfig, restricted: true
  });
  const button = (app, html) => {
    const document = app.document ?? app.item ?? app.actor;
    if (!document?.isOwner || app.isEditable === false || !html?.querySelector
      || html.querySelector("[data-dla-rules]")) return;
    const actor = document.documentName === "Actor";
    if (actor ? !isVampireSpawn(document) && !Array.from(document.items ?? []).some(isModuleItem)
      : document.documentName !== "Item" || !isModuleItem(document)) return;
    const header = html.querySelector(".sheet-header, .window-header") ?? html.querySelector("header");
    if (!header) return;
    const control = globalThis.document.createElement("button");
    control.type = "button";
    control.dataset.dlaRules = "";
    control.textContent = label("Button");
    control.addEventListener("click", () => new RuleConfig({ document }).render(true));
    header.append(control);
  };
  Hooks.on("renderItemSheet5e", button);
  Hooks.on("renderNPCActorSheet", button);
  Hooks.on("renderCharacterActorSheet", button);
}
