import { auraFootprint } from "./geometry.mjs";

const FRAME = 1000 / 30;

export function nextVisibility(previous, combat) {
  return previous.combat === combat ? previous : { combat, override: null };
}

function drawFootprint(graphics, footprint, color, quality) {
  graphics.clear();
  graphics.lineStyle(2, color, 0.88);
  graphics.beginFill(color, quality === "low" ? 0 : 0.16);
  if (footprint.bounds) {
    const { x, y, width, height } = footprint.bounds;
    graphics.drawRoundedRect(x, y, width, height, footprint.cornerRadius);
  } else {
    graphics.lineStyle(0);
    const boundary = new Map();
    for (const polygon of footprint.polygons) {
      graphics.drawPolygon(polygon.flatMap(point => [point.x, point.y]));
      for (let i = 0; i < polygon.length; i++) {
        const a = polygon[i];
        const b = polygon[(i + 1) % polygon.length];
        const key = [a, b].map(({ x, y }) => `${x.toFixed(3)},${y.toFixed(3)}`).sort().join("/");
        if (!boundary.delete(key)) boundary.set(key, [a, b]);
      }
    }
    graphics.endFill().lineStyle(2, color, 0.88);
    for (const [a, b] of boundary.values()) graphics.moveTo(a.x, a.y).lineTo(b.x, b.y);
  }
  graphics.endFill();
}

function drawParticles(graphics, token, color, time) {
  graphics.clear().beginFill(color, 0.7);
  const { x, y } = token.document.getCenterPoint();
  const spread = token.document.parent.grid.size * 0.6;
  for (let i = 0; i < 8; i++) {
    const angle = (i * Math.PI) / 4 + time / 3200;
    const distance = spread * (0.65 + 0.35 * Math.sin(time / 650 + i));
    graphics.drawCircle(x + Math.cos(angle) * distance, y + Math.sin(angle) * distance, 1 + (i % 3));
  }
  graphics.endFill();
}

export class AuraVisuals {
  #entries = new Map();
  #pending = new Map();
  #frame;
  #timer;
  #root;
  #visibility = { combat: false, override: null };

  constructor({ auras, enabled, quality, combat }) {
    this.auras = auras;
    this.enabled = enabled;
    this.quality = quality;
    this.combat = combat;
  }

  get showing() {
    return this.enabled() && this.quality() !== "off"
      && (this.#visibility.override ?? this.#visibility.combat);
  }

  toggle() {
    this.#visibility = { ...this.#visibility, override: !this.showing };
    this.refreshAll();
  }

  syncCombat() {
    const next = nextVisibility(this.#visibility, this.combat());
    if (next === this.#visibility) return;
    this.#visibility = next;
    this.refreshAll();
  }

  refreshAll() {
    if (!canvas.ready) return;
    if (!this.showing) {
      this.clear();
      return;
    }
    for (const token of canvas.tokens.placeables) this.queue(token);
  }

  refreshActor(actor) {
    if (!actor || !canvas.ready || !this.showing) return;
    if (actor.isToken) {
      this.queue(actor.token?.object);
      return;
    }
    for (const token of actor.getActiveTokens()) this.queue(token);
  }

  queue(token) {
    if (!token || !this.showing || token.document.parent !== canvas.scene) return;
    this.#pending.set(token.id, token);
    this.#frame ??= requestAnimationFrame(() => {
      this.#frame = undefined;
      try {
        for (const token of this.#pending.values()) this.#refresh(token);
      } catch (error) {
        this.clear();
        console.warn("dnd-2014-automation | Aura visuals failed", error);
      } finally {
        this.#pending.clear();
      }
    });
  }

  remove(id) {
    this.#pending.delete(id);
    const entry = this.#entries.get(id);
    if (!entry) return;
    entry.container.destroy({ children: true });
    this.#entries.delete(id);
    this.#syncTimer();
  }

  refreshSight() {
    for (const entry of this.#entries.values()) entry.container.visible = this.#isVisible(entry.token);
  }

  clear() {
    if (this.#frame !== undefined) cancelAnimationFrame(this.#frame);
    this.#frame = undefined;
    this.#pending.clear();
    this.#entries.clear();
    this.#root?.destroy({ children: true });
    this.#root = undefined;
    this.#syncTimer();
  }

  #isVisible(token) {
    return (game.user.isGM || !token.document.hidden) && token.isVisible;
  }

  #refresh(token) {
    const { document } = token;
    if (token.destroyed || document.parent !== canvas.scene || !this.showing) return;

    const sources = this.auras.flatMap(definition => {
      const aura = definition.read(token.actor);
      return aura ? [{ definition, ...aura }] : [];
    });
    if (!sources.length) {
      this.remove(token.id);
      return;
    }

    const quality = this.quality();
    const key = JSON.stringify([
      quality, document.x, document.y, document.width, document.height, document.elevation,
      sources.map(({ definition, radiusFeet }) => [definition.id, radiusFeet])
    ]);
    let entry = this.#entries.get(token.id);
    if (entry?.key !== key) {
      this.remove(token.id);
      this.#root ??= canvas.interface.addChildAt(new PIXI.Container(), 0);
      this.#root.eventMode = "none";
      const container = this.#root.addChild(new PIXI.Container());
      const artwork = sources.map(({ definition, radiusFeet }) => {
        const footprint = container.addChild(new PIXI.Graphics());
        drawFootprint(footprint, auraFootprint(document, radiusFeet), definition.color, quality);
        const particles = quality === "high" ? container.addChild(new PIXI.Graphics()) : null;
        return { footprint, particles, color: definition.color };
      });
      entry = { container, token, key, artwork };
      this.#entries.set(token.id, entry);
      this.#syncTimer();
    }
    entry.container.visible = this.#isVisible(token);
    const drawn = token.getCenterPoint();
    const measured = document.getCenterPoint();
    entry.container.position.set(drawn.x - measured.x, drawn.y - measured.y);
  }

  #syncTimer() {
    const needsAnimation = this.#entries.size && ["medium", "high"].includes(this.quality());
    if (!needsAnimation && this.#timer !== undefined) {
      clearInterval(this.#timer);
      this.#timer = undefined;
    }
    if (needsAnimation && this.#timer === undefined) {
      this.#timer = setInterval(() => {
        const time = performance.now();
        for (const { token, container, artwork } of this.#entries.values()) {
          if (!container.visible) continue;
          for (const { footprint, particles, color } of artwork) {
            footprint.alpha = 0.84 + 0.16 * Math.sin(time / 550);
            if (particles) drawParticles(particles, token, color, time);
          }
        }
      }, FRAME);
    }
  }
}
