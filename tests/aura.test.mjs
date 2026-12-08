import assert from "node:assert/strict";
import { test } from "node:test";

import { auraOfProtection } from "../scripts/aura-of-protection.mjs";
import { resolveAura } from "../scripts/aura-engine.mjs";
import { auraFootprint, measureWithin, toSceneDistance } from "../scripts/geometry.mjs";
import { applySavingThrowAuras, areAllies, resolveRollToken, savingThrowAuraBonus } from "../scripts/saving-throws.mjs";
import { savingThrowModifier } from "../scripts/save-sheet-display.mjs";
import { nextVisibility } from "../scripts/aura-visuals.mjs";

const DISPOSITIONS = { FRIENDLY: 1, NEUTRAL: 0, HOSTILE: -1 };
const TERM = "@dlaAuraOfProtection";
let sequence = 0;

function actor({ level, mod = 3, rules = "2014", feat = true } = {}) {
  const uuid = `Actor.${++sequence}`;
  return {
    uuid,
    itemTypes: {
      feat: feat ? [{ name: "Translated item", system: { identifier: "aura-of-protection", source: { rules } } }] : []
    },
    classes: level ? { paladin: { system: { levels: level, source: { rules } } } } : {},
    statuses: new Set(),
    system: { abilities: { cha: { mod } }, details: { level: 20 } }
  };
}

function squareGrid({ diagonal = "equidistant", units = "ft", distance = 5, isGridless = false } = {}) {
  return {
    units, distance, isGridless, size: 100,
    getCenterPoint: ({ i, j }) => ({ x: j * 100 + 50, y: i * 100 + 50 }),
    getOffset: ({ x, y }) => ({ i: Math.floor(y / 100), j: Math.floor(x / 100) }),
    getOffsetRange: ({ x, y, width, height }) =>
      [Math.floor(y / 100), Math.floor(x / 100), Math.ceil((y + height) / 100), Math.ceil((x + width) / 100)],
    getVertices: ({ i, j }) => [
      { x: j * 100, y: i * 100 }, { x: (j + 1) * 100, y: i * 100 },
      { x: (j + 1) * 100, y: (i + 1) * 100 }, { x: j * 100, y: (i + 1) * 100 }
    ],
    measurePath([a, b]) {
      const steps = [Math.abs(a.x - b.x) / 100, Math.abs(a.y - b.y) / 100,
        Math.abs(a.elevation - b.elevation) / distance].sort((a, b) => b - a);
      if (isGridless) return { distance: Math.hypot(...steps) * distance };
      const [major, minor, vertical] = steps;
      return { distance: (major + (diagonal === "approximate" ? Math.floor((minor + vertical) / 2) : 0)) * distance };
    }
  };
}

function scene(grid = squareGrid()) {
  const tokens = [];
  tokens.get = id => tokens.find(token => token.id === id);
  return { id: `Scene${++sequence}`, grid, tokens };
}

function token(parent, owner, {
  col = 0, row = 0, width = 1, height = 1, elevation = 0, disposition = DISPOSITIONS.FRIENDLY, linked = true
} = {}) {
  const doc = {
    id: `Token${++sequence}`, parent, actor: owner, actorLink: linked,
    x: col * 100, y: row * 100, width, height, elevation, disposition,
    getSize: () => ({ width: width * 100, height: height * 100 }),
    getCenterPoint: () => ({ x: (col + width / 2) * 100, y: (row + height / 2) * 100 }),
    getOccupiedGridSpaceOffsets: () => Array.from({ length: width * height }, (_, n) =>
      ({ i: row + Math.floor(n / width), j: col + n % width, k: 0 }))
  };
  parent.tokens.push(doc);
  return doc;
}

const bonus = (owner, target) => resolveAura(auraOfProtection, owner, target,
  (a, b) => areAllies(a, b, DISPOSITIONS));

