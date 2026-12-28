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
function skyline(g, w, h) {
  const r = seed(245),
    horizon = h * 0.51;
  rect(g, 0, 0, w, h, ramp(g, 0, 0, 0, horizon, '#110f19', '#382434', '#ac5034'));
  halo(g, w * 0.53, horizon, 450, 210, '#f5a55a98');
  for (let j = 0; j < 3; j++) {
    let x = -20;
    while (x < w) {
      const width = 20 + r() * 75,
        y = horizon * (0.22 + j * 0.18 + r() * 0.35);
      const ink = ['#522d32', '#311f29', '#1b171e'][j];
      rect(g, x, y, width, horizon - y, ink);
      rect(g, x + 5, y - 8, width * 0.55, 12, ink);
      if (r() < 0.65) {
        rect(g, x + 10, y - 42, 2, 42, ink);
        rect(g, x + 6, y - 29, 11, 2, ink);
        rect(g, x + 10, y - 44, 2, 2, '#ff592a');
        halo(g, x + 11, y - 43, 8, 8, '#ff4807ab');
      }
      for (let a = 5; a < width - 6; a += 7)
        for (let b = y + 7; b < horizon; b += 10) {
          if (r() > 0.69) rect(g, x + a, b, 3, 4, r() > 0.85 ? '#ffb4687c' : '#f58f5333');
        }
      x += width - 1;
    }
  }
  halo(g, w / 2, horizon, w * 0.7, h * 0.28, '#b54f335e');
  // Steel piers and suspended wires frame the two tokens.
  for (const d of [1, -1]) {
    g.save();
    g.translate(d === 1 ? 0 : w, 0);
    g.scale(d, 1);
    for (let j = 0; j < 4; j++) {
      g.beginPath();
      g.moveTo(0, horizon * (0.04 + j * 0.07));
      g.quadraticCurveTo(w * 0.33, horizon * (0.58 + j * 0.21), w * 0.85, -horizon * 0.35);
      g.lineWidth = j === 0 ? 5 : 1.6;
      g.strokeStyle = '#120f14ce';
      g.stroke();
    }
    const edge = w * 0.16;
    rect(g, 0, 0, edge, horizon, '#16141a');
    for (let i = 0; i < 7; i++) {
      const x = (i * edge) / 7;
      rect(g, x, 0, edge / 8, horizon, ramp(g, x, 0, x + edge / 8, 0, '#18161b', '#242028', '#0c0b10'));
      rect(g, x, horizon * 0.42, edge / 10, 3, '#4d3230');
    }
    shape(
      g,
      [
        [edge, 0],
        [edge + 16, 0],
        [0, horizon * 0.87],
        [0, horizon * 0.7],
      ],
      '#09090d',
    );
    for (const y of [horizon * 0.31, horizon * 0.76]) {
      rect(g, 0, y, edge + 23, 15, '#0d0d13');
      rect(g, 0, y, edge + 23, 2, '#493538');
      rect(g, edge * 0.62, y + 12, 44, 4, '#ff9553');
      halo(g, edge * 0.62 + 22, y + 14, 76, 34, '#ff411072');
    }
    rect(g, edge, 0, 16, horizon, '#130e11');
    rect(g, edge + 15, 0, 1, horizon, '#81412b');
    g.restore();
  }
  rect(g, 0, horizon - 37, w, 4, '#19161e');
  for (let x = 0; x < w; x += 83) {
    rect(g, x, horizon - 42, 7, 42, '#19161e');
    rect(g, x + 1, horizon - 44, 5, 2, '#cb7148');
  }
  const floor = h - horizon;
  rect(g, 0, horizon, w, floor, ramp(g, 0, horizon, 0, h, '#33272d', '#564041', '#29222a', '#131018'));
  for (let i = -15; i <= 15; i++) {
    const x = w / 2 + (i * w) / 16,
      end = w / 2 + i * w * 0.23;
    shape(
      g,
      [
        [x, horizon],
        [end, h],
      ],
      null,
      '#130e17ad',
      2,
    );
    shape(
      g,
      [
        [x + 1, horizon],
        [end + 4, h],
      ],
      null,
      '#de936124',
    );
  }
  for (const t of [0, 0.05, 0.13, 0.25, 0.44, 0.72, 0.98]) {
    const y = horizon + floor * t;
    rect(g, 0, y, w, 2 + t * 3, '#130e14bf');
    rect(g, 0, y + 2 + t * 3, w, 1, '#eeb9932c');
  }
  for (let i = 0; i < 2300; i++) {
    const x = r() * w,
      y = horizon + r() * floor;
    rect(g, x, y, r() * 35, r() * 2, r() > 0.6 ? '#f6bda910' : '#0b091421');
  }
  for (const d of [1, -1]) {
    g.save();
    g.translate(d === 1 ? 0 : w, h);
    g.scale(d, 1);
    shape(
      g,
      [
        [0, 0],
        [w * 0.07, 0],
        [w * 0.26, -floor],
        [w * 0.24, -floor],
      ],
      '#be76284a',
    );
    for (let j = 0; j < 23; j++) {
      const x = (w * 0.26 * j) / 23;
      shape(
        g,
        [
          [x, 0],
          [x + 15, 0],
          [x + 105, -floor],
          [x + 112, -floor],
        ],
        '#130e152a',
      );
    }
    g.restore();
  }
  const vignette = g.createRadialGradient(
    w / 2,
    h * 0.49,
    h * 0.13,
    w / 2,
    h * 0.52,
    Math.hypot(w, h) * 0.54,
  );
  vignette.addColorStop(0, '#09091122');
  vignette.addColorStop(0.68, '#07060b70');
  vignette.addColorStop(1, '#030306ef');
  rect(g, 0, 0, w, h, vignette);
  rect(g, 0, 0, w, h * 0.4, ramp(g, 0, 0, 0, h * 0.4, '#09080bc9', '#09080b00'));
}
function embers(g, w, h, t) {
  const r = seed(712);
  for (let j = 0; j < 80; j++) {
    const f = (r() + t / 6200) % 1;
    const x = r() * w + Math.sin(f * 5 + j) * 20,
      y = h * (0.9 - 0.8 * f);
    g.globalAlpha = (0.2 + r() * 0.7) * Math.sin(f * Math.PI);
    rect(g, x, y, r() * 3 + 1, 1.6, '#ffb259');
    if (j % 7 === 0) halo(g, x, y, 7, 7, '#ff561bbb');
  }
  g.globalAlpha = 1;
}
function verticalSlash(g, slots, u) {
  if (u < -110 || u > 235) return;
  const k = ease((u + 110) / 110),
    fade = 1 - ease((u - 20) / 215);
  for (const { x, y, dir, unit } of slots) {
    g.save();
    g.translate(x, y);
    g.scale(-dir * unit, unit);
    g.globalCompositeOperation = 'lighter';
    const end = dir < 0 ? 69 : -298;
    for (const [width, alpha] of [
      [24, 0.13],
      [8, 0.43],
      [2.5, 1],
    ]) {
      g.globalAlpha = fade * alpha;
      g.strokeStyle = width > 3 ? (dir < 0 ? '#ff6024' : '#ffda48') : '#fffbd2';
      g.beginPath();
      g.moveTo(168, -45);
      g.quadraticCurveTo(207, (end - 90) * 0.5, 168 * (1 - k), -45 + (end + 45) * k);
      g.lineWidth = width;
      g.stroke();
    }
    g.restore();
  }
}
function impact(g, x, y, u) {
  if (u < 0 || u > 480) return;
  const a = u / 480,
    k = 1 - (1 - a) ** 3;
  const r = seed(871);
  g.save();
  g.translate(x, y);
  g.globalCompositeOperation = 'lighter';
  g.globalAlpha = (1 - a) ** 2;
  halo(g, 0, 0, 185, 150, '#ff9526');
  for (let i = 0; i < 54; i++) {
    const angle = r() * tau,
      len = 60 + 190 * r(),
      start = len * k,
      end = start + r() * 75 * (1 - a);
    g.save();
    g.rotate(angle);
    shape(
      g,
      [
        [start, 0],
        [end, 1 + r() * 2],
        [end + 18, 0],
      ],
      i % 3 ? '#ff922a' : '#fff2b1',
    );
    g.restore();
  }
  g.rotate(-0.46);
  halo(g, 0, 0, 400, 8, '#fff4d9');
  g.rotate(1.55);
  halo(g, 0, 0, 250, 10, '#fffcc8');
  g.restore();
}
function token(g, slot, i, u, t, wins, vertical) {
  const { x, y, unit, dir } = slot;
  const f = ease((u + 300) / 245) - ease((u - 80) / 425);
  const shove = wins ? 0 : (ease((u - 10) / 260) - ease((u - 700) / 390)) * 52;
  const shift = vertical ? 0 : -dir * (f * 46 - shove);
  const pose = slot.receiving
    ? u >= 0 && u < 570
      ? 3
      : 0
    : u > 75 && !wins && u < 570
      ? 3
      : u >= -70 && u < 310
        ? 6
        : u >= -305 && u < -70
          ? 5
          : 0;
  g.save();
  g.translate(x + shift * unit, y + (vertical ? dir * (shove * 0.45 - f * 22) * unit : 0));
  g.scale(unit, unit);
  halo(g, 0, 0, 155, 27, '#030207f6');
  g.save();
  g.scale(-dir, 1);
  g.drawImage(poses[i][pose], -333, -277.5, 666, 355.2);
  g.restore();
  g.translate(0, -77);
  g.scale(1.85, 1.85);
  const paint = ringPainter(g, unit * 1.85);
  const max = i ? 180 : 134;
  const state = { hp: Math.max(0, max - (slot.damage ?? 0)), max, san: i ? 15 : 0 };
  paint.ring(state, [{ percent: 65 }, { percent: 30 }], () => {
    const grad = ramp(g, -45, 0, 45, 0, '#aa1b0a', '#ff7a20', '#ff3a19', '#b81109', '#ff9e28');
    rect(g, -60, -25, 120, 50, grad);
    halo(g, ((t / 19) % 112) - 56, 7, 18, 11, '#fff891ae');
  });
  paint.vitals(state);
  g.restore();
}
