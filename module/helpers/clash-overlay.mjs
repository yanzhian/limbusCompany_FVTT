import { LIMBUSCOMPANY as cfg } from "../config.mjs";
import {
  bandFrame,
  gapMs,
  retractMs,
  slideMs,
  paintBands,
  paintBadge,
  rollPulse,
  wingWidth,
} from "./clash-painter.mjs";

const sides = ["atk", "def"];
const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
const icons = "systems/limbusCompany_FVTT/assets/icons/";
let artwork;

function images(coins) {
  if (artwork) return artwork;
  const load = (src) => {
    const img = new Image();
    img.src = src;
    return img;
  };
  const sins = {};
  for (const key of cfg.SINS) {
    const name = key[0].toUpperCase() + key.slice(1);
    sins[key] = {
      color: cfg.SIN_COLORS[key],
      frame: load(icons + "Skill/" + name + "_lv2.webp"),
      symbol: load(icons + "Base_icon/" + name + "_icon.webp"),
    };
  }
  sins.neutral = { color: "#ae9676", frame: load(icons + "Skill/Normalsin.webp"), symbol: null };
  const categories = Object.fromEntries(
    Object.entries(cfg.CATEGORY_ICON_PATHS).map(([key, path]) => [key, { icon: load(path) }]),
  );
  const coinImages = { default: load(coins.default), unbreakable: load(coins.unbreakable) };
  return (artwork = { sins, categories, coinImages });
}

// Only broadcast IDs and display fields. Resolve the live token on each client so
// camera pans, zoom and knockback move the skill badge with its owner.
export function skillPanel(token, item, formula, fallback = {}) {
  const sys = item?.system ?? {};
  const die = String(formula || sys.diceFormula || "").match(/(-?)\s*(\d*)\s*d\s*(\d+)/i);
  return {
    scene: token?.document?.parent?.id,
    token: token?.id,
    name: item?.name || fallback.itemName || "技能",
    count: die ? Number(die[2] || 1) : 0,
    faces: Number(die?.[3]) || 0,
    negative: die?.[1] === "-",
    sin: sys.sinType || fallback.sinType || "neutral",
    category: sys.category || fallback.category || "slash",
  };
}

function position(row, i, w, h) {
  if (!row?.token) return { x: w * (i ? 0.7 : 0.3), y: h * 0.36, size: 90, fallback: true };
  const c = globalThis.canvas;
  if (!c?.ready || (row.scene && row.scene !== c.scene?.id)) return null;
  const tok = c.tokens?.get(row.token);
  if (!tok?.center || tok.visible === false || tok.isVisible === false) return null;
  const { x, y } = c.stage.worldTransform.apply(tok.center);
  return { x, y, size: (tok.h || c.grid.size) * c.stage.scale.y };
}

export function badgeSlot(point, other, row, side, w, h, damageReveal = 0) {
  const vertical = other && Math.abs(other.y - point.y) > Math.abs(other.x - point.x);
  const dir =
    other && (other.x !== point.x || other.y !== point.y)
      ? (vertical ? point.y < other.y : point.x < other.x)
        ? -1
        : 1
      : side === "atk"
        ? -1
        : 1;
  const span = wingWidth(row) + 55;
  const scale = Math.min(clamp(point.size / 225, 0.5, 1.05), w / (2 * (span + 60)), h / 580);
  const x = point.x + dir * (vertical ? point.size * 0.52 + 58 * scale : -damageReveal * 88 * scale);
  const y = point.y - (point.fallback ? 0 : vertical ? 20 * scale : point.size * 0.58 + 78 * scale);
  return {
    dir,
    scale,
    badgeX: clamp(x, (dir < 0 ? span : 62) * scale, w - (dir < 0 ? 62 : span) * scale),
    badgeY: clamp(y, 158 * scale, h - 121 * scale),
  };
}

// One overlay per chain. A retiring overlay owns its own canvas and cannot
// hide, cancel or clear the canvas created by the next exchange.
export class ClashOverlay {
  constructor(coinImages, breakMs) {
    this.art = images(coinImages);
    this.breakMs = breakMs;
    this.rows = {};
    this.flatOut = Infinity;
    this.cutAt = Infinity;
    this.end = Infinity;
    this.burstAt = Infinity;
    this.started = performance.now();
    this.el = document.createElement("canvas");
    this.el.className = "limbus-clash-overlay";
    this.el.setAttribute("aria-hidden", "true");
    this.g = this.el.getContext("2d");
    document.body.append(this.el);
    this.raf = requestAnimationFrame(this.draw);
  }

