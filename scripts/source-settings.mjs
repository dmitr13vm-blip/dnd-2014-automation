import { books, feats, groups, registerBooks, groupEnabled, optionAllowed, policy, sourceAllowed, uuidAllowed, SOURCE_SETTING } from "./sources.mjs";
import { contentLanguage } from "./content-language.mjs";

const MODULE = "dnd-2014-automation";
const tr = (en, ru) => contentLanguage() === "ru" ? ru : en;
const title = () => tr("Sources and optional rules", "Источники и опциональные правила");
function blocked() {
  ui.notifications.warn(tr("This source or option is disabled by the GM.", "Мастер отключил этот источник или правило."));
  return false;
}
async function save(event, form) {
  if (!game.user.isGM) return;
  const checked = key => form.elements.namedItem(key).checked;
  const result = { books: {}, groups: {}, options: {} };
  for (const code of Object.keys(books)) result.books[code] = checked(`book.${code}`);
  for (const [group, [,, rules]] of Object.entries(groups)) {
    result.groups[group] = checked(`group.${group}`);
    result.options[group] = Object.fromEntries(Object.keys(rules).map(key =>
      [key, checked(`option.${group}.${key}`)]));
  }
  result.groups.feats = checked("group.feats");
  result.options.feats = Object.fromEntries([...feats.keys()].map(id => [id, checked("feat." + id)]));
  await game.settings.set(MODULE, SOURCE_SETTING, result);
}

function registerMenu() {
  const api = globalThis.foundry?.applications?.api;
  if (!api?.ApplicationV2 || !game.settings.registerMenu) return;
  class SourceSettings extends api.HandlebarsApplicationMixin(api.ApplicationV2) {
    static DEFAULT_OPTIONS = {
      tag: "form", classes: ["standard-form"], position: { width: 650, height: 700 },
      form: { closeOnSubmit: true, handler: save }
    };
    static PARTS = { form: { template: `modules/${MODULE}/templates/sources.hbs`, scrollable: [".dla-sources"] } };
    get title() { return title(); }
    async _prepareContext() {
      const current = policy();
      return {
        books: Object.entries(books).map(([code, name]) => ({ code, name, checked: current.books?.[code] !== false })),
        groups: Object.entries(groups).map(([group, [en, ru, options]]) => ({
          group, common: ["origin", "barbarian", "monk", "paladin", "ranger"].includes(group), name: tr(en, ru), checked: groupEnabled(group, current),
          options: Object.entries(options).map(([key, label]) => ({
            key, name: tr(...label), checked: current.options?.[group]?.[key] !== false
          }))
        })),
        featsTitle: tr("Individual feats", "Отдельные черты"),
        allowFeats: current.groups?.feats !== false,
        feats: [...feats].map(([id, entry]) => ({
          id, book: entry.source.book, name: entry.names[contentLanguage()], checked: current.options?.feats?.[id] !== false
        })).sort((a, b) => a.name.localeCompare(b.name, contentLanguage())),
        booksTitle: tr("Sourcebooks", "Книги"), save: tr("Save", "Сохранить"),
        on: tr("Select all", "Выбрать все"), off: tr("Clear all", "Снять все"),
        hint: tr("Turning a book or group off preserves individual selections. Already assigned ability scores and proficiencies are retained.",
          "Отключение книги или группы сохраняет галочки внутри неё. Уже распределённые характеристики и владения останутся у персонажей."),
        classesHint: tr("Only barbarian, monk and paladin are bundled. Other classes require compatible 2014 features.",
          "В модуле есть варвар, монах и паладин. Для остальных классов нужны совместимые умения 2014 года.")
      };
    }
    _onRender(context, options) {
      super._onRender(context, options);
      const root = this.element;
      const sync = () => {
        const tce = root.querySelector('[name="book.TCE"]').checked;
        for (const section of root.querySelectorAll("[data-group]")) {
          const toggle = section.querySelector("[data-toggle]");
          const locked = !tce && section.dataset.group !== "feats";
          toggle.disabled = locked;
          section.querySelector("fieldset").disabled = locked || !toggle.checked;
        }
        for (const input of root.querySelectorAll("[data-book]")) {
          input.disabled = !root.querySelector(`[name="book.${input.dataset.book}"]`)?.checked;
        }
      };
      for (const button of root.querySelectorAll("[data-bulk]")) button.addEventListener("click", () => {
        for (const input of button.closest("fieldset").querySelectorAll('input[type="checkbox"]')) {
          if (!input.disabled) input.checked = button.dataset.bulk === "on";
        }
        sync();
      });
      root.querySelector(".dla-sources").addEventListener("change", sync);
      sync();
    }
  }
  game.settings.registerMenu(MODULE, "sources", { name: title(), label: tr("Configure", "Настроить"),
    hint: tr("Choose books and individual class and origin options for the world.",
      "Разрешите книги и отдельные правила классов и происхождения для этого мира."),
    type: SourceSettings, restricted: true, icon: "fa-solid fa-book-open" });
}

