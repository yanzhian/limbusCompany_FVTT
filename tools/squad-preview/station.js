// 静态场景仅用作深色地图的对照。所有图形在本地绘制，无外部资源。
function station(canvas) {
  const w = (canvas.width = 1800),
    h = (canvas.height = 1100);
  const g = canvas.getContext('2d');
  let seed = 913;
  const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  function colors(gradient, palette) {
    palette.forEach((c, i) => gradient.addColorStop(i / (palette.length - 1), c));
    return gradient;
  }
  const gradient = (from, to, ...palette) => colors(g.createLinearGradient(0, from, 0, to), palette);
  const box = (x, y, b, d, color) => {
    g.fillStyle = color;
    g.fillRect(x, y, b, d);
  };
  const path = (d, c) => {
    g.fillStyle = c;
    g.fill(new Path2D(d));
  };
  function line(x, y, u, v, c, t = 1) {
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(u, v);
    g.lineWidth = t;
    g.strokeStyle = c;
    g.stroke();
  }
  function circle(x, y, r, c) {
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fillStyle = c;
    g.fill();
  }
  function halo(x, y, r, t, color) {
    g.save();
    g.translate(x, y);
    g.scale(r, t);
    circle(0, 0, 1, colors(g.createRadialGradient(0, 0, 0, 0, 0, 1), [color, color.slice(0, 7) + '00']));
    g.restore();
  }
  const coal = '#10131a',
    slate = '#212831',
    rim = '#846446';
  box(0, 0, w, 750, gradient(0, 670, '#172333', '#334958', '#647989', '#bf9271', '#ecc385'));
  halo(1150, 612, 510, 540, '#ffe4a387');
  for (let i = 0; i < 120; i++) {
    halo(rand() * w, rand() * 560, 100 + rand() * 300, 12 + rand() * 72, rand() > 0.5 ? '#1c324222' : '#ebdcc616');
  }
  // Distant tiers of slate roofs and smokestacks.
  for (let level = 0; level < 4; level++) {
    const c = ['#6b6a6d', '#515661', '#394352', '#242e39'][level];
    const horizon = 350 + level * 89;
    for (let x = -20; x < w; ) {
      const b = 22 + rand() * (28 + level * 12),
        y = horizon + (rand() - 0.43) * 150;
      box(x, y, b, 744 - y, c);
      box(x - 2, y, b + 4, 5, c);
      if (rand() < 0.6) {
        const t = y - rand() * 52;
        path(`M${x} ${y}l${b / 2} ${t - y} ${b / 2} ${y - t}Z`, c);
        box(x + b / 2 - 1, t - 16, 1, 20, c);
      } else {
        box(x + 5, y - 7, b * 0.7, 8, c);
        box(x + 7, y - 38, b * 0.13, 40, c);
      }
      box(x + b * 0.64, y + 3, b * 0.36, 735 - y, '#1d253638');
      for (let i = x + 6; i < x + b - 5; i += 9)
        for (let j = y + 12; j < 730; j += 13)
          if (rand() > 0.73) box(i, j, 3, 6, rand() > 0.83 ? '#ffd67a95' : '#dda66437');
      x += b - 1;
    }
    if (level === 1) {
      for (const [x, y] of [
        [510, 152],
        [910, 235],
        [964, 195],
        [1006, 267],
        [1321, 178],
      ]) {
        box(x - 26, y + 115, 52, 520 - y, c);
        path(`M${x - 26} ${y + 115}l18 -73 8 -42 8 42 18 73Z`, c);
        box(x - 2, y - 37, 3, 64, c);
        box(x - 9, y - 7, 17, 2, c);
        for (let dx = -20; dx <= 20; dx += 10) {
          box(x + dx - 2, y + 17 + Math.abs(dx) * 4, 4, 199, c);
          box(x + dx - 1, y + 128, 2, 19, '#c29c68');
        }
        for (let k = 0; k < 3; k++) box(x - 30, y + 119 + k * 32, 60, 5, c);
      }
    }
    if (level !== 3) halo(1083, 645, 1300, 370, '#f4b67058');
  }
  for (let i = 0; i < 36; i++) halo(rand() * w, 480 + rand() * 230, 460, 18 + rand() * 31, '#cfb1901a');
  // Suspended wires and the far viaduct.
  for (let i = 0; i < 4; i++) {
    g.beginPath();
    g.moveTo(-10, 87 + i * 15);
    g.quadraticCurveTo(880, 847 - i * 60, 1810, 207 + i * 27);
    g.lineWidth = i === 0 ? 4 : 1.4;
    g.strokeStyle = '#1d222bbb';
    g.stroke();
  }
  box(0, 647, w, 14, coal);
  box(0, 644, w, 2, '#f7b769');
  for (let x = 0; x < w; x += 56) {
    box(x, 653, 6, 88, coal);
    line(x, 660, x + 56, 715, coal, 3);
    line(x, 715, x + 56, 660, coal, 3);
    box(x, 626, 3, 22, coal);
  }
  for (let x = 35; x < w; x += 256) {
    box(x, 560, 5, 105, coal);
    box(x - 15, 558, 35, 5, coal);
    box(x - 11, 565, 25, 4, '#ffcf8c');
    halo(x + 2, 569, 94, 79, '#ff9b3c73');
  }
  // Platform edge, paving blocks and thin puddles.
  box(0, 718, w, h - 718, gradient(718, h, '#1d222b', '#403938', '#262632', '#13151c'));
  for (let i = -14; i < 16; i++) {
    line(970 + i * 73, 718, 970 + i * 183, h, '#0e111bca', 3);
    line(972 + i * 73, 718, 973 + i * 183, h, '#bba57824', 2);
  }
  for (const y of [726, 742, 769, 810, 870, 951, 1062]) {
    box(0, y, w, 4, '#13141aca');
    box(0, y + 4, w, 2, '#aa8e6933');
  }
  for (let i = 0; i < 2600; i++) {
    box(
      rand() * w,
      720 + rand() * 390,
      rand() * 55 + 1,
      rand() * 2 + 0.3,
      rand() > 0.46 ? '#ffcf7f13' : '#0a0b102d',
    );
  }
  for (const x of [748, 1236]) {
    halo(x, 795, 115, 102, '#e988381c');
    for (let i = 0; i < 200; i++)
      box(x - 35 + rand() * 65, 731 + rand() * 184, rand() * 17, rand() * 2, '#ffc36026');
  }
  // Cast iron canopy and riveted braces.
  path('M0 0H1800V162L1650 213 1460 104 630 84 0 241Z', coal);
  for (let i = -2; i < 6; i++) {
    const x = i * 483;
    path(`M${x} 21h483V415Q${x + 241} -106 ${x} 415Z`, '#10151df7');
    g.lineWidth = 4;
    g.strokeStyle = '#54493c';
    g.stroke(new Path2D(`M${x} 449Q${x + 241} -115 ${x + 483} 449`));
    g.lineWidth = 11;
    g.strokeStyle = '#171c25';
    g.stroke(new Path2D(`M${x} 441Q${x + 241} -123 ${x + 483} 441`));
    box(x - 18, 75, 36, 650, coal);
    box(x + 15, 209, 3, 512, '#54493e');
    box(x - 10, 157, 5, 510, slate);
    for (const y of [355, 380, 391, 621, 695, 705, 718]) {
      box(x - 27, y, 54, 10, coal);
      box(x - 27, y, 54, 2, '#534940');
    }
    for (let y = 403; y <= 608; y += 25) circle(x + 4, y, 2.5, '#62554a');
    for (const side of [-1, 1]) {
      g.save();
      g.translate(x, 360);
      g.scale(side, 1);
      path('M0 0L105 -156 120 -162 0 52Z', coal);
      line(0, 26, 104, -149, rim, 1);
      g.restore();
    }
  }
  for (const x of [265, 746, 1234]) {
    box(x - 2, 32, 4, 235, coal);
    path(`M${x - 28} 288l28 -36 28 36Z`, coal);
    box(x - 26, 286, 52, 7, '#493526');
    box(x - 19, 293, 38, 7, '#ffe6ab');
    halo(x, 304, 162, 135, '#ff943c47');
    halo(x, 300, 49, 32, '#ffc662aa');
  }
  // The station clock, deliberately separate from the game HUD.
  box(1422, 216, 166, 14, coal);
  line(1540, 222, 1449, 341, coal, 12);
  box(1557, 222, 8, 95, coal);
  g.save();
  g.translate(1560, 376);
  circle(4, 6, 97, coal);
  circle(0, 0, 95, '#685033');
  circle(0, 0, 92, '#191819');
  circle(0, 0, 82, '#9a733e');
  circle(0, 0, 78, '#171414');
  circle(0, 0, 72, gradient(-72, 72, '#9d7444', '#efc78a', '#bc8447'));
  for (let k = 0; k < 60; k++) {
    line(0, -70, 0, k % 5 ? -66 : -59, coal, k % 5 ? 1 : 3);
    g.rotate(Math.PI / 30);
  }
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = 'bold 13px Georgia,serif';
  g.fillStyle = coal;
  ['XII', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI'].forEach((s, i) => {
    g.fillText(s, 49 * Math.sin((i * Math.PI) / 6), -49 * Math.cos((i * Math.PI) / 6));
  });
  line(0, 0, -27, -22, coal, 6);
  line(-5, 7, 25, -41, coal, 4);
  circle(0, 0, 6, coal);
  halo(0, 0, 149, 150, '#ffb34042');
  g.restore();
  box(0, 0, w, h, '#09101b42');
  const vignette = g.createRadialGradient(1010, 506, 186, 930, 500, 1000);
  box(0, 0, w, h, colors(vignette, ['#10131b0d', '#080c17a3']));
  box(0, 0, w, h, gradient(0, h, '#0c0c11c4', '#09091510', '#120f18aa'));
  for (let i = 0; i < 159; i++) {
    const x = rand() * w,
      y = rand() * h,
      d = rand();
    halo(x, y, d * 8, d * 8, '#ffaa3943');
    circle(x, y, 1.6 * d, '#ffc06099');
  }
}
station(document.getElementById('station'));