  setRow(side, panel, dice, reroll) {
    const old = this.rows[side];
    const data = panel || old || {};
    const count = clamp(Math.trunc(dice?.count || 0), 0, 12);
    const lost = clamp(Math.trunc(dice?.lost || 0), 0, count);
    const unbreakable = dice?.type === "unbreakable";
    const broken = unbreakable ? lost : 0;
    const row = {
      token: data.token,
      scene: data.scene,
      name: String(data.name || (side === "atk" ? "进攻" : "防守")).slice(0, 20),
      sin: Object.hasOwn(this.art.sins, data.sin) ? data.sin : "neutral",
      category: Object.hasOwn(this.art.categories, data.category) ? data.category : "slash",
      count: data.count ?? (data.faces ? 1 : 0),
      faces: Number(data.faces) || 0,
      negative: !!data.negative,
      diceType: unbreakable ? "unbreakable" : "default",
      ap: unbreakable ? count : count - lost,
      broken,
      value: 0,
      reroll,
      bumpAt: -Infinity,
      wonAt: Infinity,
      breakAt: Infinity,
    };
    this.rows[side] = row;
    return row;
  }

  retract() {
    if (!Number.isFinite(this.flatOut)) this.flatOut = performance.now() + retractMs;
  }

  damage(winner) {
    if (!Number.isFinite(this.cutAt)) {
      const now = performance.now();
      if (Object.keys(this.rows).length || Number.isFinite(this.flatOut)) this.retract();
      else this.flatOut = 0;
      this.cutAt = Math.max(now, this.flatOut + gapMs);
    }
    this.winner = winner;
    return Math.max(0, this.cutAt + slideMs - performance.now());
  }

  show(totals) {
    this.totals = totals;
    this.hitAt = Math.max(performance.now(), this.cutAt + slideMs);
  }

  breakCoin(row) {
    if (!row || row.ap <= row.broken) return false;
    this.burstAt = row.breakAt = performance.now();
    return true;
  }

  close() {
    const now = performance.now();
    if (!Number.isFinite(this.cutAt)) {
      this.retract();
      this.end = this.flatOut;
    } else this.end = now + slideMs;
    // rAF may be suspended in a background tab.
    this.cleanup = setTimeout(() => this.destroy(), Math.max(0, this.end - now) + 80);
  }

  destroy() {
    clearTimeout(this.cleanup);
    cancelAnimationFrame(this.raf);
    this.el.remove();
  }

  draw = (now) => {
    if (!this.el.isConnected || now >= this.end) return this.destroy();
    try {
      this.paint(now);
      this.raf = requestAnimationFrame(this.draw);
    } catch (err) {
      this.destroy();
      console.warn("TOTAL 绘制失败，继续结算", err);
    }
  };

  paint(now) {
    const { el, g, rows } = this;
    const w = el.clientWidth,
      h = el.clientHeight;
    if (!w || !h) return;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    if (el.width !== Math.round(w * dpr) || el.height !== Math.round(h * dpr)) {
      el.width = Math.round(w * dpr);
      el.height = Math.round(h * dpr);
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    g.clearRect(0, 0, w, h);
    const frame = bandFrame(now, this.flatOut, this.cutAt, this.end);
    const points = sides.map((side, i) => position(rows[side], i, w, h));
    for (const [i, side] of sides.entries()) {
      const row = rows[side],
        point = points[i];
      if (!row || !point || (frame.band === "damage" && side !== this.winner)) continue;
      if (point.x < 0 || point.y < 0 || point.x > w || point.y > h) continue;
      const slot = badgeSlot(
        point,
        rows[sides[1 - i]] && points[1 - i],
        row,
        side,
        w,
        h,
        frame.band === "damage" ? frame.reveal : 0,
      );
      const age = now - row.breakAt;
      const broken = age >= this.breakMs;
      const red = row.diceType === "unbreakable";
      const coins = {
        count: row.ap - Number(broken && !red),
        broken: row.broken + Number(broken && red),
        shatter: age >= 0 && !broken ? age / this.breakMs : null,
      };
      paintBadge(
        g,
        slot,
        row,
        now - this.started,
        {
          value: row.value,
          remaining: row.remaining,
          pop: rollPulse(now - row.bumpAt, row.rollRate),
          flash: rollPulse(now - row.wonAt),
          wonAt: row.wonAt - this.started,
          coins,
        },
        this.art,
      );
    }
    // 伤害重放逐骰阶段直接读取胜方的值和跳动时刻。实际伤害到达后始终优先显示结算值。
    const power = !this.totals && this.replaying ? rows[this.winner] : null;
    paintBands(
      g,
      w,
      h,
      now - this.started,
      {
        ...frame,
        totals: this.totals,
        power: !!power,
        rollRate: power?.rollRate,
        amount: power ? Math.trunc(power.value) : undefined,
        age: Math.max(0, now - (power ? power.bumpAt : this.hitAt)),
        opacity: frame.band === "damage" && (power || this.totals) ? frame.reveal : 0,
      },
      sides.indexOf(this.winner),
      this.burstAt - this.started,
    );
  }
}
