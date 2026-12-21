const $ = (id) => document.getElementById(id);
const view = document.querySelector("canvas"),
  g = view.getContext("2d");
const loadImage = async (src) => {
  const image = new Image();
  image.src = src;
  await image.decode();
  return image;
};
const [coat, hat, ...icons] = await Promise.all(
  [
    "asset:equipment/流浪武者.webp",
    "asset:equipment/黑兽巳-斗笠.webp",
    "asset:icons/Buff_icon/Custom_buffs/追悼酒.webp",
    "asset:icons/Buff_icon/沉沦.webp",
    "asset:icons/Buff_icon/迅捷.webp",
    "asset:icons/Buff_icon/烧伤.webp",
    "asset:icons/Buff_icon/充能.webp",
    "asset:icons/Buff_icon/震颤.webp",
    "asset:icons/Buff_icon/守护.webp",
  ].map(loadImage),
);
const H = TokenRingHUD,
  c = H.CFG;
const initial = {
  ...c,
  radius: 41,
  thickness: 16,
  tilt: 73,
  startDeg: 90 + 720 / 7,
  arcStart: 5,
  arcEnd: (100 * 4) / 7 - 5,
  pos: {
    ring: { x: 0, y: 39 },
    hp: { x: -40, y: 29 },
    san: { x: 40, y: 29 },
    buff: { x: 0, y: 77 },
  },
  sanSize: 24,
  sanFont: 14,
  hpFont: 16,
  buffIcon: 22,
  buffGap: 6,
};
const defaults = {
  hp: 269,
  max: 269,
  san: 0,
  grid: 100,
  zoom: 340,
  scale: 100,
  tilt: 73,
  radius: 41,
  thickness: 16,
};
let state,
  custom,
  width,
  height,
  unit,
  ox,
  oy,
  selected,
  gray = false,
  guides = false;
const inputs = {};
function slider(panel, k, label, min, max) {
  const wrap = document.createElement("label");
  wrap.innerHTML =
    "<span>" +
    label +
    '</span><input type="range"><input type="number" aria-label="' +
    label +
    '">';
  $(panel).append(wrap);
  const pair = (inputs[k] = [...wrap.querySelectorAll("input")]);
  for (const input of pair) {
    input.min = min;
    input.max = max;
    input.oninput = () => {
      if (input.value === "") return;
      state[k] = Math.max(min, Math.min(max, Math.round(input.valueAsNumber)));
      for (const other of pair) if (input !== other) other.value = state[k];
      draw();
    };
    input.onchange = () => (input.value = state[k]);
  }
}
slider("stats", "hp", "生命值", 0, 500);
slider("stats", "max", "生命上限", 1, 500);
slider("stats", "san", "理智值", -45, 100);
slider("view", "grid", "网格 px", 50, 250);
slider("view", "zoom", "缩放 %", 50, 600);
slider("view", "scale", "立绘 %", 50, 155);
slider("view", "tilt", "倾角 °", 55, 82);
slider("view", "radius", "环半径", 30, 54);
slider("view", "thickness", "环厚度", 6, 25);

