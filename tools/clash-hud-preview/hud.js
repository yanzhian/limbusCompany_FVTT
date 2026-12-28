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
      const path = digitPaths()[Number(c)];
      if (pass === 2) g.fill(path, 'evenodd');
      else g.stroke(path);
      g.translate(8, 0);
    }
    g.restore();
  }
  g.restore();
}
function die(g, d, x, y, r) {
  const active = d.number !== null;
  const pop = d.age >= 0 ? 1 - clamp01(d.age / 215) : 0;
  g.save();
  g.translate(x, y - Math.sin(Math.PI * pop) * 6);
  g.scale(1 + pop * 0.28, 1 + pop * 0.28);
  if (pop) halo(g, 0, 0, 35, 34, '#ffdc5c');
  const gold = ramp(g, 0, -r, 0, r, '#ffffcd', '#ffc546', '#ca7113');
  for (const [radius, fill, stroke] of [
    [r, active ? gold : '#1e1615', active ? '#fff2af' : '#876b4d'],
    [r * 0.79, active ? '#fff09a4d' : '#6b533222', active ? '#976021' : '#564331'],
  ]) {
    shape(
      g,
      Array.from({ length: 8 }, (_, j) => [
        Math.cos(((j + 0.5) * tau) / 8) * radius,
        Math.sin(((j + 0.5) * tau) / 8) * radius,
      ]),
      fill,
      stroke,
      1.25,
    );
  }
  if (active) {
    g.scale(d.number > 9 ? 0.8 : 1, 1);
    label(g, d.number, 0, -1, r * 1.18, '#331906', null);
  } else {
    shape(
      g,
      [
        [0, -3],
        [3, 0],
        [0, 3],
        [-3, 0],
      ],
      '#ae905d',
    );
  }
  g.restore();
}
function badge(g, slot, row, t, plan, win) {
  const sin = sins[row.sin],
    color = sin.color;
  const { value, dice, pop, flash } = score(row, t, plan);
  const dir = slot.dir;
  const lift = pop * 5 + flash * (win ? 11 : 4);
  g.save();
  g.translate(slot.badgeX, slot.badgeY - lift * slot.scale);
  g.scale(slot.scale, slot.scale);
  const span = wingWidth(row);
  const mid = dir * (span / 2 + 36);
  const hot = win && t >= plan.final;
  halo(g, 0, 0, 105, 98, color + (hot ? '65' : '35'));
  // The wing is mirrored, while text and die order always read left to right.
  g.save();
  g.scale(dir, 1);
  const edge = span + 48;
  const band = ramp(g, 24, 0, edge, 0, color + 'bb', color, color + 'df', color + '8f');
  shape(
    g,
    [
      [25, -19],
      [edge - 16, -19],
      [edge + 5, 17],
      [24, 17],
    ],
    '#0d080b',
    '#13090c',
    4,
  );
  shape(
    g,
    [
      [23, -19],
      [edge - 22, -19],
      [edge, 16],
      [28, 16],
    ],
    band,
  );
  shape(
    g,
    [
      [28, 0],
      [edge - 11, 0],
      [edge, 16],
      [28, 16],
    ],
    '#12070736',
  );
  shape(
    g,
    [
      [36, 15],
      [edge + 14, 15],
      [edge + 5, 18],
      [33, 18],
    ],
    color,
  );
  shape(
    g,
    [
      [40, -20],
      [edge - 12, -20],
      [edge - 2, -17],
      [38, -17],
    ],
    color,
  );
  shape(
    g,
    [
      [46, -17],
      [edge - 50, -17],
      [42, -15],
    ],
    '#fff6ca98',
  );
  for (let a = 0; a < 3; a++) {
    const x = edge - 17 + a * 8;
    shape(
      g,
      [
        [x, -15],
        [x + 4, -15],
        [x + 20, 12],
        [x + 15, 12],
      ],
      color + (a === 0 ? 'e3' : a === 1 ? '9b' : '5a'),
    );
  }
  g.restore();
  const nameSize = Math.min(22, (span - 20) / row.name.length);
  label(g, row.name, mid, -2, nameSize, '#ffefc8', '#210e0f99');
  const spacing = Math.min(34, (span - 8) / dice.length);
  dice.forEach((d, i) =>
    die(g, d, mid + (i - (dice.length - 1) / 2) * spacing, -43, Math.min(spacing * 0.46, 15)),
  );
  // Keep the modifier readable while the cumulative number punches forward.
  g.save();
  g.scale(dir, 1);
  shape(
    g,
    [
      [-36, -46],
      [-30, -78],
      [32, -78],
      [41, -45],
    ],
    '#100a0c',
    '#13090c',
    3,
  );
  shape(
    g,
    [
      [-36, -46],
      [-30, -78],
      [32, -78],
      [41, -45],
    ],
    ramp(g, 0, -78, 0, -42, color, color + '8c'),
  );
  shape(
    g,
    [
      [-30, -78],
      [31, -78],
      [32, -76],
      [-30, -76],
    ],
    '#fff2cc8a',
  );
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
  g.drawImage(sin.symbol, -38, -39, 76, 76);
  g.globalAlpha = 1;
  g.save();
  g.filter = 'brightness(1.65)';
  g.drawImage(sin.frame, -76, -76, 152, 152);
  g.restore();
  label(g, '+D' + row.faces, 1, -64, row.faces > 9 ? 18 : 22, '#fff0bd', '#15090ac9');
  g.save();
  g.translate(0, 1);
  const n = t < lead - 90 ? Math.floor((t / 40) * 3) % 10 : value;
  const amount = 1 + pop * 0.26 + flash * (win ? 0.55 : 0.23);
  g.scale(amount, amount);
  const fill = ramp(g, 0, -35, 0, 35, '#ffffff', hot ? '#fffdef' : '#ffe4c3', hot ? '#ffe7ce' : '#ffd29b');
  digits(g, n, n > 99 ? 49 : 70, fill, hot ? '#ff9342' : color);
  g.restore();
  g.beginPath();
  g.arc(0, 52, 15, 0, tau);
  g.fillStyle = '#180e11';
  g.fill();
  g.lineWidth = 2;
  g.strokeStyle = color;
  g.stroke();
  g.drawImage(sin.symbol, -11, 41, 22, 22);
  if (hot) {
    const age = t - plan.final;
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
