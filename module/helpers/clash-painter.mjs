// The offline and in-world overlays share the same artwork, geometry and transition clock.
import { DICE_RATE } from './clash-tempo.mjs';
import { digitPaths } from './token-ring-hud.mjs';
import { ClashFlowEdge } from './clash-flow-edge.mjs';
const tau = 2 * Math.PI;
const clamp01 = (x) => Math.max(0, Math.min(1, x));
const ease = (x) => clamp01(x) ** 2 * (3 - 2 * clamp01(x));
function seed(n) {
  return () => (n = (Math.imul(n, 1664525) + 1013904223) >>> 0) / 4294967296;
}
function rect(g, x, y, w, h, c) {
  g.fillStyle = c;
  g.fillRect(x, y, w, h);
}
function ramp(g, x, y, X, Y, ...colors) {
  const p = g.createLinearGradient(x, y, X, Y);
  colors.forEach((color, i) => p.addColorStop(i / (colors.length - 1), color));
  return p;
}
function shape(g, points, fill, stroke, width = 1) {
  g.beginPath();
  points.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
  if (fill) {
    g.closePath();
    g.fillStyle = fill;
    g.fill();
  }
  if (stroke) {
    g.strokeStyle = stroke;
    g.lineWidth = width;
    g.stroke();
  }
}
function halo(g, x, y, w, h, c) {
  g.save();
  g.translate(x, y);
  g.scale(w, h);
  const p = g.createRadialGradient(0, 0, 0, 0, 0, 1);
  p.addColorStop(0, c);
  p.addColorStop(1, 'transparent');
  rect(g, -1, -1, 2, 2, p);
  g.restore();
}
export function wingWidth(row) {
  return Math.max(126, Math.min(224, 42 + row.name.length * 27), Math.min(224, row.ap * 26));
}
function label(g, text, x, y, size, color, stroke = '#150c0a', weight = 900) {
  g.font = weight + ' ' + size + 'px "Microsoft YaHei","Noto Sans CJK SC",sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineJoin = 'round';
  if (stroke) {
    g.lineWidth = 3;
    g.strokeStyle = stroke;
    g.strokeText(text, x, y);
  }
  g.fillStyle = color;
  g.fillText(text, x, y);
}
function digits(g, value, size, ink, glow) {
  const text = String(value);
  g.save();
  const k = size / 16;
  g.scale(k, k);
  g.translate(-(text.length * 8 - 1) / 2, -8);
  g.lineJoin = 'round';
  for (const pass of [0, 1, 2]) {
    g.save();
    if (!pass) {
      g.lineWidth = 1.9;
      g.strokeStyle = '#100a0b';
      g.shadowColor = glow;
      g.shadowBlur = 13;
    }
    if (pass === 1) {
      g.lineWidth = 0.97;
      g.strokeStyle = glow;
    }
    g.fillStyle = ink;
    for (const c of text) {
      const path = digitPaths()[c === '-' ? 10 : Number(c)];
      if (pass === 2) g.fill(path, 'evenodd');
      else g.stroke(path);
      g.translate(8, 0);
    }
    g.restore();
  }
  g.restore();
}
// Match TOTAL's mirrored rows, 300 ms entrance and 100 ms last-coin flash.
function coinRow(g, row, dir, span, t, coins, coinImages) {
  const { count, dim, shatter, broken = dim ? 1 : 0 } = coins;
  if (!count) return;
  const pitch = Math.min(34, (span - 8) / count);
  const size = (pitch * 55) / 72;
  const enter = clamp01(t / 300);
  const spring = 1 + (enter - 1) ** 2 * (2.6 * (enter - 1) + 1.6);
  const shake = [
    [0, 0, 0],
    [-4, 2, -8],
    [4, -2, 8],
    [-3, 3, -4],
    [0, 0, 0],
  ];
  for (let i = 0; i < count; i++) {
    g.save();
    const x = -dir * (i - (count - 1) / 2) * pitch;
    g.translate(x, -33 - (1 - spring) * 14);
    g.globalAlpha = clamp01(spring);
    g.shadowColor = row.diceType === 'unbreakable' ? '#ff403e' : '#ffc439';
    g.shadowBlur = 7;
    if (i >= count - broken) {
      g.filter = 'brightness(.4) saturate(.5)';
      g.shadowBlur = 0;
    }
    if (i === count - broken - 1 && shatter !== null) {
      const k = Math.floor(shatter * 4);
      const [dx, dy, angle] = shake[k].map((v, j) => v + (shake[k + 1][j] - v) * (shatter * 4 - k));
      g.translate(dx, dy);
      g.rotate((angle * Math.PI) / 180);
      g.filter = 'brightness(' + (1 + 1.4 * (1 - Math.abs(2 * shatter - 1))) + ')';
    }
    const d = size * (0.7 + 0.3 * spring);
    if (coinImages[row.diceType].naturalWidth) g.drawImage(coinImages[row.diceType], -d / 2, -d / 2, d, d);
    g.restore();
  }
}
export function rollPulse(age) {
  return age >= 0 && age < 250 ? Math.sin((age * Math.PI) / 250) * (1 - age / 250) : 0;
}

