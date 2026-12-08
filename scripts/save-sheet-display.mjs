const CHARACTER_MODIFIERS = "filigree-box.saves [data-ability] > .bonus";
const NPC_MODIFIERS = ".ability-scores [data-ability] .saving-throw > .save";
const SAVE_MODIFIERS = `${CHARACTER_MODIFIERS}, ${NPC_MODIFIERS}`;

export function savingThrowModifier(actor, key) {
  return key === "concentration"
    ? actor.system.attributes?.concentration?.save
    : actor.system.abilities?.[key]?.save?.value;
}

function formatModifier(value) {
  return value >= 0 ? `+${value}` : String(value);
}

export function updateSaveModifiers(sheet, actor, bonus, explain) {
  for (const element of sheet.querySelectorAll(SAVE_MODIFIERS)) {
    const ability = element.closest("[data-ability]").dataset.ability;
    const base = savingThrowModifier(actor, ability);
    let native = element.querySelector(":scope > .dla-native-save");
    let adjusted = element.querySelector(":scope > .dla-adjusted-save");
    if (!bonus || !Number.isFinite(base)) {
      adjusted?.remove();
      if (native) native.replaceWith(...native.childNodes);
      continue;
    }

    if (!adjusted) {
      native = element.ownerDocument.createElement("span");
      native.className = "dla-native-save";
      native.hidden = true;
      native.append(...element.childNodes);

      adjusted = element.ownerDocument.createElement("span");
      adjusted.className = "dla-adjusted-save";
      element.append(native, adjusted);
    }

    adjusted.textContent = formatModifier(base + bonus);
    adjusted.title = explain(formatModifier(bonus), formatModifier(base));
    adjusted.setAttribute("aria-label", `${adjusted.textContent}. ${adjusted.title}`);
  }
}

// Track open native sheets so token and source changes refresh their displayed
// modifiers without a sheet render or a persistent actor update.
export class SaveSheetDisplay {
  #sheets = new Map();
  #frame;

  constructor({ bonusFor, explain }) {
    this.bonusFor = bonusFor;
    this.explain = explain;
  }

  register(hooks) {
    for (const name of ["CharacterActorSheet", "NPCActorSheet"]) {
      hooks.on(`render${name}`, (app, html) => {
        this.#sheets.set(app, html);
        this.queue();
      });
      hooks.on(`close${name}`, app => this.#sheets.delete(app));
    }

    for (const event of ["canvasReady", "canvasTearDown", "controlToken", "updateScene", "updateActor"]) {
      hooks.on(event, () => this.queue());
    }
    for (const type of ["Token", "Item", "ActiveEffect"]) {
      for (const operation of ["create", "update", "delete"]) {
        hooks.on(`${operation}${type}`, () => this.queue());
      }
    }
  }

  queue() {
    if (!this.#sheets.size || this.#frame !== undefined) return;
    this.#frame = requestAnimationFrame(() => {
      this.#frame = undefined;
      for (const [app, html] of this.#sheets) {
        const root = app.element ?? html;
        if (!root?.querySelector(SAVE_MODIFIERS)) continue;
        updateSaveModifiers(root, app.actor, this.bonusFor(app.actor), this.explain);
      }
    });
  }
}
