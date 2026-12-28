import { dicePlaybackRate } from '../../module/helpers/clash-tempo.mjs';
import { rollPulse, wingWidth } from '../../module/helpers/clash-painter.mjs';
export { wingWidth };
export const defaults = [
  {
    name: '贯穿',
    category: 'pierce',
    sin: 5,
    ap: 1,
    diceType: 'unbreakable',
    faces: 6,
    base: 12,
    rolls: [4, 6],
  },
  {
    name: '燎原斩',
    category: 'slash',
    sin: 0,
    ap: 3,
    diceType: 'default',
    faces: 4,
    base: 8,
    rolls: [3, 2, 4],
  },
];
export const lead = 1000;
export function rollTiming(pair, first = lead) {
  const count = Math.max(...pair.map((p) => p.rolls.length));
  const rollRate = dicePlaybackRate(count);
  const interval = 252 / rollRate;
  const marks = Array.from({ length: count }, (_, i) => first + i * interval);
  return { marks, rollRate };
}
export function timings(pair) {
  const { marks, rollRate } = rollTiming(pair);
  const final = marks.at(-1) + 260;
  const hit = final + 720;
  const allowBreak = !['block', 'counter', 'dodge'].includes(pair[1].category);
  const difference = total(pair[0]) - total(pair[1]);
  const loser = allowBreak && difference !== 0 ? (difference > 0 ? 1 : 0) : -1;
  return { marks, rollRate, final, hit, end: hit + 1630, loser };
}

// The TOTAL judge breaks only the last coin. Sample by time so seeking is reversible.
export function actionCoins(row, side, t, plan, breakMs) {
  const count = Math.max(0, Math.min(12, row.ap));
  const age = t - plan.final;
  const loses = count > 0 && side === plan.loser && age >= 0;
  const broken = loses && age >= breakMs;
  return {
    count: count - Number(broken && row.diceType !== 'unbreakable'),
    dim: broken && row.diceType === 'unbreakable',
    shatter: loses && !broken ? age / breakMs : null,
  };
}
export function total(row) {
  return row.rolls.reduce((a, b) => a + b, row.base);
}
// All values are sampled from the same clock. Scrubbing never rolls new dice.
export function score(row, t, plan) {
  const landed = row.rolls.filter((_, i) => t >= plan.marks[i]);
  const value = landed.reduce((sum, roll) => sum + roll, row.base);
  const age = landed.length ? t - plan.marks[landed.length - 1] : Infinity;
  return {
    value,
    remaining: row.rolls.length - landed.length,
    age,
    pop: rollPulse(age, plan.rollRate),
    flash: rollPulse(t - plan.final),
  };
}
export function layout(w, h, vertical, zoom, offset, rows = defaults) {
  const size = Math.min(w / (vertical ? 940 : 1180), h / (vertical ? 760 : 620));
  const foot = vertical ? [h / 2 - 62 * size, h / 2 + 305 * size] : [h / 2 + 173 * size, h / 2 + 173 * size];
  const gap = (vertical ? 190 + offset : 220) * size;
  const outer = Math.max(...rows.map(wingWidth)) + 70;
  const hud = Math.min(size * zoom, (w / 2 - gap - size * 10) / outer);
  return [-1, 1].map((dir, i) => {
    const x = w / 2 + dir * (vertical ? 0 : 220) * size;
    return {
      x,
      y: foot[i],
      unit: size,
      scale: hud,
      dir,
      badgeX: vertical ? x + dir * gap : x,
      badgeY: Math.max(106 * hud, foot[i] - (vertical ? 114 : 324 + offset) * size),
    };
  });
}
