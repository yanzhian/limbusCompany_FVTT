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
// Match TOTAL's mirrored rows, 300 ms entrance and 100 ms last-coin flash.
function coinRow(g, row, dir, span, t, plan) {
  const { count, dim, shatter } = actionCoins(row, dir < 0 ? 0 : 1, t, plan, breakMs);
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
    if (i === count - 1 && dim) {
      g.filter = 'brightness(.4) saturate(.5)';
      g.shadowBlur = 0;
    }
    if (i === count - 1 && shatter !== null) {
      const k = Math.floor(shatter * 4);
      const [dx, dy, angle] = shake[k].map((v, j) => v + (shake[k + 1][j] - v) * (shatter * 4 - k));
      g.translate(dx, dy);
      g.rotate((angle * Math.PI) / 180);
      g.filter = 'brightness(' + (1 + 1.4 * (1 - Math.abs(2 * shatter - 1))) + ')';
    }
    const d = size * (0.7 + 0.3 * spring);
    g.drawImage(coinImages[row.diceType], -d / 2, -d / 2, d, d);
    g.restore();
  }
}
function badge(g, slot, row, t, plan, win) {
  const sin = sins[row.sin],
    color = sin.color;
  const { value, pop, flash } = score(row, t, plan);
  const dir = slot.dir;
  const lift = pop * 5 + flash * (win ? 11 : 4);
  g.save();
  g.translate(slot.badgeX, slot.badgeY - lift * slot.scale);
  g.scale(slot.scale, slot.scale);
  const span = wingWidth(row);
  const mid = dir * (span / 2 + 44);
  const hot = win && t >= plan.final;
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
  coinRow(g, row, dir, span, t, plan);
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
  g.save();
  g.translate(0, -73);
  g.rotate(-dir * 0.135);
  g.scale(row.faces > 9 ? 0.73 : 0.85, 1.08);
  label(g, '+D' + row.faces, 0, 0, 27, '#ebc796', '#190f0d');
  g.restore();
  g.save();
  g.translate(0, 5);
  const n = t < lead - 90 ? Math.floor((t / 40) * 3) % 10 : value;
  const amount = 1 + pop * 0.26 + flash * (win ? 0.55 : 0.23);
  g.scale(amount * (n > 99 ? 0.79 : 0.91), amount);
  const fill = ramp(g, 0, -35, 0, 35, '#ffffff', hot ? '#fffdef' : '#ffe4c3', hot ? '#ffe7ce' : '#ffd29b');
  digits(g, n, n > 99 ? 63 : 79, fill, hot ? '#ffcf7b' : color);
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
  g.drawImage(categories[row.category].icon, -13, -13, 26, 26);
  g.restore();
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
