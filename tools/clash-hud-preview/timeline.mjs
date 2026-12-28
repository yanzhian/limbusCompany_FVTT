export const defaults = [
  { name: '燎原斩', category: 'slash', sin: 0, faces: 6, base: 12, rolls: [4, 6] },
  { name: '断潮一闪', category: 'pierce', sin: 4, faces: 4, base: 8, rolls: [3, 2, 4] },
];
export const lead = 450,
  interval = 480;
export function timings(pair) {
  const count = Math.max(...pair.map((p) => p.rolls.length));
  const marks = Array.from({ length: count }, (_, i) => lead + (i + 1) * interval);
  const final = marks.at(-1) + 260;
  const hit = final + 720;
  return { marks, final, hit, end: hit + 1630 };
}
export function total(row) {
  return row.rolls.reduce((a, b) => a + b, row.base);
}
// All values are sampled from the same clock. Scrubbing never rolls new dice.
export function score(row, t, plan) {
  let value = row.base;
  const dice = row.rolls.map((roll, i) => {
    const age = t - plan.marks[i];
    if (age >= 0) value += roll;
    const rolling = age >= -interval && age < 0;
    const flicker = 1 + ((Math.floor((age + interval) / 52) * (row.faces - 1) + i * 3 + roll) % row.faces);
    return { age, rolling, number: age >= 0 ? roll : rolling ? flicker : null };
  });
  const latest = dice.filter((d) => d.age >= 0).at(-1);
  const pulse = (age) =>
    age >= 0 && age < 270 ? Math.sin(Math.PI * Math.pow(age / 270, 0.62)) * (1 - age / 270) : 0;
  return { value, dice, pop: pulse(latest?.age), flash: pulse(t - plan.final) };
}
export function wingWidth(row) {
  return Math.max(162, Math.min(224, 35 + row.name.length * 24), row.rolls.length * 32);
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
      badgeY: Math.max(96 * hud, foot[i] - (vertical ? 114 : 324 + offset) * size),
    };
  });
}
