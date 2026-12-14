// VFX LAB Offline v2 原始预设，顺序与编辑器的模板菜单一致。
const PI = Math.PI;
export const PRESETS = [
  "墨金 · 断流",
  "绯红 · 逆刃",
  "霜蓝 · 双月",
  "琥珀 · 震地",
  "猩红 · 崩裂",
  "紫电 · 重压",
  "冰蓝 · 贯穿",
  "血色 · 连刺",
  "流金 · 螺旋",
].map((name, i) => ({ name, id: ["slash", "strike", "thrust"][Math.floor(i / 3)] + "-" + ((i % 3) + 1) }));
const layer = (name, tex, color, w, start, duration, type = 0, more = {}) => ({
  name,
  tex: "t" + tex,
  color,
  w,
  start,
  duration,
  type,
  x: 0,
  y: 0,
  angle: 0,
  alpha: 100,
  blend: 0,
  glow: 0,
  show: true,
  tint: true,
  reveal: 42,
  count: 68,
  spread: 340,
  ...more,
});
function attack(i) {
  const strike = i < 6,
    v = i % 3,
    color = ["#ffad36", "#ff345b", "#ac83ff", "#33c9ff", "#ff345e", "#ffc052"][i - 3],
    white = "#fff8df",
    black = "#080610";
  const path = strike
    ? [
        [160, 250],
        [425, 250],
        [690, 250],
      ]
    : [
        [
          [50, 250],
          [490, 250],
          [930, 250],
        ],
        [
          [55, 396],
          [490, 250],
          [925, 104],
        ],
        [
          [64, 182],
          [500, 250],
          [936, 318],
        ],
      ][v];
  const h = strike ? [210, 165, 255][v] : 200;
  const L = [],
    put = (...a) => L.push(layer(...a));
  const P = { version: 2, category: strike ? "strike" : "thrust", hit: h, path, layers: L };
  put("命中闪光", 4, white, strike ? 295 : 196, h, 189, 1, { angle: v * 23 - 12, glow: 10, blend: 1 });
  if (strike) {
    put("碎裂白芯", 8, white, [187, 148, 214][v], h, 255, 3, { angle: 16, blend: 1, glow: 8 });
    put(["震地爆裂", "猩红崩裂", "重力爆裂"][v], 8, color, [390, 335, 435][v], h - 12, 381, 3, {
      glow: 14,
      angle: v * 42,
    });
    put("冲击波", 9, color, [540, 510, 630][v], h, 490, 4, {
      blend: 1,
      glow: 6,
      aspect: [88, 43, 100][v],
      angle: v === 1 ? -29 : 0,
    });
    if (v === 2) put("二次震荡", 9, white, 462, h + 55, 356, 4, { glow: 8, alpha: 70 });
    if (v === 1)
      put("斜向重击", 10, color, 92, 48, 313, 5, {
        angle: -30,
        length: 520,
        pierce: 48,
        reveal: 37,
        glow: 13,
      });
    if (v === 0) put("地面气浪", 9, "#ffa23c", 661, h + 20, 516, 4, { y: 90, aspect: 18, alpha: 80 });
    put("飞散碎金", 5, color, 85, h - 15, 650, 2, { count: 106, spread: 254, glow: 6, blend: 1 });
    put("黑色破片", 8, black, 516, h - 17, 431, 3, { angle: -21 });
    put("冲击蓄力", 9, color, 384, 10, h, 4, { inward: true, alpha: 65, glow: 5 });
  } else {
    const angle = (Math.atan2(path[2][1] - path[0][1], path[2][0] - path[0][0]) * 180) / PI;
    put("贯穿白芯", 10, white, 18, 96, 429, 5, { blend: 1, reveal: 36, glow: 9 });
    put(["冰蓝贯穿", "血色连刺", "金色螺旋"][v], 10, color, [65, 48, 85][v], 72, 490, 5, {
      reveal: 40,
      glow: 13,
    });
    if (v === 1)
      for (let k of [-1, 1])
        put("连刺残光", 10, color, 37, 100 + k * 46, 434, 5, {
          angle: 5 * k,
          y: k * 26,
          glow: 8,
          reveal: 39,
        });
    for (let k = 0; k < (v === 2 ? 4 : 1); k++)
      put("气浪 " + (k + 1), 9, k % 2 ? white : color, 338 - 32 * k, h - 23 + k * 17, 365, 4, {
        angle: angle + 90,
        aspect: 24,
        x: Math.round(-145 * k * Math.cos((angle * PI) / 180)),
        y: Math.round(-145 * k * Math.sin((angle * PI) / 180)),
        glow: 9,
        alpha: 85,
      });
    put("定向火花", 5, color, 99, h - 25, 550, 2, { cone: 68, angle, spread: 284, count: 92, glow: 6 });
    put("高速掠影", 3, color, 171, 64, 542, 5, { alpha: 67, reveal: 37 });
    put("暗色拖尾", 10, black, 115, 60, 565, 5, { y: 5, reveal: 35 });
  }
  put("飞墨", 6, black, 92, h - 60, 690, 2, { count: 50, spread: 220 });
  put("余晖", 7, color, 565, h - 33, 619, 1, { alpha: 52, blend: 1 });
  return P;
}
export function preset(i) {
  if (i >= 3) return attack(i);
  let col = ["#ffaf39", "#ff3155", "#5baaff"][i];
  const P = {
    version: 1,
    category: "slash",
    hit: 270,
    path:
      i === 1
        ? [
            [120, 88],
            [485, 492],
            [905, 270],
          ]
        : [
            [86, 330],
            [530, 485],
            [913, 46],
          ],
    layers: [
      layer("白热锋线", 1, "#fffce0", 38, 128, 383, 0, { glow: 9, blend: 1 }),
      layer("金色刀光", 0, col, 78, 95, 544, 0, { glow: 16, reveal: 34 }),
      layer("命中星芒", 4, "#fff4c7", 345, 270, 246, 1, { angle: -15, blend: 1, glow: 9 }),
      layer("飞溅火星", 5, col, 71, 254, 690, 2, { blend: 1, glow: 5, count: 102 }),
      layer("弧形流丝", 3, col, 202, 68, 633, 0, { y: -8, reveal: 35 }),
      layer("墨迹飞散", 6, "#060509", 85, 172, 683, 2, { count: 74 }),
      layer("墨色底纹", 2, "#060507", 147, 50, 650, 0, { y: 12, reveal: 35 }),
      layer("余光", 7, col, 540, 110, 652, 1, { blend: 1, alpha: 46 }),
    ],
  };
  P.layers.unshift(P.layers.splice(2, 1)[0]);
  P.layers.splice(1, 0, P.layers.splice(3, 1)[0]);
  if (i === 2)
    P.layers.splice(
      4,
      0,
      layer("回旋副刃", 0, "#88dbff", 46, 157, 563, 0, { angle: 22, y: -30, reveal: 30, glow: 14 }),
    );
  if (i) P.layers[3].name = i === 1 ? "赤红刀光" : "霜蓝刀光";
  return P;
}