test("uses paladin class level, requires the Legacy feature and ignores item names", () => {
  assert.equal(auraOfProtection.read(actor({ level: 5 })), null);
  assert.equal(auraOfProtection.read(actor({ level: 6, feat: false })), null);
  assert.equal(auraOfProtection.read(actor({ level: 18, rules: "2024" })), null);
  assert.deepEqual(auraOfProtection.read(actor({ level: 6 })), { radiusFeet: 10, bonus: 3 });
  assert.deepEqual(auraOfProtection.read(actor({ level: 18, mod: 5 })), { radiusFeet: 30, bonus: 5 });

  const imported = actor({ level: 6 });
  const feature = imported.itemTypes.feat[0];
  feature._stats = { compendiumSource: "Compendium.another-package.features.Item.custom" };
  assert.equal(auraOfProtection.read(imported).bonus, 3);
  feature.system.source.rules = "2024";
  assert.equal(auraOfProtection.read(imported), null);
  feature.system.source.rules = "2014";
  feature.system.identifier = "unrelated-feature";
  assert.equal(auraOfProtection.read(imported), null);
});

test("applies the natural self bonus, the minimum, and consciousness without conflating statuses", () => {
  const paladin = actor({ level: 6, mod: -1 });
  assert.equal(bonus(paladin, null), 1);
  paladin.system.abilities.cha.mod = 4;
  assert.equal(bonus(paladin, null), 4);
  paladin.statuses.add("incapacitated");
  assert.equal(bonus(paladin, null), 4);
  paladin.statuses.add("unconscious");
  assert.equal(bonus(paladin, null), 0);
  paladin.statuses.delete("unconscious");
  assert.equal(bonus(paladin, null), 4);
  paladin.statuses.add("dead");
  assert.equal(bonus(paladin, null), 0);
});

test("chooses the strongest friendly source and follows movement, disposition, status and deletion", () => {
  const world = scene();
  const first = token(world, actor({ level: 6 }), { col: 2 });
  const second = token(world, actor({ level: 18, mod: 5 }), { col: 6 });
  const ally = token(world, actor());
  const enemy = token(world, actor(), { disposition: DISPOSITIONS.HOSTILE });
  const neutral = token(world, actor(), { disposition: DISPOSITIONS.NEUTRAL });
  assert.equal(bonus(ally.actor, ally), 5);
  assert.equal(bonus(first.actor, first), 5);
  assert.equal(bonus(enemy.actor, enemy), 0);
  assert.equal(bonus(neutral.actor, neutral), 0);

  second.actor.statuses.add("unconscious");
  assert.equal(bonus(ally.actor, ally), 3);
  second.actor.statuses.clear();
  assert.equal(bonus(ally.actor, ally), 5);
  second.actor.classes.paladin.system.levels = 17;
  assert.equal(bonus(ally.actor, ally), 3);
  world.tokens.splice(world.tokens.indexOf(first), 1);
  assert.equal(bonus(ally.actor, ally), 0);
  const moved = token(world, ally.actor, { col: 4 });
  assert.equal(bonus(ally.actor, moved), 5);
  second.disposition = DISPOSITIONS.HOSTILE;
  assert.equal(bonus(ally.actor, moved), 0);
  assert.equal(bonus(ally.actor, token(scene(), ally.actor)), 0);
});

test("measures nearest occupied cell, diagonal settings, elevation and exact radius", () => {
  const world = scene(squareGrid({ diagonal: "approximate" }));
  const source = token(world, actor(), { width: 2, height: 2 });
  const edge = token(world, actor(), { col: 3 });
  const diagonal = token(world, actor(), { col: 3, row: 3 });
  const above = token(world, actor(), { col: 1, elevation: 11 });
  assert.equal(measureWithin(source, edge, 10), true);
  assert.equal(measureWithin(source, diagonal, 10), false);
  assert.equal(measureWithin(source, above, 10), false);
  const footprint = auraFootprint(source, 10);
  assert.ok(footprint.polygons.some(poly => poly[0].x === 300 && poly[0].y === 0));
  assert.ok(!footprint.polygons.some(poly => poly[0].x === 300 && poly[0].y === 300));
});

test("uses the D&D metric scale and the nearest gridless bases", () => {
  assert.equal(toSceneDistance({ units: " м. " }, 30), 9);
  const metric = scene(squareGrid({ units: "m", distance: 1.5 }));
  assert.equal(measureWithin(token(metric, actor()), token(metric, actor(), { col: 2 }), 10), true);
  assert.equal(measureWithin(token(metric, actor()), token(metric, actor(), { col: 3 }), 10), false);
  const noGrid = scene(squareGrid({ isGridless: true }));
  const source = token(noGrid, actor(), { width: 2 });
  assert.equal(measureWithin(source, token(noGrid, actor(), { col: 4 }), 10), true);
  assert.equal(measureWithin(source, token(noGrid, actor(), { col: 4, elevation: 1 }), 10), false);
  assert.deepEqual(auraFootprint(source, 10), {
    bounds: { x: -200, y: -200, width: 600, height: 500 }, cornerRadius: 200
  });
});

