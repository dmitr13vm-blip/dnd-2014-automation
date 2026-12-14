import { MODULE } from "../rule-config.mjs";
import { showPreview } from "./preview.mjs";
import { activateManual, selectedSubjects } from "./runtime.mjs";
import { CHANGE, CONDITION, EVENTS, OPTION, newStep, newWorkflow, normalizeProgram, STEP_TYPES, STEPS } from "./schema.mjs";
import { abilityProgram, exactProgram, isReplacing, writeProgram } from "./store.mjs";
import { PRESETS } from "./presets.mjs";
import { uiText } from "./text.mjs";

const eventLabel = value => uiText(value === "save" ? "saveEvent" : value);
const stepLabel = value => uiText(value === "save" ? "saveStep" : value);
const newId = () => `rule_${foundry.utils.randomID(10)}`;
const fresh = () => ({ version: 1, policy: "replace", workflows: [] });

function element(tag, text, classes) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (classes) node.className = classes;
  return node;
}

function button(label, fn, icon, compact=false, literal=false) {
  const control = element("button");
  const title = literal ? label : uiText(label);
  control.type = "button";
  if (icon) {
    const symbol = element("i", "", `fa-solid fa-${icon}`);
    symbol.setAttribute("aria-hidden", "true");
    control.append(symbol);
  }
  if (compact) {
    control.title = title;
    control.setAttribute("aria-label", title);
  } else control.append(document.createTextNode(title));
  control.addEventListener("click", async () => {
    try { await fn(control); }
    catch (error) {
      console.error("D&D 2014 Automation | Ability studio", error);
      ui.notifications.error(uiText("executionError", { name: title }));
    }
  });
  return control;
}

function optionLabel(key, value) {
  if (!value) return uiText("blank");
  if (key === "damageType") return CONFIG.DND5E.damageTypes[value]?.label ?? uiText(value);
  if (key === "ability") return CONFIG.DND5E.abilities[value]?.label ?? uiText(value);
  if (key === "selection" && value === "event") return uiText("eventTargets");
  if (key === "advantage" && value === "advantage") return game.i18n.localize("DND5E.Advantage");
  if (key === "resource" && value === "slot") return game.i18n.localize("DND5E.SpellSlot");
  if (key === "resource" && value === "pool") return uiText("pool");
  if (key === "slot") return value === "pact" ? game.i18n.localize("DND5E.PactMagic") : value.replace("spell", "");
  return uiText(value);
}

function selection(options, current, onChange) {
  const select = element("select");
  for (const [value, label] of options) {
    const option = element("option", label);
    option.value = value;
    select.append(option);
  }
  select.value = current;
  select.addEventListener("change", () => onChange(select.value));
  return select;
}

function labeled(title, control) {
  const label = element("label", "", "dla-studio-field");
  label.append(element("span", title), control);
  return label;
}

function textInput(value, update, { paragraph=false, max=200 }={}) {
  const input = element(paragraph ? "textarea" : "input");
  if (paragraph) input.rows = 2;
  input.value = value ?? "";
  input.maxLength = max;
  input.addEventListener("input", () => update(input.value));
  return input;
}

function transfer(rows, index, offset) {
  const newIndex = index + offset;
  if (newIndex < 0 || newIndex >= rows.length) return;
  [rows[index], rows[newIndex]] = [rows[newIndex], rows[index]];
}

