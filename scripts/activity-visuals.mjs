import { MODULE } from "./paladin/rules.mjs";
import { readDocument } from "./paladin/foundry.mjs";

const SCHOOLS = { abj: 0x75bffc, con: 0xbecafd, div: 0xffd77b, enc: 0xf698ba,
  evo: 0xff8b52, ill: 0xa2e9db, nec: 0xc28bff, trs: 0x97e790 };
const COLORS = { healing: 0x8cf5b3, radiant: 0xffd67e, fire: 0xff8238, necrotic: 0xae77d6, force: 0xada0ff };
const effects = new Set();

function active() {
  return globalThis.canvas?.ready && !!canvas.interface && !!globalThis.PIXI
    && game.settings.get(MODULE, "activityVisuals") && !globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

function visible(token) {
  return token?.parent === canvas.scene && !token.hidden && token.object?.visible !== false;
}

function point(token) {
  const size = token.getSize();
  return { ...token.getCenterPoint(), scale: Math.min(Math.max(size.width, size.height) / 2, canvas.grid.size) };
}

function drawGlow(graphics, position, p, color, shape) {
  const { x, y, scale } = position;
  const opacity = 1 - p;
  const radius = scale * (0.25 + 0.9 * p);
  if (shape === "ward") {
    graphics.lineStyle(3, color, opacity).drawCircle(x, y, radius);
    graphics.lineStyle(1, color, opacity * 0.6).drawCircle(x, y, radius * 0.82);
  } else {
    graphics.lineStyle(2, color, opacity).drawEllipse(x, y + scale * 0.42, radius, radius * 0.4);
    graphics.lineStyle(0).beginFill(color, 0.1 * opacity).drawCircle(x, y, radius).endFill();
  }
  graphics.lineStyle(0).beginFill(color, opacity);
  for (let i = 0; i < 9; i++) {
    const angle = i * Math.PI * 2 / 9 + p * (shape === "healing" ? -1 : 1);
    const offset = shape === "healing" ? scale * p * 0.45 : 0;
    graphics.drawCircle(x + Math.cos(angle) * radius, y + Math.sin(angle) * radius * 0.64 - offset,
      Math.max(0.7, (i % 3 + 2) * opacity));
  }
  graphics.endFill();
}

function drawProjectile(graphics, source, target, progress, color) {
  const x = source.x + (target.x - source.x) * progress;
  const y = source.y + (target.y - source.y) * progress;
  const t = Math.max(0, progress - 0.16);
  graphics.lineStyle(4, color, 0.7)
    .moveTo(source.x + (target.x - source.x) * t, source.y + (target.y - source.y) * t)
    .lineTo(x, y);
  graphics.lineStyle(0).beginFill(color, 0.9).drawCircle(x, y, 4).endFill();
}

function play(source, targets, { color, shape, projectile }) {
  if (!active()) return;
  const from = visible(source) ? point(source) : null;
  const positions = targets.filter(visible).map(point);
  if (!positions.length && from) positions.push(from);
  if (!positions.length) return;
  const graphics = new PIXI.Graphics();
  graphics.eventMode = "none";
  canvas.interface.addChild(graphics);
  effects.add(graphics);
  const started = performance.now();
  function frame(now) {
    if (!effects.has(graphics)) return;
    if (!active() || now - started >= 780) {
      effects.delete(graphics);
      graphics.destroy();
      return;
    }
    const progress = (now - started) / 780;
    graphics.clear();
    for (const target of positions) {
      if (projectile && from && progress < 0.4) drawProjectile(graphics, from, target, progress / 0.4, color);
      else drawGlow(graphics, target, projectile ? Math.max(0, (progress - 0.4) / 0.6) : progress, color, shape);
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

function visualize(message) {
  if (!active() || !message.isContentVisible) return;
  const cue = message.getFlag(MODULE, "activityVisual");
  const source = message.getAssociatedToken?.();
  if (cue) {
    const target = readDocument(cue.target);
    play(source, target ? [target] : [], { color: COLORS[cue.kind] ?? COLORS.radiant, shape: cue.kind });
    return;
  }
  if (!["usage", "damage", "healing"].includes(message.type)) return;
  const item = message.getAssociatedItem?.();
  const smite = message.getFlag(MODULE, "smiteReceipt") || message.getFlag(MODULE, "spellSmiteReceipt");
  if (item?.type !== "spell" && !smite) return;
  if (message.type === "damage" && !smite && message.getOriginatingMessage?.()) return;
  const school = item?.system.school;
  const heal = message.type === "healing" || message.getAssociatedActivity?.()?.type === "heal";
  const type = message.rolls?.[0]?.options?.type;
  const color = smite ? COLORS[smite.pending?.spell === "searing-smite" ? "fire" : "radiant"]
    : heal ? COLORS.healing : COLORS[type] ?? SCHOOLS[school] ?? COLORS.radiant;
  const shape = heal ? "healing" : school === "abj" ? "ward" : "burst";
  const targets = [...(message.system.targets ?? [])].map(target => readDocument(target.token)).filter(Boolean);
  play(source, targets, { color, shape, projectile: !smite && !heal && ["evo", "nec"].includes(school) && targets.length > 0 });
}

export function registerActivityVisuals() {
  game.settings.register(MODULE, "activityVisuals", {
    name: "DLA.Settings.ActivityVisuals.Name", hint: "DLA.Settings.ActivityVisuals.Hint",
    config: true, scope: "client", type: Boolean, default: true
  });
  Hooks.on("createChatMessage", visualize);
  Hooks.on("createActiveEffect", effect => {
    if (!active()) return;
    const rage = effect.getFlag(MODULE, "barbarianRage");
    if (!(rage || effect.getFlag(MODULE, "oath") || effect.getFlag(MODULE, "paladinPower"))) return;
    const tokens = (effect.parent?.getActiveTokens?.() ?? []).map(token => token.document);
    if (tokens.length) play(null, tokens, { color: rage ? COLORS.fire : COLORS.radiant, shape: rage ? "burst" : "ward" });
  });
  Hooks.on("combatTurnChange", (combat, previous, current) => {
    if (!active() || !current?.round || previous?.round === current.round && previous?.combatantId === current.combatantId) return;
    const token = combat.combatants.get(current.combatantId)?.token;
    if (token?.actor?.itemTypes?.feat?.some(item => item.system.identifier?.startsWith("aura-of-"))) {
      play(null, [token], { color: COLORS.radiant, shape: "ward" });
    }
  });
  Hooks.on("canvasTearDown", () => {
    for (const graphics of effects) graphics.destroy();
    effects.clear();
  });
}
