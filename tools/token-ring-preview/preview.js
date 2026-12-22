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
const initial = structuredClone(c);
const defaults = {
  hp: 269,
  max: 269,
  san: 0,
  grid: 100,
  zoom: 340,
  scale: 100,
  tilt: c.tilt,
  radius: c.radius,
  thickness: c.thickness,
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
slider("stats", "san", "理智值", SANITY.min, SANITY.max);
slider("view", "grid", "网格 px", 50, 250);
slider("view", "zoom", "缩放 %", 50, 600);
slider("view", "scale", "立绘 %", 50, 155);
slider("view", "tilt", "倾角 °", 55, 82);
slider("view", "radius", "环半径", 30, 54);
slider("view", "thickness", "环厚度", 6, 25);

const {poly,circle,line,gradient,random,halo} = ringPainter(g,1);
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
function buffs(badge) {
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
    if (power) badge(power, 0, 0, -1);
    badge(count, 0, 0, 1);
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
// Canvas 按照实机网格的两个三角形逐段铺贴，复用相同纹理、时间和裁切范围。
function previewBlood(strip, low) {
  const now = performance.now();
  for (const layer of bloodLayers()) {
    const { image } = layer;
    const shift = bloodShift(layer, now);
    const triangle = (a, b, c, u, end, outer) => {
      const dx = (end - u) * image.width / 2;
      const dy = outer ? -image.height : image.height;
      g.save();
      g.beginPath();
      g.moveTo(a.x, a.y);
      g.lineTo(b.x, b.y);
      g.lineTo(c.x, c.y);
      g.closePath();
      g.clip();
      g.transform((b.x - a.x) / dx, (b.y - a.y) / dx, (c.x - a.x) / dy, (c.y - a.y) / dy, a.x, a.y);
      g.drawImage(image, -(u + shift) * image.width / 2, outer ? -image.height : 0);
      g.restore();
    };
    for (let i = 1; i < strip.length; i++) {
      const a = strip[i - 1], b = strip[i];
      triangle(a.outer, b.outer, a.inner, a.u, b.u, true);
      triangle(b.inner, a.inner, b.outer, b.u, a.u, false);
    }
  }
  if (low) {
    g.globalCompositeOperation = "multiply";
    g.fillStyle = "#ff7474";
    g.fillRect(-100, -100, 200, 200);
  }
}

let animationFrame;
function draw() {
  cancelAnimationFrame(animationFrame);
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
  const paint = ringPainter(g,unit);
  const thresholds = [[50],[60,30],[80,50,20]][$("marks").selectedIndex]
    .map(percent=>({percent, triggered: state.hp*100<=state.max*percent}));
  if (!$("front").checked) paint.ring(state, thresholds, previewBlood);
  figure();
  if ($("front").checked) paint.ring(state, thresholds, previewBlood);
  paint.vitals(state);
  if (isSanityLimit(state.san)) {
    const frame = sanityPulseFrame(state.san, performance.now());
    g.save();
    g.translate(c.pos.san.x, c.pos.san.y);
    g.globalAlpha = frame.alpha;
    g.rotate(frame.rotation);
    g.scale(frame.scale, frame.scale);
    paintSanityPulse(g, state.san, unit);
    g.restore();
  }
  if (state.hp > 0 || isSanityLimit(state.san)) animationFrame = requestAnimationFrame(draw);
  buffs(paint.badge);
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
  $("part").selectedIndex = 0;
  $("buff").selectedIndex = $("marks").selectedIndex = 2;
  $("front").checked = true;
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
$("marks").onchange = $("buff").onchange = $("front").onchange = draw;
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
