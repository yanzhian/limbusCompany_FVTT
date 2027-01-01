import { actionKey } from './actions.mjs';
import { paintFigure, restoreFigures } from './library.mjs';
import { sample, framing } from './motion.mjs';
const PI = Math.PI,
  TAU = PI * 2,
  CELL = 200;
const palette = ['#65d7ff', '#ff6a42'];
const randomStream = (seed) => () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
const path = (g, points, color, edge, width = 1) => {
  g.beginPath();
  for (const [x, y] of points) g.lineTo(x, y);
  if (color) {
    g.closePath();
    g.fillStyle = color;
    g.fill();
  }
  if (edge) {
    g.strokeStyle = edge;
    g.lineWidth = width;
    g.stroke();
  }
};
function gradient(g, x, y, X, Y, ...colors) {
  const f = g.createLinearGradient(x, y, X, Y);
  colors.forEach((c, i) => f.addColorStop(i / (colors.length - 1), c));
  return f;
}
const glows = new Map();
function glow(g, x, y, rx, ry, c) {
  const color = c.slice(0, 7);
  if (!glows.has(color)) {
    const sprite = surface(192, 192),
      ctx = sprite.getContext('2d');
    const f = ctx.createRadialGradient(96, 96, 0, 96, 96, 96);
    f.addColorStop(0, color);
    f.addColorStop(1, color + '00');
    ctx.fillStyle = f;
    ctx.fillRect(0, 0, 192, 192);
    glows.set(color, sprite);
  }
  const a = g.globalAlpha;
  if (c.length === 9) g.globalAlpha = (a * parseInt(c.slice(-2), 16)) / 255;
  draw(g, glows.get(color), x, y, rx * 2, ry * 2);
  g.globalAlpha = a;
}
function dot(g, x, y, r, color, edge, width = 1) {
  g.beginPath();
  g.arc(x, y, r, 0, TAU);
  g.fillStyle = color;
  g.fill();
  if (edge) {
    g.lineWidth = width;
    g.strokeStyle = edge;
    g.stroke();
  }
}
function rect(g, x, y, w, h, c) {
  g.fillStyle = c;
  g.fillRect(x, y, w, h);
}
const surface = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });
const draw = (g, p, x, y, w, h = w) => g.drawImage(p, x - w / 2, y - h / 2, w, h);
const loadImage = async (src) => {
  const i = new Image();
  i.src = src;
  await i.decode();
  return i;
};

