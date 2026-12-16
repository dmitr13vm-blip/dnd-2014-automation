import { registerClasses } from "./classes/register.mjs";
import { registerPassiveCleanup } from "./passives.mjs";
import { registerSources } from "./source-settings.mjs";
import { registerWorkflowRuntime } from "./workflows/runtime.mjs";
import { registerWorkflowStudio } from "./workflows/studio.mjs";
import { registerActivityVisuals } from "./activity-visuals.mjs";
import { registerTurnActions } from "./paladin/turn-actions.mjs";
import { registerCastingRequirements } from "./paladin/casting-components.mjs";
import { registerRuleSettings } from "./rule-settings.mjs";
import { registerEffectProfiles } from "./effect-profiles.mjs";
import { automationEnabled, requirementMode } from "./rule-config.mjs";
import { registerGearDetails } from "./gear-details.mjs";
import { registerAppearanceHooks } from "./item-appearance.mjs";
import { registerVampireHooks } from "./vampire-spawn.mjs";
import { registerChatModeCompatibility } from "./chat-mode.mjs";
import { registerWeaponCombat, waitForAttack } from "./weapon-combat.mjs";
import { registerBarbarian } from "./barbarian/register.mjs";
import { registerFeats } from "./feats/register.mjs";
import { registerMonk } from "./monk/register.mjs";
import { auraOfProtection } from "./aura-of-protection.mjs";
import { applySavingThrowAuras, savingThrowAuraBonus } from "./saving-throws.mjs";
import { SaveSheetDisplay } from "./save-sheet-display.mjs";
import { AuraVisuals } from "./aura-visuals.mjs";
import { registerPaladinHooks } from "./paladin/register.mjs";
import { registerSpecies } from "./species/register.mjs";
import { registerOrigins } from "./origins.mjs";
import { contentLanguage, moduleText, registerContentLanguage } from "./content-language.mjs";

const MODULE = "dnd-2014-automation";
const AURAS = [auraOfProtection];
const tr = moduleText;
const rulesVersion = () => game.system.id === "dnd5e" ? game.settings.get("dnd5e", "rulesVersion") : null;
const supported = () => rulesVersion() === "legacy";
const enabled = () => supported() && automationEnabled("auras") && game.settings.get(MODULE, "auras");
const quality = () => game.settings.get(MODULE, "auraGraphics");
function sceneForSpeaker(speaker) {
  const sceneId = speaker?.scene;
  return (sceneId && game.scenes.get(sceneId)) || (canvas?.ready ? canvas.scene : game.scenes.viewed);
}

const saveSheets = new SaveSheetDisplay({
  bonusFor(actor) {
    if (!enabled()) return 0;
    const speaker = ChatMessage.getSpeaker({ actor });
    return savingThrowAuraBonus(auraOfProtection, actor, speaker, sceneForSpeaker(speaker), CONST.TOKEN_DISPOSITIONS);
  },
  explain: (aura, base) => moduleText("Aura.SaveModifier", { aura, base })
});
const visuals = new AuraVisuals({
  auras: AURAS,
  enabled,
  quality,
  combat: () => Boolean(game.combats.active?.started)
});

function syncHudButton(button) {
  const hint = tr(visuals.showing ? "Aura.Hide" : "Aura.Show");
  button.title = hint;
  button.setAttribute("aria-label", hint);
  button.setAttribute("aria-pressed", String(visuals.showing));
}

function renderAuraButton(app, html) {
  if (!enabled() || quality() === "off" || app.object?.document?.parent !== canvas.scene) return;
  if (html.querySelector(".dla-aura-toggle")) return;

  const button = document.createElement("button");
  button.type = "button";
  button.className = "control-icon dla-aura-toggle";
  button.innerHTML = '<i class="fa-solid fa-circle-dot" aria-hidden="true"></i>';
  syncHudButton(button);
  button.addEventListener("click", event => {
    event.stopPropagation();
    visuals.toggle();
    syncHudButton(button);
  });
  (html.querySelector(".col.right") ?? html).append(button);
}

function refreshHud() {
  const hud = canvas?.hud?.token;
  if (hud?.rendered) hud.render();
}

function refreshGraphics() {
  visuals.refreshAll();
  refreshHud();
}

