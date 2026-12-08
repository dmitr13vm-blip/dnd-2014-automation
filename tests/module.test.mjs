import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const root = new URL("../", import.meta.url);

test("manifest entry points exist and EN/RU cover the same UI keys", async () => {
  const manifest = JSON.parse(await readFile(new URL("module.json", root), "utf8"));
  assert.equal(manifest.id, "dnd-2014-automation");
  assert.equal(manifest.title, "D&D 2014 Automation");
  assert.deepEqual(manifest.relationships.systems.map(system => system.id), ["dnd5e"]);
  await Promise.all([...manifest.esmodules, ...manifest.styles].map(path => readFile(new URL(path, root))));

  const keys = (value, prefix = "") => typeof value === "string" ? [prefix] : Object.entries(value)
    .flatMap(([key, child]) => keys(child, `${prefix}.${key}`)).sort();
  const localeKeys = await Promise.all(manifest.languages.map(async ({ path }) =>
    keys(JSON.parse(await readFile(new URL(path, root), "utf8")))));
  assert.deepEqual(localeKeys[0], localeKeys[1]);
});

test("module registers the native save hook and applies it with graphics off only in enabled Legacy worlds", async () => {
  const callbacks = new Map();
  function add(name, callback) {
    callbacks.set(name, [...(callbacks.get(name) ?? []), callback]);
  }
  function call(name, ...args) {
    for (const callback of callbacks.get(name) ?? []) callback(...args);
  }
  const settings = new Map([["dnd5e.rulesVersion", "legacy"]]);
  const moduleId = "dnd-2014-automation";
  const installed = { id: moduleId, active: true, version: "0.0.3" };
  class Document {
    prepareDerivedData() {}
  }
  const globals = {
    CONFIG: Object.fromEntries(["Actor", "Item", "Token"].map(type => [type, { documentClass: class extends Document {} }])),
    Hooks: {
      on: add,
      once: add
    },
    game: {
      system: { id: "dnd5e", version: "6.1.2" },
      version: "14.369",
      modules: new Map([[moduleId, installed]]),
      user: { isGM: false },
      i18n: { lang: "ru" },
      scenes: {},
      combats: {},
      settings: {
        register: (id, key, options) => settings.set(`${id}.${key}`, options.default),
        get: (id, key) => settings.get(`${id}.${key}`)
      }
    },
    canvas: { ready: false },
    CONST: { TOKEN_DISPOSITIONS: { FRIENDLY: 1, HOSTILE: -1 } }
  };

  Object.assign(globalThis, globals);
  try {
    await import("../scripts/main.mjs");
    call("init");
    settings.set(`${moduleId}.auraGraphics`, "off");
    call("ready");
    assert.equal(installed.api.diagnostics().auraGraphics, "off");

    const subject = {
      uuid: "Actor.paladin",
      statuses: new Set(),
      classes: { paladin: { system: { levels: 6, source: { rules: "2014" } } } },
      itemTypes: { feat: [{ system: { identifier: "aura-of-protection", source: { rules: "2014" } } }] },
      system: { abilities: { cha: { mod: 3 } } }
    };
    const cast = () => {
      const config = { subject, rolls: [{ parts: [], data: {} }] };
      call("dnd5e.preRollSavingThrowV2", config, {}, {});
      return config.rolls[0].parts;
    };

    assert.deepEqual(cast(), ["@dlaAuraOfProtection"]);
    settings.set(`${moduleId}.auras`, false);
    assert.deepEqual(cast(), []);
    settings.set(`${moduleId}.auras`, true);
    settings.set("dnd5e.rulesVersion", "modern");
    assert.deepEqual(cast(), []);
  } finally {
    for (const key of Object.keys(globals)) delete globalThis[key];
  }
});