function path(points, close = true) {
  g.beginPath();
  points.forEach(({ x, y }, i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
  if (close) g.closePath();
}
const poly = (arr, col) => {
  path(arr.map(([x, y]) => ({ x, y })));
  g.fillStyle = col;
  g.fill();
};
const circle = (x, y, r, col) => {
  g.fillStyle = col;
  g.beginPath();
  g.arc(x, y, r, 0, 2 * Math.PI);
  g.fill();
};
function line(x, y, X, Y, col, w) {
  g.beginPath();
  g.moveTo(x, y);
  g.lineTo(X, Y);
  g.lineWidth = w;
  g.strokeStyle = col;
  g.stroke();
}
function gradient(a, b, colors) {
  const grad = g.createLinearGradient(0, a, 0, b);
  colors.forEach((v, i) => grad.addColorStop(i / (colors.length - 1), v));
  return grad;
}
function random(seed) {
  let s = seed;
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
}
function halo(x, y, r, col) {
  const grad = g.createRadialGradient(x, y, 0, x, y, r);
  grad.addColorStop(0, col);
  grad.addColorStop(1, "transparent");
  circle(x, y, r, grad);
}
function scene() {
  g.fillStyle = gray
    ? "#909090"
    : gradient(0, height, ["#100d14", "#3c1c1c", "#140c12"]);
  g.fillRect(0, 0, width, height);
  if (gray) {
    const grid = 100 * unit;
    for (let x = (ox - grid / 2) % grid; x < width; x += grid)
      line(x, 0, x, height, "#505050", 1);
    for (let y = (oy - grid / 2) % grid; y < height; y += grid)
      line(0, y, width, y, "#505050", 1);
    return;
  }
  const rnd = random(37);
  halo(ox, oy, height * 0.7, "#a9543450");
  for (let i = -6; i <= 8; i++) {
    const y = oy + height * (0.21 + i * 0.102);
    line(0, y, width, y, "#0c070bd9", 3);
    line(0, y + 3, width, y + 3, "#b5634440", 1.4);
    for (let j = -5; j <= 5; j++) {
      const x = ox + width * (j * 0.22 + (i % 2 ? 0.07 : -0.05));
      const X = x + (x - ox) * 0.16;
      line(x, y, X, y + height * 0.102, "#140b1188", 2);
      for (let n = 0; n < 14; n++) {
        const x0 = x + rnd() * width * 0.21,
          y0 = y + height * rnd() * 0.1;
        line(x0, y0, x0 + rnd() * 50, y0, "#f9ad7c0b", rnd() * 3);
      }
    }
  }
  for (let i = 0; i < 45; i++) {
    const x = rnd() * width,
      y = rnd() * height;
    if (Math.abs(x - ox) > width * 0.2)
      line(x, y, x + 2 + rnd() * 7, y - rnd() * 3, "#f6723950", 1.2);
  }
}
function figure() {
  g.save();
  g.scale(state.scale / 100, state.scale / 100);
  if (custom) {
    const ratio = 100 / Math.max(custom.width, custom.height);
    const w = custom.width * ratio,
      h = custom.height * ratio;
    g.drawImage(custom, -w / 2, -h / 2, w, h);
  } else {
    // 示例立绘由仓库中的服装与斗笠组成。
    g.drawImage(coat, -48, -40, 96, 96);
    poly(
      [
        [-11, -30],
        [-10, -24],
        [-8, -20],
        [-4, -18],
        [-1, -17],
        [6, -20],
        [9, -26],
        [8, -32],
        [-5, -35],
      ],
      "#100e10",
    );
    for (let i = 0; i < 4; i++) {
      line(-10 + i, -29, -12 + i, -22 + i * 0.5, "#533d32", 0.4);
      line(8 - i, -29, 10 - i, -21 + i, "#392b28", 0.5);
    }
    poly(
      [
        [-9, -31],
        [7, -31],
        [5, -21],
        [-2, -18],
        [-7, -22],
      ],
      "#2b1e20",
    );
    line(-6, -25, -3, -24.7, "#ffb951", 0.65);
    line(1, -24.7, 4, -25, "#ffb951", 0.65);
    poly(
      [
        [-8, -23],
        [6, -22],
        [4, -18],
        [-2, -16],
      ],
      "#101217",
    );
    line(-7, -22, -1, -20, "#514749", 0.45);
    line(-1, -20, 6, -22, "#514749", 0.45);
    g.drawImage(hat, -30, -61, 60, 60);
  }
  g.restore();
}
function ring() {
  const pct = Math.min(1, state.hp / state.max);
  const pts = H._polyAt(c.radius, 1),
    { segs, total } = H._measure(pts);
  const a = (total * c.arcStart) / 100,
    b = (total * c.arcEnd) / 100;
  g.save();
  g.translate(c.pos.ring.x, c.pos.ring.y);
  const outline = H._ribbon(a, b, 1);
  path(outline);
  g.strokeStyle = "#0b0606";
  g.lineWidth = 2;
  g.stroke();
  g.fillStyle = "#291114";
  g.fill();
  const low = pct <= c.lowAt;
  if (pct > 0) {
    g.save();
    path(H._ribbon(b - (b - a) * pct, b, 1));
    g.clip();
    g.fillStyle = gradient(0, 22, [
      "#48140d",
      low ? "#ba1412" : "#d64117",
      "#6b170f",
      "#ef4918",
    ]);
    g.fillRect(-70, -40, 140, 80);
    const rnd = random(128);
    for (let i = 0; i < 750; i++) {
      const x = rnd() * 110 - 55,
        y = rnd() * 28;
      line(
        x,
        y,
        x + 3 * rnd(),
        y - rnd(),
        i % 3 ? "#1505078f" : "#ffa34570",
        rnd() * 0.7,
      );
    }
    halo(-24, 10, 16, "#ff8e20cc");
    g.restore();
  }
  path(outline);
  g.strokeStyle = "#ff7e3b88";
  g.lineWidth = 0.42;
  g.stroke();
  for (const threshold of [75, 25]) {
    const w = H._walk(pts, segs, b - ((b - a) * threshold) / 100);
    const mark = (d) => H._project({ x: w.x + w.nx * d, y: w.y + w.ny * d }, 1);
    const outer = mark(c.thickness / 2),
      inside = mark(-c.thickness / 2);
    const done = pct * 100 <= threshold;
    const tint = done ? "#766472" : threshold === 75 ? "#ffdc64" : "#ff736a";
    const bright = done ? tint : "#fff8db";
    line(inside.x, inside.y, outer.x, outer.y, tint, 2);
    line(inside.x, inside.y, outer.x, outer.y, bright, 0.85);
    const x = outer.x,
      y = outer.y + 2,
      sign = Math.sign(x);
    if (!done) halo(x, y, 9, tint);
    poly(
      [
        [x, y - 1.6],
        [x + sign * 8, y + 0.55],
        [x + sign * 0.4, y + 1.5],
      ],
      bright,
    );
  }
  g.restore();
}
// 紧排的折角数字采用矢量路径，避免系统字体不同导致数字错位。
const glyphs = [
  "M1 0H6L7 1V15L6 16H1L0 15V1ZM2.6 2.6V13.4H4.4V2.6Z",
  "M0 2L4 0H5.5V16H2.5V4H0Z",
  "M0 1L1 0H6L7 1V7L2.7 10V13.4H7V16H0V9L4.3 6V2.6H2.7V5H0Z",
  "M0 0H6L7 1V7L6 8L7 9V15L6 16H0V13.4H4.3V9.3H1V6.7H4.3V2.6H0Z",
  "M1 0H3.6L2.5 9H4.3V4H7V16H4.3V11.6H0Z",
  "M0 0H7V2.6H2.7V6H6L7 7V15L6 16H1L0 15V12H2.7V13.4H4.3V8.6H0Z",
  "M0 1L1 0H6L7 1V4.7H4.3V2.6H2.7V6.4H6L7 7.4V15L6 16H1L0 15ZM2.7 9V13.4H4.3V9Z",
  "M0 0H7V3L3.5 16H.6L4.2 2.6H0Z",
  "M0 1L1 0H6L7 1V7L6 8L7 9V15L6 16H1L0 15V9L1 8L0 7ZM2.7 2.6V6.7H4.3V2.6ZM2.7 9.3V13.4H4.3V9.3Z",
  "M0 1L1 0H6L7 1V15L6 16H1L0 15V11H2.7V13.4H4.3V9.6H1L0 8.6ZM2.7 2.6V7H4.3V2.6Z",
  "M0 7H7V9.6H0Z",
].map((d) => new Path2D(d));
function digits(n, x, y, h, fill, stroke, glow) {
  const str = String(n),
    k = h / 16;
  g.save();
  g.translate(x, y);
  g.scale(k, k);
  g.translate(-(str.length * 8 - 1) / 2, -8);
  g.lineJoin = "round";
  g.lineWidth = 2;
  g.strokeStyle = stroke;
  g.fillStyle = fill;
  for (let pass = 0; pass < 2; pass++) {
    g.save();
    if (!pass) {
      g.shadowColor = glow;
      g.shadowBlur = 2.3 * unit;
    }
    for (const ch of str) {
      const shape = glyphs[ch === "-" ? 10 : Number(ch)];
      if (pass) g.fill(shape, "evenodd");
      else g.stroke(shape);
      g.translate(8, 0);
    }
    g.restore();
  }
  g.restore();
}
function sanity() {
  const { x, y } = c.pos.san,
    r = c.sanSize / 2;
  g.save();
  g.translate(x, y);
  circle(0, 0, r + 1.2, "#160d08");
  circle(
    0,
    0,
    r + 0.65,
    gradient(-r, r, ["#fff7cb", "#6c4e38", "#d8b66e", "#634833"]),
  );
  circle(0, 0, r, "#221b19");
  const color =
    state.san === 0
      ? "#716f73"
      : "#" + sanityColors(state.san).bg.toString(16).padStart(6, "0");
  circle(0, 0, r - 0.8, color);
  circle(0, 0, r - 0.8, gradient(-r, r, ["#000a", "#ffffff0d", "#210f1777"]));
  const rnd = random(17);
  for (let i = 0; i < 320; i++) {
    const a = rnd() * 6.283,
      d = Math.sqrt(rnd()) * (r - 1);
    circle(
      Math.cos(a) * d,
      Math.sin(a) * d,
      rnd() * 0.4,
      i % 2 ? "#fff7dd4a" : "#110d1157",
    );
  }
  for (let i = 0; i < 12; i++) {
    g.rotate(Math.PI / 6);
    line(0, -r, 0, -r + 1.3, "#f3dbb878", 0.35);
  }
  const red = state.san < 0;
  digits(
    state.san,
    0,
    0,
    Math.min(c.sanFont, 36 / String(state.san).length),
    red ? "#ff9c8c" : "#a5b9ff",
    "#232333",
    red ? "#cc4831" : "#7286ee",
  );
  g.restore();
}
function buffs() {
  const list = [
    [[1, 0]],
    [
      [0, 5],
      [2, 1],
      [0, 2],
      [1, 1],
    ],
    [
      [0, 5],
      [2, 1],
      [0, 2],
      [1, 1],
      [0, 14],
      [3, 2],
      [0, 15],
    ],
    [],
  ][$("buff").selectedIndex];
  const d = c.buffIcon + c.buffGap;
  list.forEach(([power, count], i) => {
    const row = Math.floor(i / c.buffPerRow),
      cols = Math.min(c.buffPerRow, list.length - row * c.buffPerRow);
    const x = c.pos.buff.x + ((i % c.buffPerRow) - (cols - 1) / 2) * d,
      y = c.pos.buff.y + row * d;
    g.save();
    g.translate(x, y);
    if (list.length === 1) {
      // 示例状态徽记
      halo(0, 0, 16, "#efc56866");
      for (const sign of [1, -1]) {
        g.save();
        g.scale(sign, 1);
        poly(
          [
            [0, 1],
            [0, -5],
            [5, -5],
            [10, -10],
            [8, -4],
            [4, 1],
            [9, 9],
            [1, 6],
          ],
          "#a79569",
        );
        poly(
          [
            [0, 1],
            [5, 0],
            [6, 5],
            [0, 8],
          ],
          "#5e5243",
        );
        line(0, 0, 8, -7, "#ffebb3", 0.45);
        g.restore();
      }
      poly(
        [
          [-6, -3],
          [-2, -4],
          [0, -7],
          [2, -4],
          [6, -3],
          [4, 4],
          [0, 7],
          [-4, 4],
        ],
        gradient(-6, 7, ["#cec599", "#887960", "#383640"]),
      );
      line(-5, -1, 5, -1, "#38332a", 1);
      line(0, -4, 0, 5, "#ffebb4", 0.7);
      for (let j = -3; j <= 3; j += 1.5) line(j, 0.3, j, 3, "#423b32", 0.55);
    } else
      g.drawImage(
        icons[i],
        -c.buffIcon / 2,
        -c.buffIcon / 2,
        c.buffIcon,
        c.buffIcon,
      );
    if (power) digits(power, -9, 6, 12, "#fff0c7", "#2a211c", "#fff2b466");
    digits(count, 9, 6, 12, "#fff0d4", "#2a211c", "#fff2b466");
    g.restore();
  });
}
const colors = {
  ring: "#ffcf54",
  hp: "#ff7658",
  san: "#78dfff",
  buff: "#9de597",
};
function helpers() {
  g.save();
  g.lineWidth = 1.3 / unit;
  g.strokeStyle = "#bce9ffbb";
  g.setLineDash([5 / unit, 4 / unit]);
  g.strokeRect(-50, -50, 100, 100);
  g.setLineDash([]);
  line(-52, 0, 52, 0, "#a4ecff99", 1 / unit);
  line(0, -52, 0, 52, "#a4ecff99", 1 / unit);
  circle(0, 0, 5 / unit, "#10232b");
  circle(0, 0, 3 / unit, "#fff");
  for (const [id, p] of Object.entries(c.pos)) {
    line(0, 0, p.x, p.y, colors[id] + "90", 1 / unit);
    circle(p.x, p.y, (id === $("part").value ? 9 : 7) / unit, "#100e0e");
    circle(p.x, p.y, (id === $("part").value ? 7 : 5) / unit, colors[id]);
  }
  g.restore();
}
function draw() {
  c.tilt = state.tilt;
  c.radius = state.radius;
  c.thickness = state.thickness;
  unit = (state.grid * state.zoom) / 10000;
  ox = width / 2;
  oy = height / 2 - ($("buff").selectedIndex === 2 ? 29 : 15) * unit;
  g.setTransform(view.width / width, 0, 0, view.height / height, 0, 0);
  scene();
  g.save();
  g.translate(ox, oy);
  g.scale(unit, unit);
  g.save();
  g.translate(0, 41);
  g.scale(1, 0.28);
  halo(0, 0, 55, "#000e");
  g.restore();
  if (!$("front").checked) ring();
  figure();
  if ($("front").checked) ring();
  digits(
    state.hp,
    c.pos.hp.x,
    c.pos.hp.y,
    c.hpFont,
    "#ef4b20",
    "#260f08",
    "#ff542875",
  );
  sanity();
  buffs();
  if (guides) helpers();
  g.restore();
  const key = $("part").value,
    p = c.pos[key];
  $("read").textContent =
    "中心 (0, 0)　·　一格 " +
    (unit * 100).toFixed(1) +
    " px　·　" +
    $("part").selectedOptions[0].text +
    " (" +
    p.x +
    ", " +
    p.y +
    ")";
}
function sync() {
  const p = c.pos[$("part").value];
  $("x").value = p.x;
  $("y").value = p.y;
  view.style.cursor = guides ? "crosshair" : "default";
  $("read").hidden = !guides;
  $("guide").setAttribute("aria-pressed", guides);
  $("map").setAttribute("aria-pressed", gray);
  draw();
}
function resize() {
  const rect = view.getBoundingClientRect();
  width = rect.width;
  height = rect.height;
  view.width = Math.round(width * devicePixelRatio);
  view.height = Math.round(height * devicePixelRatio);
  draw();
}
function reset() {
  state = {
    ...defaults,
    zoom: Math.min(defaults.zoom, Math.floor(view.clientHeight * 0.55)),
  };
  Object.assign(c, structuredClone(initial));
  for (const [k, pair] of Object.entries(inputs))
    pair.forEach((input) => (input.value = state[k]));
  custom = null;
  guides = gray = false;
  $("buff").selectedIndex = $("part").selectedIndex = 0;
  $("front").checked = false;
  $("file").value = "";
  resize();
  sync();
}
$("reset").onclick = reset;
$("guide").onclick = () => {
  guides = !guides;
  sync();
};
$("map").onclick = () => {
  gray = !gray;
  sync();
};
$("clean").onclick = () => document.body.classList.toggle("clean");
$("part").onchange = () => {
  guides = true;
  sync();
};
$("buff").onchange = $("front").onchange = draw;
for (const axis of ["x", "y"])
  $(axis).oninput = (e) => {
    if (!Number.isFinite(e.target.valueAsNumber)) return;
    c.pos[$("part").value][axis] = e.target.valueAsNumber;
    draw();
  };
window.addEventListener("keydown", (e) => {
  if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
  if (e.code === "KeyG") $("guide").click();
  if (
    e.code === "KeyH" ||
    (e.code === "Escape" && document.body.classList.contains("clean"))
  )
    $("clean").click();
});
view.onpointerdown = (e) => {
  if (!guides) return;
  for (const [key, p] of Object.entries(c.pos)) {
    if (
      Math.hypot(e.offsetX - ox - unit * p.x, e.offsetY - oy - unit * p.y) > 13
    )
      continue;
    selected = key;
    $("part").value = key;
    view.setPointerCapture(e.pointerId);
    sync();
    break;
  }
};
view.onpointermove = (e) => {
  if (!selected) return;
  c.pos[selected] = {
    x: Math.round(((e.offsetX - ox) / unit) * 2) / 2,
    y: Math.round(((e.offsetY - oy) / unit) * 2) / 2,
  };
  sync();
};
view.onlostpointercapture = () => {
  selected = null;
};
$("file").onchange = async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const src = URL.createObjectURL(file);
  try {
    custom = await loadImage(src);
    draw();
    $("msg").textContent = file.name;
  } catch {
    $("msg").textContent = "图片读取失败，请换一张 PNG 或 WebP。";
  } finally {
    URL.revokeObjectURL(src);
  }
};
function download(name, blob) {
  const a = document.createElement("a");
  a.download = name;
  a.href = typeof blob === "string" ? blob : URL.createObjectURL(blob);
  document.body.append(a);
  a.click();
  a.remove();
  if (typeof blob !== "string")
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
$("save").onclick = () =>
  download(
    "Token-Ring.json",
    new Blob(
      [
        JSON.stringify(
          {
            baseCell: 100,
            scene: state,
            offsets: c.pos,
            ring: {
              sides: c.sides,
              startDeg: c.startDeg,
              arcStart: c.arcStart,
              arcEnd: c.arcEnd,
              persp: c.persp,
            },
            front: $("front").checked,
            buffs: $("buff").selectedIndex,
          },
          null,
          2,
        ),
      ],
      { type: "application/json" },
    ),
  );
$("shot").onclick = () => download("Token-Ring.png", view.toDataURL());
reset();
new ResizeObserver(resize).observe(view);