// 一次绘制轨道、铆钉和磨损，回放时只平移底图。地面接缝按整格对齐。
function foundryFloor() {
  const plate = surface(3200, 1200),
    g = plate.getContext('2d'),
    rand = randomStream(136);
  g.translate(1600, 600);
  rect(g, -1600, -600, 3200, 1200, '#111016');
  for (let i = -8; i < 8; i++)
    for (let j = -3; j <= 3; j++) {
      g.save();
      g.translate(i * CELL, j * CELL - 100);
      const a = rand();
      rect(
        g,
        1,
        1,
        198,
        198,
        gradient(g, 0, 0, 100, 196, a > 0.5 ? '#423a36' : '#403c3d', '#342f31', '#261f21'),
      );
      path(
        g,
        [
          [1, 198],
          [1, 2],
          [198, 2],
        ],
        null,
        '#9985736b',
        2,
      );
      path(
        g,
        [
          [2, 198],
          [198, 198],
          [198, 2],
        ],
        null,
        '#08090e96',
        3,
      );
      for (const u of [12, 188])
        for (const v of [12, 188]) {
          dot(g, u, v, 4, '#171519', '#645954', 1);
          dot(g, u, v - 1, 2.1, '#544847');
          rect(g, u - 2, v - 2, 4, 1, '#86745b');
        }
      for (const y of [5, 191]) {
        path(
          g,
          [
            [43, y],
            [55, y + (y < 10 ? 5 : -5)],
            [144, y + (y < 10 ? 5 : -5)],
            [157, y],
          ],
          null,
          '#17131788',
          2,
        );
      }
      for (let k = 0; k < 47; k++) {
        const x = 3 + rand() * 180,
          y = rand() * 200;
        path(
          g,
          [
            [x, y],
            [x + rand() * 75 - 50, y + rand() * 25 - 10],
            [x + rand() * 5, y + rand() * 1.5],
          ],
          rand() > 0.55 ? '#baaca41f' : '#06060b4f',
        );
      }
      if (rand() < 0.35) glow(g, rand() * 200, rand() * 200, 86, 117, '#1510169d');
      g.restore();
    }
  for (const side of [-1, 1]) {
    g.save();
    g.scale(1, side);
    rect(g, -1600, 173, 3200, 450, gradient(g, 0, 170, 0, 427, '#100e0f00', '#08080a93', '#09090d'));
    rect(g, -1600, 214, 3200, 2, '#c69b6191');
    rect(g, -1600, 225, 3200, 27, '#171418');
    for (let x = -1600; x < 1600; x += 40) {
      path(
        g,
        [
          [x, 227],
          [x + 17, 227],
          [x + 39, 248],
          [x + 22, 248],
        ],
        '#9980559e',
      );
      rect(g, x + 3, 278, 11, 99, '#05060a');
      rect(g, x + 4, 278, 2, 99, '#5e5050');
      rect(g, x + 10, 395, 28, 9, '#282524');
    }
    for (const y of [253, 366]) {
      rect(g, -1600, y, 3200, 26, gradient(g, 0, y, 0, y + 25, '#574744', '#352f2c', '#141214', '#06060a'));
      rect(g, -1600, y + 3, 3200, 2, '#aa825d7f');
      for (let x = -1600; x < 1600; x += 65) {
        dot(g, x, y + 12, 5, '#0d0c0f', '#352f32', 2);
        rect(g, x - 2, y + 10, 4, 3, '#766357');
      }
    }
    for (let x = -1600; x < 1600; x += 400) {
      g.save();
      g.translate(x, 0);
      path(
        g,
        [
          [-72, 404],
          [-72, 282],
          [-36, 251],
          [-27, 230],
          [27, 230],
          [36, 251],
          [72, 282],
          [72, 404],
        ],
        '#1d191c',
        '#100e10',
        6,
      );
      rect(g, -29, 248, 58, 96, gradient(g, -29, 0, 29, 0, '#201d20', '#51433b', '#252021'));
      rect(g, -21, 265, 42, 12, '#08090a');
      rect(g, -17, 269, 34, 4, '#ffaa58');
      glow(g, 0, 271, 95, 44, '#ff7d254a');
      for (let n = 0; n < 4; n++) rect(g, -15, 295 + n * 9, 30, 4, '#0c0b0b');
      for (let k = 0; k < 3; k++)
        path(
          g,
          [
            [83 + k * 24, 148],
            [97 + k * 24, 158],
            [83 + k * 24, 168],
          ],
          null,
          '#e1c89650',
          4,
        );
      g.restore();
    }
    g.restore();
  }
  for (let i = -4; i <= 4; i++) {
    g.save();
    g.translate(i * 400, 0);
    g.rotate(-PI / 2);
    g.fillStyle = '#e1d5ac22';
    g.font = '900 54px monospace';
    g.fillText('0' + (i + 5), -32, -15);
    rect(g, -39, -9, 78, 2, '#e1d5ac22');
    for (let n = 0; n < 17; n++) rect(g, -39 + n * 4.6, -5, rand() * 3, 12, '#e1d5ac22');
    g.restore();
  }
  for (let k = 0; k < 26000; k++)
    rect(
      g,
      rand() * 3200 - 1600,
      rand() * 620 - 310,
      rand() * 5 + 1,
      rand() * 3,
      rand() < 0.5 ? '#170a0540' : '#99816d12',
    );
  // 斜光和桁架投影
  for (let i = -2400; i < 2100; i += 670) {
    for (const [x, w, color] of [
      [0, 82, '#0000074d'],
      [102, 19, '#00000635'],
      [174, 100, '#f0d8b008'],
    ]) {
      const u = x + i;
      path(
        g,
        [
          [u, -480],
          [u + w, -480],
          [u + w - 560, 480],
          [u - 560, 480],
        ],
        color,
      );
    }
  }
  const noise = g.getImageData(0, 0, 3200, 1200);
  for (let i = 0; i < noise.data.length; i += 4) {
    const n = (rand() - 0.5) * 12;
    for (let j = 0; j < 3; j++) noise.data[i + j] += n;
  }
  g.putImageData(noise, 0, 0);
  return plate;
}
function barrier(g, x, t) {
  g.save();
  g.translate(x, 0);
  rect(g, -15, -650, 800, 1300, gradient(g, -15, 0, 115, 0, '#00000000', '#030204d4', '#0a090d'));
  rect(g, 0, -650, 68, 1300, gradient(g, 0, 0, 67, 0, '#d27e3d', '#241b1a', '#725442', '#201b17', '#060607'));
  for (let y = -620; y < 640; y += 60) {
    path(
      g,
      [
        [6, y],
        [26, y + 14],
        [26, y + 42],
        [6, y + 28],
      ],
      '#e6a036',
    );
    rect(g, 32, y, 22, 54, '#272224');
    rect(g, 33, y, 18, 3, '#614533');
    dot(g, 42, y + 24, 5, '#0f0c10', '#504336');
  }
  for (const y of [-166, 166]) {
    rect(g, -5, y - 27, 14, 54, '#1e1011');
    rect(g, -4, y - 21, 8, 42, '#ff5d35');
    glow(g, 0, y, 108, 110, '#ff3a1b84');
  }
  g.rotate(-PI / 2);
  g.textAlign = 'center';
  g.fillStyle = '#ffae62';
  g.font = 'bold 16px monospace';
  g.fillText('▾  障 碍  ▾', 0, -15);
  g.restore();
}