function registerVisualHooks() {
  Hooks.on("renderTokenHUD", renderAuraButton);
  Hooks.on("canvasReady", () => {
    visuals.syncCombat();
    visuals.refreshAll();
  });
  Hooks.on("canvasTearDown", () => visuals.clear());
  for (const hook of ["drawToken", "refreshToken"]) Hooks.on(hook, token => visuals.queue(token));
  Hooks.on("destroyToken", token => visuals.remove(token.id));
  Hooks.on("updateToken", token => visuals.queue(token.object));
  Hooks.on("sightRefresh", () => visuals.refreshSight());

  const refreshActor = actor => {
    visuals.refreshActor(actor);
    if (actor && canvas?.hud?.token?.object?.actor === actor) refreshHud();
  };
  Hooks.on("updateActor", refreshActor);
  for (const operation of ["create", "update", "delete"]) {
    Hooks.on(`${operation}Item`, item => refreshActor(item.actor));
    Hooks.on(`${operation}ActiveEffect`, effect => {
      const parent = effect.parent;
      refreshActor(parent?.documentName === "Actor" ? parent : parent?.actor);
    });
  }

  Hooks.on("updateScene", (scene, changes) => {
    if (scene !== canvas.scene || !changes.grid) return;
    visuals.clear();
    visuals.refreshAll();
  });
  for (const hook of ["createCombat", "updateCombat", "deleteCombat"]) {
    Hooks.on(hook, () => {
      visuals.syncCombat();
      refreshHud();
    });
  }
}

Hooks.once("init", () => {
  game.settings.register(MODULE, "auras", {
    name: "DLA.Settings.Auras.Name",
    hint: "DLA.Settings.Auras.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
    onChange: () => {
      refreshGraphics();
      saveSheets.queue();
    }
  });
  game.settings.register(MODULE, "auraGraphics", {
    name: "DLA.Settings.Graphics.Name",
    hint: "DLA.Settings.Graphics.Hint",
    scope: "client",
    config: true,
    type: String,
    choices: Object.fromEntries(["off", "low", "medium", "high"].map(key => [key, `DLA.Settings.Graphics.${key}`])),
    default: "medium",
    onChange: refreshGraphics
  });

  game.settings.register(MODULE, "paladinOptions", {
    name: "DLA.Paladin.OptionSetting",
    hint: "DLA.Paladin.OptionHint",
    scope: "world",
    config: false,
    type: Boolean,
    default: true
  });

  game.settings.register(MODULE, "autoWeaponDamage", {
    name: "DLA.Settings.WeaponDamage.Name",
    hint: "DLA.Settings.WeaponDamage.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: true
  });

  if (game.system.id !== "dnd5e") return;
  registerContentLanguage();
  registerSources(supported);
  registerClasses(supported);
  registerPassiveCleanup(supported);
  registerWorkflowRuntime(supported);
  registerWorkflowStudio();
  registerRuleSettings(() => {
    refreshGraphics();
    saveSheets.queue();
  });
  registerEffectProfiles();
  registerChatModeCompatibility();
  Hooks.on("dnd5e.preRollSavingThrowV2", (config, _dialog, message) => {
    if (!enabled()) return;
    const scene = sceneForSpeaker(message?.data?.speaker);
    applySavingThrowAuras(AURAS, config, message, scene, CONST.TOKEN_DISPOSITIONS);
  });
  registerVisualHooks();
  registerActivityVisuals();
  saveSheets.register(Hooks);
  registerFeats(supported);
  registerSpecies(supported);
  registerPaladinHooks(supported);
  registerBarbarian(supported, waitForAttack);
  registerMonk(supported, waitForAttack);
  registerCastingRequirements(supported);
  registerTurnActions(supported);
  registerOrigins(supported);
  registerWeaponCombat(() => supported() && automationEnabled("weapons"));
  registerVampireHooks(() => supported() && automationEnabled("vampire"), waitForAttack);
  registerAppearanceHooks();
  registerGearDetails();
});

Hooks.once("ready", () => {
  const installed = game.modules.get(MODULE);
  installed.api = {
    diagnostics: () => ({
      activeOtherModules: [...game.modules.values()].filter(module => module.active && module.id !== MODULE)
        .map(module => module.id),
      foundry: game.version,
      isGM: game.user.isGM,
      language: game.i18n.lang,
      contentLanguage: contentLanguage(),
      module: installed.version,
      rulesVersion: rulesVersion(),
      system: game.system.id,
      systemVersion: game.system.version,
      aurasEnabled: enabled(),
      requirementMode: requirementMode(),
      auraGraphics: quality()
    })
  };
  if (supported()) {
    visuals.syncCombat();
    visuals.refreshAll();
  } else {
    ui.notifications.warn(tr("UnsupportedRules"));
  }
  console.info(`${MODULE} | ready`);
});
