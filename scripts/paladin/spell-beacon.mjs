function giveAdvantage(config) {
  for (const roll of config.rolls ?? []) (roll.options ??= {}).advantage = true;
}

function maximumHealing(message) {
  let total = 0;
  let found = false;
  for (const roll of message?.rolls ?? []) {
    if (roll.options.type !== "healing") continue;
    total += roll.clone().evaluateSync({ maximize: true }).total;
    found = true;
  }
  return found ? total : undefined;
}

export function registerBeaconOfHope(supported, affected) {
  Hooks.on("dnd5e.preRollSavingThrowV2", config => {
    if (supported() && config.ability === "wis" && affected(config.subject)) giveAdvantage(config);
  });
  Hooks.on("dnd5e.preRollDeathSaveV2", config => {
    if (supported() && affected(config.subject)) giveAdvantage(config);
  });
  Hooks.on("dnd5e.preCalculateDamage", (actor, parts, options) => {
    if (!supported() || !affected(actor)) return;
    const healing = parts.filter(part => part.type === "healing");
    if (healing.length !== 1) return;
    const max = maximumHealing(options.originatingMessage);
    if (Number.isFinite(max)) healing[0].value = max;
  });
}