function rim(i) {
  const canvas = surface(384, 384),
    g = canvas.getContext('2d');
  g.translate(192, 192);
  const hue = palette[i];
  dot(g, 0, 0, 180, '#0a090b', '#0c090b', 7);
  dot(
    g,
    0,
    0,
    172,
    gradient(g, 0, -173, 0, 175, i ? '#321925' : '#111a2b', '#271f2a', i ? '#803320' : '#154361'),
    gradient(g, 0, -160, 56, 159, '#b79769', '#f7dcab', '#6c4f3a', '#251e1e', '#b49466'),
    9,
  );
  dot(g, 0, 0, 156, '#0907166b', hue, 2);
  glow(g, 0, 37, 151, 154, hue + '44');
  for (let k = 0; k < 96; k++) {
    g.rotate(TAU / 96);
    rect(g, -1, -168, k % 6 ? 2 : 4, k % 6 ? 5 : 11, k % 6 ? '#f8c498ae' : hue);
  }
  return canvas;
}
function life(g, i, t) {
  g.save();
  g.translate(0, 11);
  g.scale(1.74, 1.74);
  g.translate(0, 45);
  const poly = (n) => assets.ribbons[n].map((p) => [p.x, p.y]);
  path(g, poly(0), '#441510', '#100c0c', 3);
  const l = gradient(g, -42, 0, 42, 0, '#902119', '#ff6026', '#b71f18', '#ff7835', '#9f1b13');
  for (let k = 1; k <= 3; k++) path(g, poly(k), l, '#ffb762', 0.55);

  const v = ((t / 19) % 94) - 47;
  glow(g, v, 12 - v * v * 0.004, 8, 5, '#ffcc8390');
  for (let q of [-1, 1])
    path(
      g,
      [
        [q * 13, 6],
        [q * 18, 14],
      ],
      null,
      '#fff3bc',
      1.7,
    );
  dot(g, 39, -10, 10.8, gradient(g, 33, -21, 42, 1, '#c0b5a5', '#435075', '#16101a'), '#c3a986', 1);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineJoin = 'round';
  for (const [text, x, size, color] of [
    [i ? '180' : '269', -37, 15, '#ff673b'],
    [i ? '0' : '15', 39, 12, '#ebf4ff'],
  ]) {
    g.font = '900 ' + size + 'px "Arial",sans-serif';
    g.lineWidth = 2.6;
    g.strokeStyle = '#130f12';
    g.strokeText(text, x, -9);
    g.fillStyle = color;
    g.fillText(text, x, -9);
  }
  g.restore();
}
function actor(g, art, pose, ghost = false) {
  const { x, y, face } = pose;
  g.save();
  g.translate(x * CELL, 0);
  if (!ghost) {
    glow(g, 0, 96, 143, 28, '#000000f5');
    glow(g, 0, 57, 150, 90, palette[face > 0 ? 0 : 1] + '24');
  }
  g.translate(0, y * CELL);
  g.save();
  if (pose.action !== undefined) {
    g.translate(0, 84);
    paintFigure(g, art.set, pose.action, face, pose.gifTime);
  } else {
    draw(g, art.rim, 0, 1, 194);
    g.scale(face, 1);
    draw(g, art.body, 0, 1, 232);
    draw(g, art.sword, 0, 1, 232);
  }
  g.restore();
  if (!ghost && pose.glow > 0)
    glow(
      g,
      0,
      0,
      145,
      143,
      '#ffefbc' +
        Math.floor(148 * pose.glow)
          .toString(16)
          .padStart(2, '0'),
    );
  g.restore();
}
// 破开对手时才扫出完整刀弧。弧尾沿同一椭圆追上刃尖，不缩放整张特效。
function bladeWake(g, x, dir, age, rise, heavy = false) {
  const span = heavy ? 340 : 265;
  if (age < 0 || age >= span) return;
  const head = out(sat(age / (span * 0.74)));
  const tail = sat((age / span - 0.18) / 0.82) ** 1.3;
  if (head <= tail) return;
  g.save();
  g.translate(x - dir * (heavy ? 98 : 51), 4);
  g.scale(dir, rise ? -1 : 1);
  g.rotate(-0.14);
  const rx = heavy ? 304 : 215,
    ry = heavy ? 148 : 87;
  const color = dir > 0 ? '#ffcf2a' : '#ff6326';
  const opacity = 1 - smooth(sat((age / span - 0.5) * 2));
  function ribbon(offset, thickness, lead, finish, paint, alpha) {
    const points = [];
    const lo = tail + (head - tail) * lead,
      hi = tail + (head - tail) * finish;
    for (const side of [1, -1]) {
      for (let i = 0; i <= 48; i++) {
        const pct = side > 0 ? i / 48 : 1 - i / 48;
        const a = PI * (1.06 + lerp(lo, hi, pct) * (heavy ? 1.16 : 1));
        const delta = offset + side * thickness * Math.sin(pct * PI) ** 0.7 * Math.sqrt(pct);
        points.push([Math.cos(a) * (rx + delta), Math.sin(a) * (ry + delta)]);
      }
    }
    g.globalAlpha = opacity * alpha;
    path(g, points, paint);
  }
  g.globalCompositeOperation = 'lighter';
  ribbon(0, heavy ? 48 : 25, 0, 1, color, 0.13);
  ribbon(0, heavy ? 28 : 14, 0.08, 1, color, 0.42);
  ribbon(-1, heavy ? 14 : 8, 0, 1, color, 0.98);
  ribbon(4, heavy ? 4 : 2, 0.23, 1, '#fff5b9', 0.92);
  ribbon(heavy ? 28 : 17, 2, 0.16, 0.91, color, 0.8);
  ribbon(-17, 2, 0.48, 0.95, color, 0.9);
  g.restore();
}

