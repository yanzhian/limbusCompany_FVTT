// Use the same event discriminator as ClashTotalFX.playSolo. A solo roll
// (including a reroll) is not sufficient to start a damage band.
export function totalPlan(mode, label, damageLabel) {
  const damage = mode !== 'clash' && label === damageLabel;
  const start = mode === 'damage' && damage ? 0 : 5200;
  const clashes = start ? [2230, 4340] : [];
  const hits = damage ? [start + 650, start + 1640, start + 2630] : [];
  const end = damage ? start + 4400 : start;
  return { start, clashes, hits, end, cues: [...clashes, ...hits] };
}

export function totalFrame(plan, time, hits) {
  const smooth = (v) => {
    const n = Math.min(1, Math.max(0, v));
    return n * n * (3 - 2 * n);
  };
  const { start, end } = plan;
  const inDamage = plan.hits.length > 0 && time >= start;
  const tilt = inDamage ? smooth((time - start) / 400) * smooth((end - time) / 430) : 0;
  const count = plan.hits.filter((at) => time >= at).length;
  const amount = hits.slice(0, count).reduce((n, v) => n + v, 0);
  const age = count ? time - plan.hits[count - 1] : Infinity;
  const opacity = count ? smooth((end - time - 425) / 210) : 0;
  return { inDamage, tilt, count, amount, age, opacity };
}

// Anchor the lower-left / upper-right cuts to the edges of the stage.
// A shallow angle or short viewport must still fit a three-digit score.
export function bandGeometry(width, height, tilt, angle) {
  const scale = Math.min(width / 1168, height / 600);
  const rad = (angle * Math.PI) / 180;
  const depth = Math.min(height * 0.4, Math.max(161 * scale, Math.tan(rad) * width * 0.4));
  const pad = 32 * scale;
  return { scale, rad: rad * tilt, inset: pad + (depth - pad) * tilt, depth };
}
