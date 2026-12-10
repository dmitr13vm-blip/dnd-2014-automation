import { AUTOMATION_RULES } from "./automation-rules.mjs";
import { moduleText } from "./content-language.mjs";
import { isVampireSpawn } from "./vampire-spawn.mjs";
import { AUTOMATION_SECTIONS, CHECK_MODES, CHECK_SETTING, MODULE, RULE_FLAG, RULE_SETTING,
  normalizeRuleValue, ownRules, ruleValue, worldRules } from "./rule-config.mjs";

const label = (key, data) => moduleText(`Rules.${key}`, data);
const fieldLabel = (group, field) => moduleText(`RuleFields.${group}.${field}`);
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
  if (document.documentName === "Actor") return isVampireSpawn(document) ? ["vampire"] : [];
  if (document.type === "background") return ["background"];
  if (document.type === "race" && document.system.identifier?.startsWith("half-elf")) return ["half-elf"];
  if (document.getFlag(MODULE, "speciesTrait") && ["fey-step", "starlight-step", "blessing-of-the-raven-queen"].includes(document.getFlag(MODULE, "speciesTrait"))) return ["ancestry"];
  const key = document.system.identifier;
  if (document.getFlag(MODULE, "barbarianFeature")) {
    if (rageRules.has(key)) return ["barbarian-rage"];
    if (pathRules.has(key)) return ["barbarian-paths"];
  }
  if (Object.hasOwn(AUTOMATION_RULES, key)) return [key];
  if (document.actor && isVampireSpawn(document.actor)) return ["vampire"];
  return [];
}

function fieldContext(group, field, definition, settings, document) {
  const key = `${group}.${field}`;
  const value = String(settings.values?.[key] ?? "");
  const inherited = document ? ruleValue(group, field, document.actor) : definition.default;
  const type = definition.type;
  const hint = inherited == null ? label("Native") : String(inherited);
  let choices;
  if (type === "boolean") choices = {
    "": label("InheritValue", { value: label(inherited ? "Yes" : "No") }), true: label("Yes"), false: label("No")
  };
  if (type === "damage") choices = {
    "": label("InheritValue", { value: CONFIG.DND5E.damageTypes[inherited]?.label ?? hint }),
    ...Object.fromEntries(Object.entries(CONFIG.DND5E.damageTypes).map(([id, entry]) => [id, entry.label]))
  };
  return { name: key, label: fieldLabel(group, field), value, choices, placeholder: hint,
    number: type === "number", input: type === "number" ? "number" : "text", min: definition.min, max: definition.max };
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
    const enabled = fieldValue(formData, "enabled") !== "false";
    const mode = fieldValue(formData, "mode");
    // Replace the object so clearing a field actually removes its override from a flag.
    await document.update({ [`flags.${MODULE}.${RULE_FLAG}`]: new foundry.data.operators.ForcedReplacement({
      values, enabled, mode: CHECK_MODES.includes(mode) ? mode : null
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
      tag: "form", classes: ["standard-form"], position: { width: 650, height: 670 },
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

    async _prepareContext() {
      const document = this.ruleDocument;
      const settings = document ? ownRules(document) : worldRules();
      return {
        title: this.title, itemSettings: !!document, intro: label(document ? "ItemIntro" : "Intro"),
        enabled: settings.enabled === false ? "false" : "true", enabledLabel: label("Enabled"),
        enabledChoices: { true: label("Yes"), false: label("No") },
        mode: settings.mode ?? "", modeLabel: label("ModeTitle"), modeChoices: { "": label("Inherit"), ...modes() },
        sectionsLabel: label("Sections"), save: label("Save"),
        sections: AUTOMATION_SECTIONS.map(id => ({
          name: `section-${id}`, label: label(`SectionsById.${id}`), enabled: settings.sections?.[id] !== false
        })),
        groups: groupsFor(document).map(group => ({
          title: fieldLabel(group, "Title"),
          fields: Object.entries(AUTOMATION_RULES[group])
            .map(([field, definition]) => fieldContext(group, field, definition, settings, document))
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
    if (actor ? !isVampireSpawn(document) && !document.classes?.paladin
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
