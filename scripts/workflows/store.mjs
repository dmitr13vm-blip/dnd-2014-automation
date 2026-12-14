import { normalizeProgram, STUDIO_SETTING, validUuid } from "./schema.mjs";

const MODULE = "dnd-2014-automation";
const EMPTY = Object.freeze({});
let rawLibrary;
let checkedPrograms = new Map();
let queued = Promise.resolve();

export function workflowLibrary() {
  const settings = globalThis.game?.settings;
  if (!settings?.settings?.has(`${MODULE}.${STUDIO_SETTING}`)) return EMPTY;
  return settings.get(MODULE, STUDIO_SETTING) ?? EMPTY;
}

function readProgram(uuid) {
  if (!validUuid(uuid)) return;
  const library = workflowLibrary();
  if (library !== rawLibrary) {
    rawLibrary = library;
    checkedPrograms = new Map();
  }
  if (!checkedPrograms.has(uuid)) {
    const row = library[uuid];
    checkedPrograms.set(uuid, row ? normalizeProgram(row).program : null);
  }
  return checkedPrograms.get(uuid);
}

export function abilityProgram(document) {
  if (document?.documentName !== "Item") return;
  return readProgram(document.uuid) ?? readProgram(document._stats?.compendiumSource);
}

export function isReplacing(program) {
  return program?.policy === "replace" && program.workflows.some(rule => rule.enabled && rule.steps.length);
}

export const hasReplacement = document => isReplacing(abilityProgram(document));

export function exactProgram(document) {
  return readProgram(document?.uuid);
}

export async function writeProgram(item, program) {
  if (!game.user.isGM || !item?.isOwner || !validUuid(item.uuid)) return;
  const checked = program === null ? { program, errors: [] } : normalizeProgram(program, value => globalThis.Roll?.validate(value) ?? true);
  if (checked.errors.length) return checked;
  const save = async () => {
    const next = { ...workflowLibrary() };
    if (program === null) delete next[item.uuid];
    else next[item.uuid] = checked.program;
    await game.settings.set(MODULE, STUDIO_SETTING, next);
    return checked;
  };
  const entry = queued.catch(() => {}).then(save);
  queued = entry;
  return entry;
}

export function rulesFor(actor, event, activity) {
  if (!actor || !Object.keys(workflowLibrary()).length) return [];
  return [...actor.items].flatMap(item =>
    (abilityProgram(item)?.workflows ?? []).filter(rule => rule.enabled && rule.event === event
      && (!rule.activity || rule.activity === activity?.id || rule.activity === activity?.uuid))
      .map(rule => ({ item, rule })));
}

export function registerWorkflowSetting(onChange) {
  game.settings.register(MODULE, STUDIO_SETTING, { scope: "world", config: false, type: Object, default: {}, onChange });
}