// Only change the prepared configuration of a forward flow. Reversal needs original grants.
export function filterAdvancement(manager) {
  const step = manager.step;
  if (step?.type !== "forward") return;
  const advancement = step.flow?.advancement;
  const key = { ItemChoice: "pool", ItemGrant: "items" }[advancement?.type];
  const config = advancement?.configuration;
  if (!key || !Array.isArray(config?.[key])) return;
  const rules = policy();
  const allowed = config[key].filter(ref => uuidAllowed(ref.uuid, rules));
  if (allowed.length !== config[key].length) {
    config[key] = allowed;
    if (key === "pool") step.flow.pool = undefined;
  }
}

export function registerSources(supported) {
  game.settings.register(MODULE, SOURCE_SETTING, {
    scope: "world", type: Object, config: false, default: {}, requiresReload: true,
    onChange: () => {
      const actors = new Set([...(game.actors ?? []), ...(globalThis.canvas?.tokens?.placeables ?? []).map(t => t.actor)]);
      for (const actor of actors) { actor?.reset?.(); actor?.render?.(false); }
      for (const pack of game.packs?.values?.() ?? []) if (pack.collection?.startsWith(MODULE + ".")) pack.render(false);
    }
  });
  registerMenu();
  Hooks.once("setup", () => {
    registerBooks(CONFIG.DND5E?.sourceBooks);
    const Browser = globalThis.dnd5e?.applications?.CompendiumBrowser;
    const fetch = Browser?.fetch;
    if (!fetch) return;
    Browser.fetch = async function(documentClass, options={}) {
      if (!supported() || !["Item", "Actor"].includes(documentClass.metadata.name)) {
        return fetch.call(this, documentClass, options);
      }
      const indexFields = new Set([...(options.indexFields ?? []), "system.source", "system.identifier"]);
      const results = await fetch.call(this, documentClass, { ...options, indexFields });
      const rules = policy();
      return results.filter(entry => sourceAllowed(entry, rules));
    };
  });
  const reject = item => supported() && !sourceAllowed(item);
  const rejectNew = item => reject(item) || (supported() && item?.type === "race"
    && item.flags?.[MODULE]?.customOrigin?.enabled?.some(key => !optionAllowed("origin", key)));
  Hooks.on("dnd5e.dropCreateItems", (_sheet, items, options) => {
    if (options?.behavior !== "move" && items.some(rejectNew)) return blocked();
  });
  Hooks.on("preCreateItem", item => { if (item.actor && rejectNew(item)) return blocked(); });
  Hooks.on("preCreateActor", actor => { if (reject(actor)) return blocked(); });
  Hooks.on("dnd5e.preUseActivity", activity => {
    if (reject(activity.item) || reject(activity.item?.actor)) return blocked();
  });
  Hooks.on("dnd5e.preAdvancementManagerRender", manager => { if (supported()) filterAdvancement(manager); });
  Hooks.on("dnd5e.preAdvancementManagerComplete", (_manager, _updates, create) => {
    if (create.some(rejectNew)) return blocked();
  });
  Hooks.on("renderCompendium", (app, html) => {
    const collection = app.collection?.collection ?? app.collection;
    if (!supported() || !collection?.startsWith?.(MODULE + ".")) return;
    const type = app.collection.documentName ?? app.collection.metadata?.type ?? "Item";
    const rules = policy();
    for (const row of html.querySelectorAll("[data-entry-id]")) {
      if (!uuidAllowed(`Compendium.${collection}.${type}.${row.dataset.entryId}`, rules)) row.remove();
    }
  });
}
