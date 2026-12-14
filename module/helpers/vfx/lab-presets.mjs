// V2、V3 共用的图层参数，纵横比和粒子角度等可选字段由 parseProject 补齐。
const PI = Math.PI;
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
// 无版本前缀的模板 ID 已保存在旧技能卡中，保留对应的 V2 生成逻辑。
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
function presetV2(i) {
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

// VFX LAB Offline V3 的九个工程。保留原图层顺序，每项只列出与默认值不同的参数。
// 新模板使用独立 ID，避免覆盖已有技能的同类同序号模板。
export const PRESETS = [
  {
    id: "v3-slash-1", name: "墨金 · 回锋",
    project: {
      version: 3, style: 3, category: "slash", orbit: true,
      path: [[128, 123], [815, 245], [72, 369]], hit: 182, hold: 40, kick: 4,
      layers: [
        layer("接触闪点", 4, "#fffdf0", 113, 182, 109, 1, { angle: -17, blend: 1, glow: 3 }),
        layer("内刃白锋", 11, "#fffdf0", 18, 97, 360, 0, { y: -3, glow: 2, reveal: 33 }),
        layer("主刃", 11, "#ffad58", 44, 97, 360, 0, { glow: 4, reveal: 33 }),
        layer("外缘飞白", 13, "#ffad58", 87, 97, 360, 0, { alpha: 76, reveal: 33 }),
        layer("墨色刃背", 11, "#09060c", 67, 97, 360, 0, { y: 6, reveal: 33 }),
        layer("碎墨拖痕", 13, "#09060c", 128, 97, 360, 0, { alpha: 85, reveal: 33 }),
        layer("掠过飞墨", 15, "#09060c", 25, 177, 435, 2, { angle: 148, count: 19, spread: 566, cone: 48, grain: 322 }),
        layer("掠过飞墨", 15, "#09060c", 25, 177, 435, 2, { angle: -149, count: 19, spread: 566, cone: 48, grain: 323 }),
        layer("横向破风", 13, "#fffdf0", 895, 155, 191, 1, { x: -310, angle: -2, alpha: 94, flat: true }),
        layer("横向破风", 13, "#09060c", 895, 161, 191, 1, { x: -310, alpha: 94, flat: true }),
        layer("横向破风", 13, "#fffdf0", 895, 167, 191, 1, { x: -310, angle: 2, alpha: 94, flat: true }),
        layer("白色切屑", 5, "#fffdf0", 72, 182, 410, 2, { angle: 150, count: 29, spread: 243, cone: 200, grain: 387 }),
        layer("墨滴", 15, "#09060c", 30, 174, 534, 2, { angle: 173, count: 32, spread: 228, cone: 240, grain: 418 }),
        layer("局部余光", 7, "#ffad58", 230, 182, 243, 1, { alpha: 34, blend: 1 }),
      ],
    },
  },
  {
    id: "v3-slash-2", name: "绯红 · 逆切",
    project: {
      version: 3, style: 3, category: "slash", orbit: false,
      path: [[22, 431], [462, 395], [957, 34]], hit: 158, hold: 32, kick: 4,
      layers: [
        layer("接触闪点", 4, "#fffdf0", 113, 158, 109, 1, { angle: -17, blend: 1, glow: 3 }),
        layer("内刃白锋", 11, "#fffdf0", 12, 88, 264, 0, { y: -3, glow: 2, reveal: 33 }),
        layer("主刃", 11, "#ff2539", 32, 88, 264, 0, { glow: 4, reveal: 33 }),
        layer("外缘飞白", 13, "#ff2539", 87, 88, 264, 0, { alpha: 76, reveal: 33 }),
        layer("墨色刃背", 11, "#09060c", 53, 88, 264, 0, { y: 6, reveal: 33 }),
        layer("碎墨拖痕", 13, "#09060c", 128, 88, 264, 0, { alpha: 85, reveal: 33 }),
        layer("细线残留", 14, "#ff2539", 6, 88, 516, 0, { reveal: 19 }),
        layer("白色切屑", 5, "#fffdf0", 72, 158, 410, 2, { angle: -23, count: 29, spread: 243, cone: 200, grain: 263 }),
        layer("墨滴", 15, "#09060c", 30, 150, 534, 2, { angle: -23, count: 32, spread: 228, cone: 240, grain: 294 }),
        layer("局部余光", 7, "#ff2539", 230, 158, 243, 1, { alpha: 34, blend: 1 }),
      ],
    },
  },
  {
    id: "v3-slash-3", name: "霜蓝 · 十字",
    project: {
      version: 3, style: 3, category: "slash", orbit: false,
      path: [[59, 75], [518, 313], [960, 443]], hit: 235, hold: 45, kick: 6,
      layers: [
        layer("接触闪点", 4, "#fffdf0", 113, 235, 109, 1, { angle: -17, blend: 1, glow: 3 }),
        layer("先手反切", 11, "#83ceff", 33, 37, 442, 0, { angle: -46, reveal: 25 }),
        layer("反切细锋", 14, "#fffdf0", 13, 37, 408, 0, { angle: -46, reveal: 27 }),
        layer("接触闪点", 4, "#fffdf0", 76, 125, 109, 1, { angle: -17, blend: 1, glow: 3 }),
        layer("内刃白锋", 11, "#fffdf0", 18, 155, 300, 0, { y: -3, glow: 2, reveal: 33 }),
        layer("主刃", 11, "#83ceff", 39, 155, 300, 0, { glow: 4, reveal: 33 }),
        layer("外缘飞白", 13, "#83ceff", 87, 155, 300, 0, { alpha: 76, reveal: 33 }),
        layer("墨色刃背", 11, "#09060c", 61, 155, 300, 0, { y: 6, reveal: 33 }),
        layer("碎墨拖痕", 13, "#09060c", 128, 155, 300, 0, { alpha: 85, reveal: 33 }),
        layer("细线残留", 14, "#83ceff", 6, 155, 516, 0, { reveal: 19 }),
        layer("白色切屑", 5, "#fffdf0", 72, 235, 410, 2, { angle: 22, count: 29, spread: 243, cone: 200, grain: 356 }),
        layer("墨滴", 15, "#09060c", 30, 227, 534, 2, { angle: 22, count: 32, spread: 228, cone: 240, grain: 387 }),
        layer("局部余光", 7, "#83ceff", 230, 235, 243, 1, { alpha: 34, blend: 1 }),
      ],
    },
  },
  {
    id: "v3-strike-1", name: "琥珀 · 坠地",
    project: {
      version: 3, style: 3, category: "strike", orbit: false,
      path: [[426, 22], [498, 236], [570, 450]], hit: 232, hold: 78, kick: 11,
      layers: [
        layer("接触闪点", 4, "#fffdf0", 206, 232, 109, 1, { angle: -17, blend: 1, glow: 3 }),
        layer("撞击亮核", 8, "#fffdf0", 163, 232, 196, 3, { blend: 1, aspect: 76 }),
        layer("贯力白痕", 11, "#fffdf0", 448, 232, 170, 1, { angle: 74, blend: 1, flat: true }),
        layer("惯性碎纹", 16, "#09060c", 442, 227, 286, 1, { x: -32, y: -110, angle: 70, alpha: 96 }),
        layer("惯性碎纹", 16, "#ff982b", 367, 227, 260, 1, { x: -26, y: -92, angle: 73, alpha: 96 }),
        layer("惯性碎纹", 16, "#fffdf0", 292, 227, 234, 1, { x: -21, y: -73, angle: 76, alpha: 96 }),
        layer("破碎主形", 8, "#ff982b", 331, 232, 249, 3, { angle: -9, glow: 3, aspect: 56 }),
        layer("破碎暗面", 8, "#09060c", 415, 232, 288, 3, { angle: -5, aspect: 52 }),
        layer("冲入亮线", 14, "#fffdf0", 29, 129, 247, 5, { pierce: 1 }),
        layer("重击动势", 11, "#ff982b", 84, 129, 247, 5, { pierce: 1 }),
        layer("惯性拖墨", 13, "#09060c", 194, 129, 247, 5, { pierce: 1 }),
        layer("贴地震波", 9, "#ff982b", 890, 232, 310, 4, { y: 33, glow: 3, aspect: 23 }),
        layer("反弹岩屑", 16, "#09060c", 105, 232, 410, 2, { angle: -90, count: 43, spread: 280, cone: 158, grain: 418 }),
        layer("爆裂白片", 5, "#fffdf0", 76, 232, 292, 2, { count: 55, spread: 183, grain: 449 }),
        layer("碎光", 5, "#ff982b", 89, 232, 410, 2, { count: 41, spread: 229, grain: 480 }),
        layer("外沿断环", 9, "#ff982b", 448, 237, 310, 4, { alpha: 46, aspect: 72 }),
        layer("局部余光", 7, "#ff982b", 371, 232, 243, 1, { alpha: 34, blend: 1 }),
      ],
    },
  },
  {
    id: "v3-strike-2", name: "猩红 · 横撞",
    project: {
      version: 3, style: 3, category: "strike", orbit: false,
      path: [[45, 346], [423, 268], [801, 190]], hit: 170, hold: 51, kick: 8,
      layers: [
        layer("接触闪点", 4, "#fffdf0", 206, 170, 109, 1, { angle: -17, blend: 1, glow: 3 }),
        layer("撞击亮核", 8, "#fffdf0", 163, 170, 196, 3, { blend: 1, aspect: 76 }),
        layer("贯力白痕", 11, "#fffdf0", 448, 170, 170, 1, { angle: -12, blend: 1, flat: true }),
        layer("惯性碎纹", 16, "#09060c", 548, 165, 286, 1, { x: -139, y: 30, angle: -16, alpha: 96 }),
        layer("惯性碎纹", 16, "#ff2636", 473, 165, 260, 1, { x: -120, y: 26, angle: -13, alpha: 96 }),
        layer("惯性碎纹", 16, "#fffdf0", 398, 165, 234, 1, { x: -101, y: 22, angle: -10, alpha: 96 }),
        layer("破碎主形", 8, "#ff2636", 282, 170, 249, 3, { angle: -13, glow: 3, aspect: 59 }),
        layer("破碎暗面", 8, "#09060c", 415, 170, 288, 3, { angle: -9, aspect: 54 }),
        layer("冲入亮线", 14, "#fffdf0", 29, 67, 247, 5, { pierce: 1 }),
        layer("重击动势", 11, "#ff2636", 84, 67, 247, 5, { pierce: 1 }),
        layer("惯性拖墨", 13, "#09060c", 194, 67, 247, 5, { pierce: 1 }),
        layer("迎面压缩", 9, "#fffdf0", 604, 170, 310, 4, { angle: 78, alpha: 80, glow: 3, aspect: 35 }),
        layer("右向碎屑", 16, "#09060c", 139, 170, 410, 2, { angle: -11, count: 39, spread: 345, cone: 72, grain: 418 }),
        layer("爆裂白片", 5, "#fffdf0", 76, 170, 292, 2, { angle: -12, count: 55, spread: 183, grain: 449 }),
        layer("碎光", 5, "#ff2636", 89, 170, 410, 2, { angle: -12, count: 41, spread: 229, grain: 480 }),
        layer("外沿断环", 9, "#ff2636", 448, 175, 310, 4, { angle: -12, alpha: 46, aspect: 96 }),
        layer("局部余光", 7, "#ff2636", 371, 170, 243, 1, { alpha: 34, blend: 1 }),
      ],
    },
  },
  {
    id: "v3-strike-3", name: "紫电 · 上挑",
    project: {
      version: 3, style: 3, category: "strike", orbit: false,
      path: [[180, 447], [443, 297], [706, 147]], hit: 247, hold: 68, kick: 9,
      layers: [
        layer("接触闪点", 4, "#fffdf0", 206, 247, 109, 1, { angle: -17, blend: 1, glow: 3 }),
        layer("撞击亮核", 8, "#fffdf0", 163, 247, 196, 3, { blend: 1, aspect: 76 }),
        layer("贯力白痕", 11, "#fffdf0", 448, 247, 170, 1, { angle: -38, blend: 1, flat: true }),
        layer("惯性碎纹", 16, "#09060c", 490, 242, 286, 1, { x: -100, y: 78, angle: -42, alpha: 96 }),
        layer("惯性碎纹", 16, "#b19aff", 415, 242, 260, 1, { x: -85, y: 66, angle: -39, alpha: 96 }),
        layer("惯性碎纹", 16, "#fffdf0", 340, 242, 234, 1, { x: -70, y: 54, angle: -36, alpha: 96 }),
        layer("破碎主形", 8, "#b19aff", 352, 247, 249, 3, { angle: -38, glow: 3, aspect: 42 }),
        layer("破碎暗面", 8, "#09060c", 415, 247, 288, 3, { angle: -45, aspect: 45 }),
        layer("冲入亮线", 14, "#fffdf0", 29, 144, 247, 5, { pierce: 1 }),
        layer("重击动势", 11, "#b19aff", 84, 144, 247, 5, { pierce: 1 }),
        layer("惯性拖墨", 13, "#09060c", 194, 144, 247, 5, { pierce: 1 }),
        layer("上挑风圈", 9, "#b19aff", 552, 247, 310, 4, { angle: 48, alpha: 80, aspect: 57 }),
        layer("挑飞残片", 16, "#09060c", 114, 247, 410, 2, { angle: -56, count: 43, spread: 305, cone: 76, grain: 418 }),
        layer("向上挥弧", 11, "#b19aff", 55, 151, 287, 0, { angle: -23, reveal: 41 }),
        layer("爆裂白片", 5, "#fffdf0", 76, 247, 292, 2, { angle: -30, count: 55, spread: 183, grain: 480 }),
        layer("碎光", 5, "#b19aff", 89, 247, 410, 2, { angle: -30, count: 41, spread: 229, grain: 511 }),
        layer("外沿断环", 9, "#b19aff", 448, 252, 310, 4, { angle: -30, alpha: 46, aspect: 96 }),
        layer("局部余光", 7, "#b19aff", 371, 247, 243, 1, { alpha: 34, blend: 1 }),
      ],
    },
  },
  {
    id: "v3-thrust-1", name: "黑白 · 破点",
    project: {
      version: 3, style: 3, category: "thrust", orbit: false,
      path: [[984, 240], [493, 250], [2, 260]], hit: 148, hold: 32, kick: 4,
      layers: [
        layer("接触闪点", 4, "#fffdf0", 113, 148, 109, 1, { angle: -17, blend: 1, glow: 3 }),
        layer("贯穿细线", 14, "#fffdf0", 11, 76, 249, 5, { glow: 2, reveal: 36 }),
        layer("黑色锥芯", 12, "#09060c", 82, 76, 225, 5, { reveal: 40 }),
        layer("锐角亮边", 12, "#fffdf0", 123, 76, 225, 5, { glow: 3, reveal: 40 }),
        layer("尖锋残像", 13, "#09060c", 136, 56, 320, 5, { alpha: 80, reveal: 35 }),
        layer("轴线", 14, "#09060c", 35, 68, 326, 5, { reveal: 30 }),
        layer("穿出碎光", 5, "#fffdf0", 83, 148, 303, 2, { angle: 179, count: 30, spread: 224, cone: 55, grain: 232 }),
        layer("墨滴尾迹", 15, "#09060c", 21, 120, 441, 2, { angle: -1, count: 35, spread: 314, cone: 39, grain: 263 }),
        layer("外圈", 9, "#ffcf35", 218, 148, 310, 4, { alpha: 80 }),
        layer("内圈", 9, "#ffe790", 139, 160, 310, 4, { alpha: 80 }),
        layer("局部余光", 7, "#9bcbff", 230, 148, 243, 1, { alpha: 34, blend: 1 }),
      ],
    },
  },
  {
    id: "v3-thrust-2", name: "绯红 · 三连",
    project: {
      version: 3, style: 3, category: "thrust", orbit: false,
      path: [[6, 406], [496, 246], [986, 86]], hit: 236, hold: 35, kick: 5,
      layers: [
        layer("接触闪点", 4, "#fffdf0", 113, 236, 109, 1, { angle: -17, blend: 1, glow: 3 }),
        layer("连刺 1", 12, "#ff2040", 48, 32, 174, 5, { angle: -9 }),
        layer("残针", 14, "#fffdf0", 13, 32, 189, 5, { angle: -9, reveal: 39 }),
        layer("接触闪点", 4, "#fffdf0", 78, 90, 109, 1, { angle: -17, blend: 1, glow: 3 }),
        layer("连刺 2", 12, "#ff2040", 48, 115, 174, 5, { angle: 8 }),
        layer("残针", 14, "#fffdf0", 13, 115, 189, 5, { angle: 8, reveal: 39 }),
        layer("接触闪点", 4, "#fffdf0", 78, 173, 109, 1, { angle: -17, blend: 1, glow: 3 }),
        layer("贯穿细线", 14, "#fffdf0", 11, 164, 249, 5, { glow: 2, reveal: 36 }),
        layer("黑色锥芯", 12, "#09060c", 82, 164, 225, 5, { reveal: 40 }),
        layer("锐角亮边", 12, "#ff2040", 123, 164, 225, 5, { glow: 3, reveal: 40 }),
        layer("尖锋残像", 13, "#ff2040", 136, 144, 320, 5, { alpha: 80, reveal: 35 }),
        layer("轴线", 14, "#09060c", 35, 156, 326, 5, { reveal: 30 }),
        layer("穿出碎光", 5, "#fffdf0", 83, 236, 303, 2, { angle: -18, count: 30, spread: 224, cone: 55, grain: 418 }),
        layer("墨滴尾迹", 15, "#09060c", 21, 208, 441, 2, { angle: 162, count: 35, spread: 314, cone: 39, grain: 449 }),
        layer("局部余光", 7, "#ff2040", 230, 236, 243, 1, { alpha: 34, blend: 1 }),
      ],
    },
  },
  {
    id: "v3-thrust-3", name: "流金 · 音爆",
    project: {
      version: 3, style: 3, category: "thrust", orbit: false,
      path: [[18, 154], [506, 249], [994, 344]], hit: 178, hold: 41, kick: 5,
      layers: [
        layer("接触闪点", 4, "#fffdf0", 113, 178, 109, 1, { angle: -17, blend: 1, glow: 3 }),
        layer("贯穿细线", 14, "#fffdf0", 11, 106, 249, 5, { glow: 2, reveal: 36 }),
        layer("黑色锥芯", 12, "#09060c", 82, 106, 225, 5, { reveal: 40 }),
        layer("锐角亮边", 12, "#ffbd39", 123, 106, 225, 5, { glow: 3, reveal: 40 }),
        layer("尖锋残像", 13, "#ffbd39", 136, 86, 320, 5, { alpha: 80, reveal: 35 }),
        layer("轴线", 14, "#09060c", 35, 98, 326, 5, { reveal: 30 }),
        layer("穿出碎光", 5, "#fffdf0", 83, 178, 303, 2, { angle: 11, count: 30, spread: 224, cone: 55, grain: 232 }),
        layer("墨滴尾迹", 15, "#09060c", 21, 150, 441, 2, { angle: -169, count: 35, spread: 314, cone: 39, grain: 263 }),
        layer("音爆环 1", 9, "#fffdf0", 320, 178, 310, 4, { angle: 101, alpha: 75, aspect: 18 }),
        layer("音爆环 2", 9, "#ffbd39", 287, 164, 310, 4, { x: -142, y: -28, angle: 101, alpha: 75, aspect: 18 }),
        layer("音爆环 3", 9, "#fffdf0", 254, 150, 310, 4, { x: -284, y: -56, angle: 101, alpha: 75, aspect: 18 }),
        layer("音爆环 4", 9, "#ffbd39", 221, 136, 310, 4, { x: -426, y: -84, angle: 101, alpha: 75, aspect: 18 }),
        layer("局部余光", 7, "#ffbd39", 230, 178, 243, 1, { alpha: 34, blend: 1 }),
      ],
    },
  },
];

export function presetById(id) {
  const current = PRESETS.find(p => p.id === id);
  if (current) return current.project;
  const old = /^(slash|strike|thrust)-([1-3])$/.exec(id);
  if (!old) return null;
  const offset = { slash: 0, strike: 3, thrust: 6 }[old[1]];
  return presetV2(offset + Number(old[2]) - 1);
}