function spark(g, x, y, r, age, wall, side) {
  if (age < 0 || age > 660) return;
  const pulse = Math.exp(-age / 79),
    rand = randomStream(wall ? 221 : 42);
  g.save();
  g.translate(x, y);
  g.scale(r, r);
  g.globalCompositeOperation = 'lighter';
  g.globalAlpha = pulse;
  glow(g, 0, 0, 245, 204, '#ff822e9d');
  glow(g, 0, 0, 60, 86, '#fff7ce');
  for (let k = 0; k < 14; k++) {
    const a = rand() * TAU,
      L = 32 + rand() ** 3 * 203;
    path(
      g,
      [
        [0, -5],
        [Math.cos(a) * L, Math.sin(a) * L],
        [8, 5],
        [-6, 3],
      ],
      k % 2 ? '#fff5b2' : '#ff9143',
    );
  }
  g.globalAlpha = 1;
  for (let k = 0; k < 91; k++) {
    const speed = 140 + rand() ** 2 * 1310;
    const a = wall ? PI + (rand() - 0.5) * 2.9 : PI * 0.5 + PI * (k % 2) + (rand() - 0.5) * 2.45;
    const T = age - rand() * 40,
      life = 111 + rand() * 389,
      d = (1 - Math.exp(-T / 310)) * 0.31 * speed;
    const thick = rand() ** 2 * 2.6 + 0.48;
    if (T < 0 || T > life) continue;
    const vx = Math.cos(a) * d,
      vy = Math.sin(a) * d;
    const z = T / life;
    g.globalAlpha = (1 - z) ** 1.33;
    const tail = 0.6 + 0.35 * z;
    path(
      g,
      [
        [vx, vy + T * T * 0.00054],
        [vx * tail, vy * tail + T * T * 0.00049],
        [vx - thick, vy + thick + T * T * 0.00054],
      ],
      k % 4 === 0 ? '#ff8b19' : k % 4 === 1 ? '#fffed8' : '#ffca5f',
    );
  }
  for (let k = 0; k < 2; k++) {
    const f = sat((age - 24 * k) / 352);
    if (f <= 0 || f >= 1) continue;
    g.globalAlpha = (1 - f) ** 2 * 0.8;
    g.beginPath();
    g.ellipse(0, 0, (wall ? 0.63 : 0.38) * (40 + 202 * out(f)), 26 + 232 * out(f), side * 0.22, 0, TAU);
    g.lineWidth = (k ? 3 : 9) * (1 - f);
    g.strokeStyle = k ? '#ffe8b6' : '#ffb949';
    g.stroke();
  }
  g.restore();
}
function debris(g, x, age, side, wall) {
  if (age < 0 || age > 670) return;
  const rand = randomStream(71);
  g.save();
  g.translate(x, wall ? 0 : 94);
  for (let k = 0; k < (wall ? 44 : 19); k++) {
    const speed = 85 + rand() * 525,
      a = rand() * (wall ? 2.8 : 1.26) - (wall ? 1.4 : 0.22);
    const t = age * 0.001,
      life = 0.28 + rand() * 0.38,
      size = (wall ? 14 : 9) * rand() + 2;
    if (t > life) continue;
    const dx = side * speed * Math.cos(a) * t,
      dy = -speed * Math.sin(a) * t + 740 * t * t;
    g.globalAlpha = (1 - t / life) * 0.77;
    if (k % 3 === 0) glow(g, dx, Math.min(7, dy), size * 4 + t * 115, size * 2 + t * 46, '#e2b786b1');
    else {
      g.save();
      g.translate(dx, dy);
      g.rotate(t * speed * 0.06);
      path(
        g,
        [
          [-size, 0],
          [0, -size * 0.5],
          [size * 0.51, -2],
          [0, size * 0.6],
        ],
        wall ? '#282126' : '#574035',
        '#ac805a',
        1.2,
      );
      g.restore();
    }
  }
  g.restore();
}
function shatter(g, x, u, side, coin) {
  if (u < 0 || u > 600) return;
  g.save();
  g.translate(x + side * 73, -108);
  const p = sat((u - 95) / 500);
  if (p === 0) {
    draw(g, coin, 0, 0, 57);
    path(
      g,
      [
        [-19, -20],
        [1, -7],
        [-3, 3],
        [19, 20],
      ],
      null,
      '#fffee2',
      3,
    );
  } else {
    const rand = randomStream(13);
    g.globalAlpha = 1 - p;
    for (let n = 0; n < 8; n++) {
      const a = (n * TAU) / 8;
      g.save();
      g.translate(Math.cos(a) * p * 110, Math.sin(a) * p * 91 - p * (1 - p) * 228 + p * p * 148);
      g.rotate(p * (rand() - 0.5) * 13);
      g.beginPath();
      g.moveTo(0, 0);
      g.arc(0, 0, 30, a, a + TAU / 8);
      g.clip();
      draw(g, coin, 0, 0, 58);
      g.restore();
    }
  }
  g.restore();
}
function smear(g, x, y, X, i, opacity) {
  const rand = randomStream(i ? 31 : 91);
  g.save();
  g.translate(x, y);
  g.scale(X > x ? 1 : -1, 1);
  g.globalAlpha = 0.85 * opacity;
  g.globalCompositeOperation = 'lighter';
  const w = Math.abs(X - x);
  for (let k = 0; k < 35; k++) {
    const y = rand() * 160 - 80,
      d = rand() * w,
      V = rand() * 35;
    path(
      g,
      [
        [V, y],
        [d + V, y + rand() * 3],
        [V, y + rand() ** 3 * 6],
      ],
      k % 4 ? palette[i] + '91' : '#fff9e1ad',
    );
  }
  g.restore();
}