test("selects an explicit matching speaker and does not guess among linked copies", () => {
  const world = scene();
  const recipient = actor();
  const other = token(world, actor());
  const first = token(world, recipient);
  assert.equal(resolveRollToken(recipient, { scene: world.id, token: other.id }, world), first);
  const second = token(world, recipient, { col: 7 });
  assert.equal(resolveRollToken(recipient, {}, world), null);
  assert.equal(resolveRollToken(recipient, { scene: world.id, token: second.id }, world), second);
  assert.equal(resolveRollToken(recipient, { scene: "another-scene", token: second.id }, world), null);

  const synthetic = actor();
  synthetic.isToken = true;
  synthetic.token = token(scene(), synthetic, { linked: false });
  assert.equal(resolveRollToken(synthetic, {}, world), synthetic.token);
});

test("adds one separate native roll term without replacing existing save bonuses", () => {
  const world = scene();
  const source = token(world, actor({ level: 6 }));
  const target = token(world, actor(), { col: 2 });
  const message = { data: { speaker: { scene: world.id, token: target.id } } };
  for (const saveType of ["ability", "concentration", "death"]) {
    const config = {
      subject: target.actor, saveType,
      rolls: [{ parts: ["@mod", "@bonus"], data: { mod: 2, bonus: 1 } }, { parts: [], data: {} }]
    };
    const apply = () => applySavingThrowAuras([auraOfProtection], config, message, world, DISPOSITIONS);
    apply();
    apply();
    assert.deepEqual(config.rolls, [
      { parts: ["@mod", "@bonus", TERM], data: { mod: 2, bonus: 1, dlaAuraOfProtection: 3 } },
      { parts: [TERM], data: { dlaAuraOfProtection: 3 } }
    ]);
    source.actor.statuses.add("unconscious");
    apply();
    assert.deepEqual(config.rolls, [
      { parts: ["@mod", "@bonus"], data: { mod: 2, bonus: 1 } },
      { parts: [], data: {} }
    ]);
    source.actor.statuses.clear();
  }
});

test("retains the manual visual choice until the next combat transition", () => {
  const hiddenInCombat = { combat: true, override: false };
  assert.equal(nextVisibility(hiddenInCombat, true), hiddenInCombat);
  assert.deepEqual(nextVisibility(hiddenInCombat, false), { combat: false, override: null });
  const shownOutsideCombat = { combat: false, override: true };
  assert.equal(nextVisibility(shownOutsideCombat, false), shownOutsideCombat);
  assert.deepEqual(nextVisibility(shownOutsideCombat, true), { combat: true, override: null });
});

test("the sheet and native roll use the same token-dependent aura bonus", () => {
  const world = scene();
  token(world, actor({ level: 6 }));
  const recipient = actor();
  recipient.system.abilities.wis = { save: { value: 2 } };
  recipient.system.attributes = { concentration: { save: 4 } };
  const inRange = token(world, recipient, { col: 2 });
  const outside = token(world, recipient, { col: 3 });

  for (const [location, expected] of [[inRange, 3], [outside, 0]]) {
    const speaker = { scene: world.id, token: location.id };
    const aura = savingThrowAuraBonus(auraOfProtection, recipient, speaker, world, DISPOSITIONS);
    const config = { subject: recipient, rolls: [{ parts: [], data: {} }] };
    applySavingThrowAuras([auraOfProtection], config, { data: { speaker } }, world, DISPOSITIONS);
    assert.equal(aura, expected);
    assert.equal(config.rolls[0].data.dlaAuraOfProtection ?? 0, expected);
    assert.equal(savingThrowModifier(recipient, "wis") + aura, 2 + expected);
    assert.equal(savingThrowModifier(recipient, "concentration") + aura, 4 + expected);
    assert.equal(recipient.system.abilities.wis.save.value, 2);
  }
});
