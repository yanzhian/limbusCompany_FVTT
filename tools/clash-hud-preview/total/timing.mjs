export { bandGeometry } from '../../../module/helpers/clash-painter.mjs';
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
  const hits = damage ? [start + 650, start + 1640, start + 2630] : [];
  const end = damage ? start + 4400 : start;
  return { start, flatOut, cutAt, clashes, hits, end, cues: [...clashes, ...hits] };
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