export function dieLabel(row, remaining) {
  if (!row.faces) return '—';
  const count = remaining ?? row.count ?? 1;
  return (row.negative ? '-' : '+') + count + 'D' + row.faces;
}

export function dicePulse(age) {
  return rollPulse(age * DICE_RATE);
}

export function paintBadge(
  g,
  slot,
  row,
  t,
  { value, remaining, pop, flash, coins, wonAt },
  { sins, categories, coinImages },
) {
  const sin = sins[row.sin],
    color = sin.color;
  const hot = t >= wonAt;
  const dir = slot.dir;
  const lift = pop * 5 + flash * (hot ? 11 : 4);
  g.save();
  g.translate(slot.badgeX, slot.badgeY - lift * slot.scale);
  g.scale(slot.scale, slot.scale);
  const span = wingWidth(row);
  const mid = dir * (span / 2 + 44);
  halo(g, 0, 0, 105, 98, color + (hot ? '65' : '35'));
  // Mirror the ribbon geometry without reversing the lettering.
  g.save();
  g.scale(dir, 1);
  const edge = span + 46;
  shape(
    g,
    [
      [30, -22],
      [edge - 26, -44],
      [edge, -5],
      [31, -3],
    ],
    color,
  );
  shape(
    g,
    [
      [-39, -45],
      [-31, -72],
      [26, -87],
      [40, -45],
    ],
    color,
  );
  g.restore();

  // The top of each letter extends above the sloping ribbon.
  g.save();
  g.translate(mid, -30);
  g.rotate(-dir * 0.074);
  const nameSize = Math.min(33, (span - 28) / row.name.length);
  g.shadowColor = '#13090c99';
  g.shadowBlur = 3;
  g.shadowOffsetY = 2;
  label(g, row.name, 0, 0, nameSize, '#ffdda8', null);
  g.shadowBlur = 0;
  g.shadowOffsetY = 0;
  coinRow(g, row, dir, span, t, coins, coinImages);
  if (row.reroll) label(g, '公式重投', 0, 43, 16, '#ff9375');
  g.restore();
  g.beginPath();
  for (let j = 0; j < 7; j++) {
    const a = ((j + 0.25) * tau) / 7;
    g.lineTo(Math.cos(a) * 53, Math.sin(a) * 53);
  }
  g.closePath();
  g.fillStyle = '#130f13';
  g.fill();
  g.globalAlpha = 0.21;
  if (sin.symbol?.naturalWidth) g.drawImage(sin.symbol, -38, -39, 76, 76);
  g.globalAlpha = 1;
  g.save();
  g.filter = 'brightness(1.65)';
  if (sin.frame.naturalWidth) g.drawImage(sin.frame, -76, -76, 152, 152);
  g.restore();
  g.save();
  g.translate(0, -73);
  g.rotate(-dir * 0.135);
  const formula = dieLabel(row, remaining);
  const kick = 1 + pop * 0.14;
  g.scale(Math.min(0.86, 3.5 / formula.length) * kick, 1.08 * kick);
  label(g, formula, 0, 0, 27, pop > 0.35 ? '#fff7db' : '#ebc796', '#190f0d');
  g.restore();
  g.save();
  g.translate(0, 5);
  const n = Math.trunc(value) || 0;
  const amount = 1 + pop * 0.26 + flash * (hot ? 0.55 : 0.23);
  g.scale(amount * Math.min(0.91, 2.37 / String(n).length), amount);
  const fill = ramp(g, 0, -35, 0, 35, '#ffffff', hot ? '#fffdef' : '#ffe4c3', hot ? '#ffe7ce' : '#ffd29b');
  digits(g, n, String(n).length > 2 ? 63 : 79, fill, hot ? '#ffcf7b' : color);
  g.restore();
  g.save();
  g.translate(0, 55);
  const hex = [
    [-18, -10],
    [0, -16],
    [18, -10],
    [18, 10],
    [0, 16],
    [-18, 10],
  ];
  shape(g, hex, '#170f12', '#100b0c', 4);
  shape(g, hex, color + '66', color, 2);
  g.scale(0.84, 0.84);
  shape(g, [...hex, hex[0]], null, '#ffffff66', 1);
  g.filter = 'brightness(1.8)';
  if (categories[row.category].icon.naturalWidth)
    g.drawImage(categories[row.category].icon, -13, -13, 26, 26);
  g.restore();
  if (hot) {
    const age = t - wonAt;
    const r = seed(13);
    for (let j = 0; j < 17; j++) {
      const a = r() * tau,
        k = (age / 800 + r()) % 1,
        dist = 47 + 38 * k;
      g.globalAlpha = Math.sin(k * Math.PI) * 0.9;
      const x = Math.cos(a) * dist,
        y = Math.sin(a) * dist;
      halo(g, x, y, 7, 6, '#ff9c12');
      rect(g, x, y, 2, 2, '#ffff95');
    }
    g.globalAlpha = 1;
    if (flash > 0) {
      halo(g, 0, 2, 185 * flash, 9, '#fff5ceea');
      halo(g, 0, 0, 84 * flash, 88 * flash, '#fff9bcbd');
    }
  }
  g.restore();
}
export const retractMs = 150;
export const gapMs = 90;
export const slideMs = 320;

