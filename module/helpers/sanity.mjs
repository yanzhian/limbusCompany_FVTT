// 理智为有符号整数。只有旧存档和百分骰需要换算到旧刻度。
export const SANITY = Object.freeze({ min: -45, max: 45, base: 0, lowMorale: -20, panicCheck: -40 });

export function clampSanity(value) {
  return Math.max(SANITY.min, Math.min(SANITY.max, Math.round(Number(value) || 0)));
}

export function sanityPercent(value) {
  return 100 * (clampSanity(value) - SANITY.min) / (SANITY.max - SANITY.min);
}

// 以中性灰为中心向两端插值。角色卡、快捷栏和生命环共用同一底色。
export function sanityColors(value) {
  const n = clampSanity(value);
  const target = n < 0 ? [183, 40, 50] : [42, 119, 198];
  const t = Math.abs(n) / SANITY.max;
  const rgb = [113, 111, 115].map((v, i) => v + t * (target[i] - v));
  const hex = scale => "#" + rgb.map(v => Math.round(v * scale).toString(16).padStart(2, "0")).join("");
  return { bg: hex(1), border: hex(0.62) };
}
