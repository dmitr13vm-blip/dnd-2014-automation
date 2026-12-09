import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";

import { localizeDocument } from "../scripts/content-language.mjs";
import { content } from "../scripts/generated/content.mjs";

const moduleId = "dnd-2014-automation";

test("the content of all manifest compendiums has both languages and a rulebook source", async () => {
  const manifest = JSON.parse(await readFile(new URL("../module.json", import.meta.url), "utf8"));
  const valid = new Set(Object.keys(manifest.flags.dnd5e.sourceBooks));
  const entries = Object.values(content).flatMap(Object.values);
  for (const entry of entries.flatMap(entry => [entry, ...Object.values(entry.items ?? {})])) {
    assert.ok(valid.has(entry.source.book), entry.key);
    assert.ok(entry.names.en && entry.descriptions.en, entry.key);
    assert.match(entry.names.ru, /[а-яё]/i, entry.key);
    assert.match(entry.descriptions.ru, /[а-яё]/i, entry.key);
  }
  assert.deepEqual(Object.keys(content), manifest.packs.map(pack => pack.name));
});

test("an imported module weapon localizes without altering its saved name, description, or source", () => {
  const id = "DlaGearWpn000022";
  const entry = content["equipment-2014"][id];
  const activityId = Object.keys(entry.activities)[0];
  const activity = { id: activityId, name: "Attack", _source: { name: "" } };
  const doc = {
    _stats: { compendiumSource: `Compendium.${moduleId}.equipment-2014.Item.${id}` },
    _source: { name: entry.previous.name, system: { description: { value: entry.descriptions.en } } },
    system: { description: {}, source: { book: "SRD 5.1", label: "SRD 5.1" }, activities: [activity] }
  };
  localizeDocument(doc, "ru");
  assert.equal(doc.name, "Длинный меч");
  assert.equal(doc.system.description.value, entry.descriptions.ru);
  assert.equal(doc.system.source.book, "PHB");
  assert.equal(activity.name, "Атака");
  assert.equal(doc._source.name, "Longsword · Длинный меч");
  assert.equal(doc._source.system.description.value, entry.descriptions.en);
  localizeDocument(doc, "en");
  assert.equal(doc.name, "Longsword");
  assert.equal(activity.name, "Attack");

  doc._source.name = "My family's sword";
  doc._source.system.description.value = "<p>A personal inscription.</p>";
  doc.system.description.value = doc._source.system.description.value;
  localizeDocument(doc, "ru");
  assert.equal(doc.name, doc._source.name);
  assert.equal(doc.system.description.value, doc._source.system.description.value);
});