export function registerWorkflowStudio() {
  const api = globalThis.foundry?.applications?.api;
  if (!api?.ApplicationV2) return;

  class AbilityStudio extends api.HandlebarsApplicationMixin(api.ApplicationV2) {
    static DEFAULT_OPTIONS = { classes: ["dnd5e2", "dla-studio-app"], position: { width: 1080, height: 760 },
      window: { resizable: true } };
    static PARTS = { main: { template: `modules/${MODULE}/templates/ability-studio.hbs`, scrollable: [".dla-studio-workspace"] } };

    constructor(item) {
      super();
      this.item = item;
      this.saved = abilityProgram(item);
      this.draft = structuredClone(this.saved ?? fresh());
      this.index = 0;
      this.dirty = false;
      this.openSteps = new WeakSet();
    }

    get title() { return `${uiText("title")} · ${this.item.name}`; }

    _onRender(context, options) {
      super._onRender(context, options);
      this.draw();
    }

    mark() {
      this.dirty = true;
      const badge = this.element?.querySelector("[data-studio-status]");
      if (badge) badge.textContent = uiText("unsaved");
    }

    change() { this.mark(); this.draw(); }

    draw() {
      const root = this.element?.querySelector("[data-studio-root]");
      if (!root) return;
      const scroll = root.querySelector(".dla-studio-workspace")?.scrollTop ?? 0;
      const header = element("header", "", "dla-studio-top");
      header.append(element("p", uiText("hint")));
      const toolbar = element("div", "", "dla-studio-toolbar");
      const badge = element("span", uiText(this.dirty ? "unsaved" : exactProgram(this.item) ? "active" : this.saved ? "inherited" : "original"));
      badge.dataset.studioStatus = "";
      toolbar.append(badge, button("import", () => this.importProgram(), "file-import"),
        button("export", () => this.exportProgram(), "file-export"),
        button("save", () => this.save(), "floppy-disk"));
      if (this.draft.workflows.length) toolbar.append(button("preview", () => this.preview(), "flask"));
      if (exactProgram(this.item)) toolbar.append(button("restore", () => this.restore(), "rotate-left"));
      header.append(toolbar, labeled(uiText("policy"), selection(
        ["replace", "append"].map(value => [value, uiText(value)]), this.draft.policy, value => {
          this.draft.policy = value;
          this.change();
        })), element("p", uiText(this.draft.policy !== "replace" ? "appendHint" : isReplacing(this.draft) ? "replaceHint" : "inactiveHint"), "hint"));

      const layout = element("div", "", "dla-studio-layout");
      const list = element("nav", "", "dla-studio-sidebar");
      list.setAttribute("aria-label", uiText("event"));
      if (this.draft.workflows.length < 12) {
        list.append(button("addWorkflow", () => this.addRule(newWorkflow(newId())), "plus"));
        const templates = selection(Object.entries(PRESETS).map(([key, create]) => [key, create("preview").name]),
          this.template ?? "wave", value => { this.template = value; });
        list.append(labeled(uiText("preset"), templates),
          button("loadPreset", () => this.addRule(PRESETS[templates.value](newId())), "diagram-project"));
      }
      const tabs = element("div", "", "dla-studio-rules");
      for (const [index, rule] of this.draft.workflows.entries()) {
        const tab = button(rule.name || eventLabel(rule.event), () => { this.index = index; this.draw(); }, "diagram-project", false, true);
        tab.setAttribute("aria-current", index === this.index ? "true" : "false");
        tab.append(element("small", eventLabel(rule.event)));
        tabs.append(tab);
      }
      list.append(tabs);
      const workspace = element("section", "", "dla-studio-workspace");
      const rule = this.draft.workflows[this.index];
      if (rule) this.drawRule(workspace, rule);
      else workspace.append(element("p", uiText("noWorkflows")));
      layout.append(list, workspace);
      root.replaceChildren(header, layout);
      workspace.scrollTop = scroll;
    }

    addRule(rule) {
      this.draft.workflows.push(rule);
      this.index = this.draft.workflows.length - 1;
      this.change();
    }

    drawRule(root, rule) {
      const settings = element("div", "", "dla-studio-grid");
      const enabled = element("input");
      enabled.type = "checkbox";
      enabled.checked = rule.enabled;
      enabled.addEventListener("change", () => { rule.enabled = enabled.checked; this.change(); });
      settings.append(labeled(uiText("name"), textInput(rule.name, value => { rule.name = value; this.mark(); }, { max: 120 })),
        labeled(uiText("event"), selection(EVENTS.map(value => [value, eventLabel(value)]), rule.event, value => {
          rule.event = value;
          this.change();
        })), labeled(uiText("enabled"), enabled));
      if (["use", "attackHit", "attackMiss"].includes(rule.event)) {
        const activities = [...(this.item.system.activities ?? [])];
        const control = textInput(rule.activity, value => { rule.activity = value; this.mark(); }, { max: 250 });
        control.placeholder = activities.map(activity => activity.id).join(", ");
        settings.append(labeled(uiText("activityFilter"), control));
      }
      const controls = this.orderControls(this.draft.workflows, this.index, {
        copy: this.draft.workflows.length < 12 ? () => this.addRule({ ...structuredClone(rule), id: newId() }) : undefined,
        remove: () => { this.draft.workflows.splice(this.index, 1); this.index = Math.max(0, this.index - 1); this.change(); },
        moved: offset => { this.index += offset; }
      });
      root.append(settings, controls);

      const conditions = element("fieldset", "", "dla-studio-conditions");
      conditions.append(element("legend", uiText("conditions")));
      for (const [index, condition] of rule.checks.entries()) {
        const row = element("div", "", "dla-studio-check");
        row.append(this.fields(CONDITION, condition, "condition"),
          button("delete", () => { rule.checks.splice(index, 1); this.change(); }, "trash", true));
        conditions.append(row);
      }
      if (!rule.checks.length) conditions.append(element("p", uiText("noChecks"), "hint"));
      if (rule.checks.length < 12) conditions.append(button("addCheck", () => {
        rule.checks.push({ left: "@event.amount", operator: "gt", right: "0" });
        this.change();
      }, "plus"));
      root.append(conditions, element("h3", uiText("steps")), this.branch(rule.steps, rule.event),
        element("p", uiText("formulaHelp"), "hint"));
    }

    orderControls(rows, index, { copy, remove, moved }={}) {
      const controls = element("div", "", "dla-studio-operations");
      for (const [label, offset, icon] of [["up",-1,"chevron-up"],["down",1,"chevron-down"]]) {
        if (index + offset < 0 || index + offset >= rows.length) continue;
        controls.append(button(label, () => { transfer(rows, index, offset); moved?.(offset); this.change(); }, icon, true));
      }
      if (copy) controls.append(button("copy", copy, "copy", true));
      controls.append(button("delete", remove ?? (() => { rows.splice(index, 1); this.change(); }), "trash", true));
      return controls;
    }

    branch(steps, event) {
      const root = element("div", "", "dla-studio-branch");
      for (const [index, step] of steps.entries()) {
        const definition = STEPS[step.type];
        const node = element("details", "", "dla-studio-step");
        node.open = this.openSteps.has(step);
        node.addEventListener("toggle", () => {
          if (node.open) this.openSteps.add(step);
          else this.openSteps.delete(step);
        });
        const invalid = definition.events && !definition.events.includes(event);
        const summary = element("summary");
        summary.append(element("span", `${index + 1}. ${stepLabel(step.type)}`),
          this.orderControls(steps, index, { copy: () => {
            const clone = structuredClone(step);
            steps.splice(index + 1, 0, clone);
            this.openSteps.add(clone);
            this.change();
          } }));
        if (invalid) {
          summary.classList.add("dla-studio-invalid");
          summary.title = uiText("invalid", { fields: eventLabel(event) });
        }
        node.append(summary, this.fields(definition.fields, step, step.type));
        for (const key of definition.branches ?? []) {
          const fieldset = element("fieldset", "", "dla-studio-nested");
          fieldset.append(element("legend", uiText(key)), this.branch(step[key], event));
          node.append(fieldset);
        }
        root.append(node);
      }
      const types = STEP_TYPES.filter(key => !STEPS[key].events || STEPS[key].events.includes(event));
      const select = selection(types.map(type => [type, stepLabel(type)]), types[0], () => {});
      select.setAttribute("aria-label", uiText("addStep"));
      const adding = element("div", "", "dla-studio-add");
      adding.append(select, button("addStep", () => {
        const step = newStep(select.value);
        steps.push(step);
        this.openSteps.add(step);
        this.change();
      }, "plus"));
      root.append(adding);
      return root;
    }

    fields(schema, data, kind) {
      const root = element("div", "", "dla-studio-grid");
      for (const [key, field] of Object.entries(schema)) {
        const { type, options, max } = field;
        const update = value => { data[key] = value; this.mark(); };
        let control;
        if (type === "select" && field.reference) {
          control = element("div", "", "dla-studio-option");
          const list = element("datalist");
          list.id = newId();
          for (const value of options) {
            const option = element("option", optionLabel(key, value));
            option.value = value;
            list.append(option);
          }
          const input = textInput(data[key], update);
          input.setAttribute("list", list.id);
          input.title = uiText("variableOption");
          control.append(input, list);
        } else if (type === "select") control = selection(options.map(value => [value, optionLabel(key, value)]), data[key], update);
        else if (type === "boolean") {
          control = element("input");
          control.type = "checkbox";
          control.checked = data[key];
          control.addEventListener("change", () => update(control.checked));
        } else if (type === "statuses") {
          control = element("select");
          control.multiple = true;
          for (const status of Object.values(CONFIG.statusEffects)) {
            const option = element("option", status.name);
            option.value = status.id;
            option.selected = data[key].includes(option.value);
            control.append(option);
          }
          control.addEventListener("change", () => update(Array.from(control.selectedOptions, option => option.value)));
        } else if (type === "changes" || type === "options") {
          const options = type === "options";
          const panel = element("fieldset", "", "dla-studio-nested dla-studio-wide");
          panel.append(element("legend", uiText(key)));
          for (const [index, row] of data[key].entries()) panel.append(this.fields(options ? OPTION : CHANGE, row, "change"),
            this.orderControls(data[key], index));
          if (data[key].length < 20) panel.append(button(options ? "addOption" : "addChange", () => {
            data[key].push(options ? { label: "", value: "" } : { key: "", mode: "add", value: "1" });
            this.change();
          }, "plus"));
          root.append(panel);
          continue;
        } else {
          control = textInput(data[key], update, { paragraph: type === "textarea", max: max ?? 240 });
          if (type === "uuid") {
            control.title = uiText("activityHelp");
            control.placeholder = "Activity UUID";
          }
          if (type === "formula") control.classList.add("dla-studio-formula");
        }
        root.append(labeled(uiText(key === "use" && kind === "activity" ? "useResource" : key), control));
      }
      return root;
    }

    async preview() {
      const current = this.draft.workflows[this.index];
      const { program, errors } = normalizeProgram({ ...this.draft, workflows: [current] }, value => Roll.validate(value));
      if (!program) return ui.notifications.warn(uiText("invalid", { fields: errors.join(", ") }));
      return showPreview(this.item, program.workflows[0], selectedSubjects());
    }

    async save() {
      const result = await writeProgram(this.item, this.draft);
      if (!result) return;
      if (result.errors.length) {
        ui.notifications.warn(uiText("invalid", { fields: result.errors.join(", ") }));
        return;
      }
      this.saved = result.program;
      this.dirty = false;
      this.item.actor?.reset();
      for (const sheet of [this.item.actor?.sheet, this.item.sheet]) if (sheet?.rendered) sheet.render();
      ui.notifications.info(uiText("saved"));
      this.draw();
    }

    async restore() {
      const yes = await api.DialogV2.confirm({ window: { title: uiText("restore") }, content: uiText("restoreConfirm"), rejectClose: false });
      if (!yes) return;
      await writeProgram(this.item, null);
      this.saved = abilityProgram(this.item);
      this.draft = structuredClone(this.saved ?? fresh());
      this.index = 0;
      this.dirty = false;
      this.item.actor?.reset();
      for (const sheet of [this.item.actor?.sheet, this.item.sheet]) if (sheet?.rendered) sheet.render();
      this.draw();
    }

    exportProgram() {
      const { program, errors } = normalizeProgram(this.draft, value => Roll.validate(value));
      if (!program) return ui.notifications.warn(uiText("invalid", { fields: errors.join(", ") }));
      foundry.utils.saveDataToFile(JSON.stringify(program, null, 2), "application/json", `${this.item.id}-ability.json`);
    }

    importProgram() {
      const input = element("input");
      input.type = "file";
      input.accept = ".json,application/json";
      input.addEventListener("change", async () => {
        try {
          const file = input.files[0];
          if (!file || file.size > 200000) throw new Error("file");
          const { program, errors } = normalizeProgram(JSON.parse(await file.text()), value => Roll.validate(value));
          if (!program) return ui.notifications.warn(uiText("invalid", { fields: errors.join(", ") }));
          this.draft = program;
          this.index = 0;
          this.change();
        } catch { ui.notifications.warn(uiText("invalid", { fields: "JSON" })); }
      });
      input.click();
    }
  }

  const open = new WeakMap();
  Hooks.on("renderItemSheet5e", (sheet, html) => {
    const item = sheet.document ?? sheet.item;
    if (!item?.isOwner || !html?.querySelector || html.querySelector("[data-dla-studio]")) return;
    if (!game.user.isGM && !item.actor) return;
    const container = html.querySelector(".sheet-header, .window-header") ?? html.querySelector("header");
    if (!container) return;
    const bar = element("div", "", "dla-studio-sheet-buttons");
    bar.dataset.dlaStudio = "";
    if (game.user.isGM && sheet.isEditable !== false) bar.append(button("configure", () => {
      if (!open.has(item) || !open.get(item).rendered) open.set(item, new AbilityStudio(item));
      return open.get(item).render(true);
    }, "diagram-project"));
    const rules = abilityProgram(item)?.workflows ?? [];
    for (const rule of rules.filter(rule => rule.enabled && rule.event === "manual")) {
      bar.append(button(rule.name || uiText("run"), () => activateManual(item, rule.id), "play", false, true));
    }
    if (bar.children.length) container.append(bar);
  });
}
