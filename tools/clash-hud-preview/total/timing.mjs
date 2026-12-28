export { bandGeometry } from '../../../module/helpers/clash-painter.mjs';
import { lead, interval, score } from '../timeline.mjs';
import { bandFrame, retractMs, gapMs } from '../../../module/helpers/clash-painter.mjs';
// Use the same event discriminator as ClashTotalFX.playSolo. A solo roll
// (including a reroll) is not sufficient to start a damage band.
export function totalPlan(mode, label, damageLabel) {
  const damage = mode !== 'clash' && label === damageLabel;
  const start = mode === 'damage' && damage ? 0 : 5200;
  const clashes = start ? [2230, 4340] : [];
  // Keep combat timing independent of the two band animations.
  const flatOut = clashes.length ? clashes.at(-1) + retractMs : 0;
  const cutAt = damage ? (clashes.length ? flatOut + gapMs : 0) : Infinity;
  const hits = damage ? [start + 2470, start + 3190, start + 3910] : [];
  const end = damage ? start + 5200 : start;
  return { start, flatOut, cutAt, clashes, hits, end, cues: [...clashes, ...hits] };
}

export function rollPlan(row, second, replay) {
  const first = second && !replay ? 140 : lead;
  const marks = row.rolls.map((_, i) => first + interval * i);
  return { marks, final: replay ? Infinity : second ? 1180 : 2230 };
}

// The power preview and the winner badge sample exactly the same dice.
export function withPower(frame, row, since, clash) {
  if (!frame.inDamage || frame.count) return frame;
  const { value, age } = score(row, since, clash);
  return { ...frame, power: true, amount: value, age, opacity: frame.reveal };
}

export function totalFrame(plan, time, hits) {
  const smooth = (v) => {
    const n = Math.min(1, Math.max(0, v));
    return n * n * (3 - 2 * n);
  };
  const { start, end } = plan;
  const inDamage = plan.hits.length > 0 && time >= start;
  const { band, reveal } = bandFrame(time, plan.flatOut, plan.cutAt, end);
  const count = plan.hits.filter((at) => time >= at).length;
  const amount = hits.slice(0, count).reduce((n, v) => n + v, 0);
  const age = count ? time - plan.hits[count - 1] : Infinity;
  const opacity = count ? smooth((end - time - 425) / 210) : 0;
  return { inDamage, band, reveal, count, amount, age, opacity };
}
