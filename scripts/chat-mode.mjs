const LEGACY_MODES = new Map([
  ["publicroll", "public"],
  ["gmroll", "gm"],
  ["blindroll", "blind"],
  ["selfroll", "self"]
]);

function supports(mode, modes) {
  return typeof mode === "string" && Object.hasOwn(modes, mode);
}

function normalize(mode, modes) {
  if (supports(mode, modes)) return mode;
  const legacy = LEGACY_MODES.get(mode);
  return supports(legacy, modes) ? legacy : "self";
}

export function inheritedRollMode(message) {
  if (message.blind) return "blind";
  if (message.whisper?.length === 1 && message.whisper[0] === message.author?.id) return "self";
  return message.whisper?.length ? "gm" : "public";
}

function normalizeRollConfig(message) {
  const modes = CONFIG.ChatMessage.modes;
  const current = game.settings.get("core", "messageMode");
  const requested = message.rollMode;
  if (requested && requested !== "roll") {
    message.rollMode = normalize(requested, modes);
  } else if (requested === "roll" || !supports(current, modes)) {
    message.rollMode = normalize(current, modes);
  }
}

export function registerChatModeCompatibility() {
  Hooks.on("dnd5e.preCreateUsageMessage", (_activity, message) => normalizeRollConfig(message));
  Hooks.on("dnd5e.preRoll", (_config, _dialog, message) => normalizeRollConfig(message));

  Hooks.once("ready", () => {
    const current = game.settings.get("core", "messageMode");
    const modes = globalThis.CONFIG?.ChatMessage?.modes;
    if (!modes || supports(current, modes)) return;
    const mode = normalize(current, modes);
    void game.settings.set("core", "messageMode", mode).catch(error => {
      Hooks.onError("dnd-2014-automation", error, { log: "error" });
    });
  });
}