export function bandFrame(time, flatOut, cutAt, end) {
  // Horizontal and diagonal strips never share a visible frame. Only their
  // distance from the edge changes, including on the way back out.
  let band = null;
  let reveal = 0;
  if (time < flatOut) {
    band = 'clash';
    reveal = ease((flatOut - time) / retractMs);
  } else if (time > cutAt && time < end) {
    band = 'damage';
    reveal = ease((time - cutAt) / slideMs) * ease((end - time) / slideMs);
  }
  return { band, reveal };
}
// Anchor the lower-left / upper-right cuts to the edges of the stage.
// A shallow angle or short viewport must still fit a three-digit score.
export function bandGeometry(width, height, { band, reveal }, angle) {
  const scale = Math.min(width / 1168, height / 600);
  const rad = band === 'damage' ? (angle * Math.PI) / 180 : 0;
  const depth = Math.min(height * 0.4, Math.max(161 * scale, Math.tan(rad) * width * 0.4));
  const target = band === 'damage' ? depth : 32 * scale;
  const offscreen = -28 * scale;
  return { scale, rad, inset: offscreen + (target - offscreen) * reveal, depth };
}
export function paintBands(
  g,
  w,
  h,
  time,
  frame,
  winner,
  burstAt,
  { angle = 25, weight = 5, size = 100 } = {},
) {
  if (!frame.band) return;
  const { scale, rad, inset, depth } = bandGeometry(w, h, frame, angle);
  const len = w / Math.cos(rad) + 64 * scale;
  // Keep drawing only the portion that can touch the viewport.
  const width = Math.min((len / scale) * 1.4, 3200);
  const height = (weight / 5) * 34 * scale;
  for (const i of [0, 1]) {
    const upper = i === 1;
    g.save();
    g.translate(upper ? w : 0, upper ? inset : h - inset);
    g.rotate(rad);
    const x = upper ? -len + 32 * scale : -32 * scale;
    const extent = h + w;
    rect(g, x, 0, len, upper ? -extent : extent, '#030203');
    const strip = ClashFlowEdge.paint(upper ? 'def' : 'atk', width, time, burstAt);
    g.shadowColor = '#ffca5080';
    g.shadowBlur = 7 * scale;
    g.drawImage(strip, x, -height / 2, len, height);
    g.shadowBlur = 0;
    const amount = frame.totals ? frame.totals[upper ? 'def' : 'atk'] : winner === i ? frame.amount : null;
    if (Number.isFinite(amount) && frame.opacity > 0) {
      g.globalAlpha = frame.opacity;
      const zoom = Math.min(
        scale * (size / 100),
        (depth - 8 * scale) / (245 * Math.sin(rad) + 94 * Math.cos(rad)),
      );
      g.scale(zoom, zoom);
      // Place text inside the black corner, with the same baseline angle as the edge.
      g.translate(upper ? -225 : 76, upper ? -82 : 14);
      const flash = Math.max(0, 1 - frame.age / 320);
      g.save();
      g.scale(0.63, 1);
      label(g, 'TOTAL', 45, 13, 25, flash > 0.5 ? '#fff' : '#ffdfae', '#3d170d');
      g.restore();
      if (frame.power) label(g, '威力', 29, 39, 17, '#ebc796', '#241310');
      g.translate(96, 32);
      const pop = 1 + (frame.power ? 0.26 * dicePulse(frame.age) : 0.12 * Math.sin(flash * Math.PI));
      g.scale(Math.min(0.91, 2.16 / String(amount).length) * pop, pop);
      digits(
        g,
        amount,
        59,
        flash > 0.5 ? '#fff' : ramp(g, 0, -30, 0, 30, '#fffef3', '#ffe4ae', '#ffc686'),
        flash > 0.5 ? '#ffc878' : '#b54d24',
      );
    }
    g.restore();
  }
}