// 这两个 V3 刀光预设沿 x 单调前进。预绘完整刀锋，播放时按原贝塞尔曲线
// 裁出已扫过的部分，避免同一帧为每条刃纹重复提交 360 次纹理切片。
async function prepareAttack(project) {
  const { hit, layers, path, token } = project;
  if (project.category !== 'slash') return { hit, render: await prepareRenderer(project) };
  const cuts = layers.filter((l) => l.type === 0 && l.start > hit - 100);
  const blade = surface(800, 480),
    ctx = blade.getContext('2d');
  const full = await prepareRenderer({
    ...project,
    layers: cuts.map((l) => ({ ...l, start: 0, duration: 500, reveal: 24 })),
  });
  ctx.scale(0.8, 0.8);
  ctx.translate(token.pos[0], token.pos[1] + 50);
  full(ctx, 150, 0.8, false);
  const rest = await prepareRenderer({
    ...project,
    layers: layers.filter((l) => l.type !== 0 && l.start >= hit - 100),
  });
  const x = (u) => path[0][0] * (1 - u) ** 2 + 2 * path[1][0] * u * (1 - u) + path[2][0] * u * u;
  const main = cuts.find((l) => l.name === '主刃');
  return {
    hit,
    render(g, t, scale, contact) {
      const age = t - hit;
      const f = sat((t - main.start - Math.min(Math.max(age, 0), project.hold)) / main.duration);
      const a = x(sat((f - 0.36) / 0.64) ** 1.3),
        b = x(sat((f * 100) / main.reveal) ** 2);
      if (b > a) {
        g.save();
        g.globalAlpha = (1 - sat((f - 0.33) / 0.67)) * sat(f * 10);
        g.drawImage(blade, a * 0.8, 0, (b - a) * 0.8, 480, a - token.pos[0], -token.pos[1] - 50, b - a, 600);
        g.restore();
      }
      if (contact) rest(g, t, scale, false);
    },
  };
}
function raster(img) {
  const sprite = surface(400, 400);
  sprite.getContext('2d').drawImage(img, 0, 0, 400, 400);
  return sprite;
}
export async function makeStage(canvas) {
  const g = canvas.getContext('2d', { alpha: false }),
    floor = foundryFloor();
  let shade;
  const art = await Promise.all(
    [assets.left, assets.right].map(async ([body, sword], i) => ({
      rim: rim(i),
      body: raster(await loadImage(body)),
      sword: raster(await loadImage(sword)),
    })),
  );
  const figures = await restoreFigures();
  art.forEach((role, i) => (role.set = figures[i]));
  function readFrame(seq, t) {
    const f = sample(seq, t);
    if (!seq.opt.original) {
      f.hitLead = Math.min(f.step.hit - f.step.ready, fx[f.step.shot ? 3 : 2].hit);
      f.actors.forEach((a, i) => {
        a.action = actionKey(f, i, art[i].set);
        if (a.action === 5) a.gifTime = f.u + f.hitLead;
      });
    }
    return f;
  }
  const coin = await loadImage(assets.coin);
  const fx = await Promise.all(assets.effects.map(prepareAttack));
  // 闪避时只有挥空的刀锋，不播放命中光、破片与接触音。
  function render(seq, t) {
    const frame = readFrame(seq, t);
    const { step: s, actors, shake, u, v, w } = frame;
    const { opt, scene } = seq,
      { dir, wall, moved, contact, shot, solo, win, lose } = s;
    const W = canvas.width,
      H = canvas.height;
    const base = Math.min(H / 544, W / (W < H ? 860 : 1160));
    const { pan, width } = framing(seq, frame, W / (base * CELL));
    const unit = W / (width * CELL);
    const cx = W / 2 + shake * Math.sin(t * 0.105) * unit * 12,
      cy = H * 0.515 + shake * Math.cos(t * 0.079) * unit * 6;
    g.setTransform(1, 0, 0, 1, 0, 0);
    rect(g, 0, 0, W, H, '#0e0c0f');
    g.save();
    g.translate(cx, cy);
    g.scale(unit, unit);
    g.translate(-pan * CELL, 0);
    for (let tile = -1; tile <= 1; tile++) {
      if (Math.abs(3200 * tile - pan * CELL) < 1600 + W / (2 * unit) + 25)
        draw(g, floor, 3200 * tile, 0, 3200, 1200);
    }
    if (opt.grid) {
      for (let k = -7; k <= 8; k++) {
        rect(g, k * CELL, -300, 1, 600, '#ffe2a540');
        rect(g, k * CELL - 12, 95, 24, 1.8, '#ffd9959e');
        rect(g, k * CELL, 83, 1.8, 24, '#ffd9959e');
      }
      for (let k = -1; k <= 1; k++) rect(g, -1550, k * 200 + 100, 3200, 1.2, '#fcdeac47');
    }
    const focus = pan * CELL;
    glow(g, focus - 445, -190, 652, 411, '#2b9ccd38');
    glow(g, focus + 455, 127, 555, 430, '#ff672027');
    glow(g, focus, -28, 530, 294, '#d9b38616');
    if (scene.wall != null) barrier(g, scene.wall * CELL, t);
    const rand = randomStream(717);
    for (let k = 0; k < 70; k++) {
      const x = rand() * 1930 - 965 + focus,
        y = 297 - ((rand() * 620 + t * (0.007 + rand() * 0.047)) % 620);
      const lum = 0.3 + 0.35 * Math.sin(t * 0.007 + k);
      if (lum > 0) {
        g.globalAlpha = lum;
        rect(
          g,
          x + 12 * Math.cos(k + t * 0.002),
          y,
          1 + rand() * 3,
          rand() * 2 + 1,
          k % 3 ? '#ffb450' : '#ffefbb',
        );
      }
    }
    g.globalAlpha = 1;
    if (!opt.original) {
      const dim = sat((t - s.ready) / opt.wind) * (0.24 + 0.12 * (solo ? 1 : 0)) * (1 - sat(v / 240));
      rect(g, focus - W / unit, -H / unit, (2 * W) / unit, (2 * H) / unit, 'rgba(7,3,11,' + dim + ')');
    }
    // 跟随真实轨迹取样残影，反向拖动时间轴也能看到同一帧。
    if (opt.trails && !opt.original) {
      const echoes = [96, 69, 44, 22].map((dt) => readFrame(seq, Math.max(0, t - dt)));
      actors.forEach((o, i) => {
        const distance = (echoes[0].actors[i].x - o.x) * CELL;
        if (Math.abs(distance) < 26) return;
        smear(g, o.x * CELL, o.y * CELL, echoes[0].actors[i].x * CELL, i, sat(Math.abs(distance) / 215));
        echoes.forEach((fr, k) => {
          if (Math.abs(fr.actors[i].x - o.x) < 0.06) return;
          g.save();
          g.globalAlpha = (0.048 + 0.052 * k) * sat(Math.abs(distance) / 110);
          actor(g, art[i], fr.actors[i], true);
          g.restore();
        });
      });
    }
    if (opt.original && s.follow && t >= s.dash && t < s.dash + 240)
      smear(g, s.end[win] * CELL, 0, s.start[win] * CELL, win, 1 - (t - s.dash) / 240);
    if (!opt.original) {
      for (const i of [0, 1])
        if (!solo || win === i) debris(g, s.start[i] * CELL, u + 104, i ? 1 : -1, false);
      if (moved) debris(g, s.end[lose] * CELL, w, -dir, false);
      if (s.follow) debris(g, s.end[win] * CELL, t - s.arrive, -dir, false);
      if (seq.approach && t < 780) debris(g, scene.start[0] * CELL, t - 150, -1, false);
    }
    const spacing = actors[1].x - actors[0].x;
    const hud = opt.rings ? smooth(sat((spacing - 0.82) / 0.175)) : 0;
    for (const [i, pose] of actors.entries()) {
      if (art[i].lastAction !== pose.action || t < art[i].started) {
        art[i].lastAction = pose.action;
        art[i].started = t;
      }
      pose.gifTime ??= t - art[i].started;
    }
    for (const i of win === 0 ? [1, 0] : [0, 1]) actor(g, art[i], actors[i]);
    if (hud)
      actors.forEach((actor, i) => {
        g.save();
        g.translate(actor.x * CELL, actor.y * CELL);
        g.globalAlpha = hud;
        life(g, i, t);
        g.restore();
      });
    const mx = contact * CELL;
    if (opt.fx) {
      // 各招式有自己的命中毫秒。按接触帧倒推起手，避免两边的刀光错拍。
      function effect(key, elapsed, side, x, y, factor, angle = 0) {
        const effect = fx[key];
        const local = effect.hit + elapsed;
        if (local < 0 || local > 835) return;
        g.save();
        g.translate(x, y);
        g.scale(factor * side, factor);
        g.rotate(angle);
        effect.render(g, local, unit * factor, key < 2 && s.reaction !== 'dodge');
        g.restore();
      }
      if (s.reaction) {
        const forward = s.striker === 0 ? 1 : -1;
        if (s.reaction === 'dodge') bladeWake(g, mx, forward, u + 95, s.striker === 1);
        else effect(s.striker === 0 ? 1 : 0, u, forward, mx, 0, 0.42);
        if (s.reaction === 'block' && u >= 0 && u < 250) {
          g.save();
          g.translate(mx, 0);
          g.scale(forward, 1);
          g.globalAlpha = 1 - u / 250;
          g.strokeStyle = '#ffcf80';
          g.lineWidth = 5 * (1 - u / 250);
          g.beginPath();
          g.arc(66, 0, 112 + u * 0.12, PI * 0.69, PI * 1.31);
          g.stroke();
          g.restore();
        }
      } else if (shot) {
        const a = s.start[0] * CELL;
        const pulse = progress(u, -155, 155);
        if (u >= -155 && u < 76) {
          const end = lerp(a, mx, pulse);
          path(
            g,
            [
              [a, -1],
              [end, -4],
              [end, 4],
            ],
            '#ffd785',
          );
          glow(g, end, 0, 120, 35, '#ffe7a1e7');
        }
        effect(3, u, 1, mx, 0, 0.52);
      } else if (solo) {
        effect(2, u, dir, mx, 6, 0.58);
        if (!opt.original) bladeWake(g, mx, dir, u + 68, true, true);
      } else {
        if (!opt.original && moved) bladeWake(g, mx, dir, v + 43, s.index % 2 === 1, s.broken);
        effect(0, u, -1, mx, -5, 0.39, s.index % 2 ? -0.68 : 0.025);
        effect(1, u, 1, mx, -5, 0.37, s.index % 2 ? 0.5 : 0);
      }
    }
    if (s.reaction !== 'dodge' && (opt.fx || !opt.original))
      spark(g, mx, -4, (solo ? 1.18 : 0.88) * (opt.fx ? 1 : 0.64), u, false, dir);
    if (s.broken) shatter(g, mx, u, dir, coin);
    if (wall && w >= 0) {
      const edge = scene.wall * CELL;
      spark(g, edge, 0, 1.45, w, true, -1);
      debris(g, edge, w, -1, true);
      if (w < 400) {
        g.save();
        g.globalAlpha = 1 - w / 400;
        for (let i = 0; i < 3; i++) {
          const x = edge - 24 - i * 43 - 90 * out(w / 400);
          path(
            g,
            [
              [x + 29, -63],
              [x, -13],
              [x + 20, 4],
              [x - 18, 75],
            ],
            null,
            '#ffb234',
            5,
          );
        }
        g.restore();
      }
    }
    g.restore();
    if (!shade || shade.width !== W || shade.height !== H) {
      shade = surface(W, H);
      const vignette = shade.getContext('2d');
      const screen = vignette.createRadialGradient(
        W * 0.5,
        H * 0.53,
        0,
        W * 0.5,
        H * 0.53,
        Math.hypot(W, H) * 0.53,
      );
      screen.addColorStop(0, '#03050b00');
      screen.addColorStop(0.5, '#1008091a');
      screen.addColorStop(1, '#050508d9');
      rect(vignette, 0, 0, W, H, screen);
      rect(
        vignette,
        0,
        0,
        W,
        H,
        gradient(vignette, 0, 0, 0, H, '#07070ae6', '#110d1100', '#00000000', '#00000000', '#070609a3'),
      );
    }
    g.drawImage(shade, 0, 0);
    return frame;
  }
  return { render, art, loadImage };
}
