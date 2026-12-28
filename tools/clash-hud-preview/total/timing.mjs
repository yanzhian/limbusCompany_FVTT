const retractMs = 150;

// Use the same event discriminator as ClashTotalFX.playSolo. A solo roll
// (including a reroll) is not sufficient to start a damage band.
export function totalPlan(mode, label, damageLabel) {
  const damage = mode !== 'clash' && label === damageLabel;
  const start = mode === 'damage' && damage ? 0 : 5200;
  const clashes = start ? [2230, 4340] : [];
  // Keep combat timing independent of the two band animations.
  const flatOut = clashes.length ? clashes.at(-1) + retractMs : 0;
  const cutAt = damage ? (clashes.length ? flatOut + 90 : 0) : Infinity;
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
  // Horizontal and diagonal strips never share a visible frame. Only their
  // distance from the edge changes, including on the way back out.
  let band = null;
  let reveal = 0;
  if (time < plan.flatOut) {
    band = 'clash';
    reveal = smooth((plan.flatOut - time) / retractMs);
  } else if (time > plan.cutAt && time < end) {
    band = 'damage';
    reveal = smooth((time - plan.cutAt) / 320) * smooth((end - time) / 320);
  }
  const count = plan.hits.filter((at) => time >= at).length;
  const amount = hits.slice(0, count).reduce((n, v) => n + v, 0);
  const age = count ? time - plan.hits[count - 1] : Infinity;
  const opacity = count ? smooth((end - time - 425) / 210) : 0;
  return { inDamage, band, reveal, count, amount, age, opacity };
}

// Anchor the lower-left / upper-right cuts to the edges of the stage.
// A shallow angle or short viewport must still fit a three-digit score.
export function bandGeometry(width, height, { band, reveal }, angle) {
  const scale = Math.min(width / 1168, height / 600);
  const rad = band === 'damage' ? (angle * Math.PI) / 180 : 0;
  const depth = Math.min(height * 0.4, Math.max(161 * scale, Math.tan(rad) * width * 0.4));
  const target = band === 'damage' ? depth : 32 * scale;
  const offscreen = -28 * scale;
  return { scale, rad, inset: offscreen + (target - offscreen) * reveal, depth };
}
