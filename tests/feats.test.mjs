import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { test } from "node:test";
import { adeptDice } from "../scripts/feats/combat.mjs";
import { elements, issues, metamagic } from "../scripts/feats/data.mjs";
import { invocationOptions, invocations } from "../scripts/feats/invocations.mjs";

const module = "dnd-2014-automation";
const source = new URL("../packs/_source/feats-2014/", import.meta.url);

test("the 2014 feat pack contains the complete 105-printed-feat index with an original source and artwork", async () => {
  const docs = await Promise.all((await readdir(source)).filter(file => file.endsWith(".json"))
    .map(async file => JSON.parse(await readFile(new URL(file, source), "utf8"))));
  const feats = docs.filter(doc => doc.type === "feat");
  assert.equal(feats.length, 105);
  assert.equal(new Set(feats.map(doc => doc._id)).size, 105);
  const byBook = {};
  for (const { system, img, flags } of feats) {
    assert.equal(system.type.value, "feat");
    assert.equal(system.source.rules, "2014");
    assert.ok(img.startsWith(`modules/${module}/assets/`));
    assert.match(flags[module].contentLocale.description, /[а-яё]/i);
    assert.ok(flags[module].featRules.source.startsWith("https://dnd.su/feats/"));
    byBook[system.source.book] = (byBook[system.source.book] ?? 0) + 1;
  }
  assert.deepEqual(byBook, { PHB: 42, XGE: 15, TCE: 15, SDQ: 9, BPGG: 8, PAM: 7, FTD: 3, ERLW: 2,
    SCC: 2, SCAG: 1, BMT: 1 });
});

test("Elemental Adept preserves flats and already modified terms, and permits different selections", () => {
  assert.equal(adeptDice("2d8 + max(1d6, 2) + 1 + @modifier", "min2"), "2d8min2 + max(1d6min2, 2) + 1 + @modifier");
  assert.equal(adeptDice("1d6ro1 + 1", "min2"), "1d6ro1 + 1");
  const mock = element => ({ system: { identifier: "elemental-adept" }, type: "feat", getFlag: (_scope, key) =>
    key === "featSelection" ? { element } : { prerequisites: ["spell"] } });
  const actor = { items: [], itemTypes: { feat: [mock("fire")], spell: [{}] }, classes: {} };
  assert.equal(issues(actor, mock()), null);
  actor.itemTypes.feat = elements.map(mock);
  assert.equal(issues(actor, mock()), "duplicate");
});

test("invocations enforce class, pact and level prerequisites before presenting choices", () => {
  const item = name => ({ system: { identifier: name } });
  const actor = { classes: {}, items: [item("eldritch-blast"), item("pact-of-the-chain")] };
  const forActor = () => invocationOptions(actor, { id: "test" }).map(([key]) => key);
  const eligible = forActor();
  assert.ok(eligible.includes("devils-sight"));
  assert.ok(eligible.includes("eldritch-mind"));
  assert.ok(!eligible.includes("agonizing-blast"));
  assert.ok(!eligible.includes("chains-of-carceri"));
  actor.classes.warlock = { system: { levels: 15 } };
  assert.ok(forActor().includes("agonizing-blast"));
  assert.ok(forActor().includes("chains-of-carceri"));
  assert.ok(!forActor().includes("eldritch-smite"));
  assert.ok(Object.keys(invocations).length >= 50);
});

test("Metamagic Adept exposes both the original and the two Tasha options", () => {
  assert.equal(Object.keys(metamagic).length, 10);
  assert.equal(metamagic.seeking[2], 2);
  assert.equal(metamagic.transmuted[2], 1);
});

test("Piercer adds one native critical bonus die and preserves the original weapon formula", async () => {
  const { damageRerolls } = await import("../scripts/feats/advanced-combat.mjs");
  const piercer = { system: { identifier: "piercer" }, getFlag: (_scope, key) => key === "featRules" ? {} : undefined };
  const actor = { itemTypes: { feat: [piercer] } };
  const item = { id: "spear", type: "weapon" };
  const base = { base: true, parts: ["1d8", "@mod"], options: { type: "piercing", critical: { bonusDice: 1 } } };
  const radiant = { base: false, parts: ["2d8"], options: { type: "radiant" } };
  damageRerolls({ subject: { actor, item }, rolls: [base, radiant] });
  assert.deepEqual(base.parts, ["1d8", "@mod"]);
  assert.equal(base.options.critical.bonusDice, 2);
  assert.equal(radiant.options.critical, undefined);
});
