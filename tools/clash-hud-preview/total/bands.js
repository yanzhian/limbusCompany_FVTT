// Draw the actual TOTAL effect into a transparent strip. Isolate its
// destination-out erosion from the stage, and drive its clock by seek time.
class PreviewEdge extends ClashFlowEdge {
  static P = { ...ClashFlowEdge.P, thick: 9, amp: 4.6, visc: 0.96, tear: 1, hole: 1.1 };
  static _states = new Map();
  static _resize() {} // the strip is sized in design pixels in paint()
  static paint(side, length, time, burstAt) {
    const width = Math.ceil(length);
    let strip = this._states.get(side);
    if (!strip || strip.w !== width) {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = 48;
      strip = { canvas, ctx: canvas.getContext('2d'), w: width, h: 48 };
      this._states.set(side, strip);
    }
    const p = this.P;
    const elapsed = Math.max(0, time - burstAt);
    const burst = Math.min(elapsed, p.burstMs);
    this._phase = (time + burst * (p.burstX - 1)) * 0.006 * p.speed;
    this._thin = 1 - (1 - p.burstT) * (1 - Math.exp(-burst / 60)) * Math.exp((burst - elapsed) / 60);
    this._draw(side);
    return strip.canvas;
  }
}

function drawBands(frame, winner) {
  if (!frame.band) return;
  const { scale, rad, inset, depth } = bandGeometry(w, h, frame, +by('angle').value);
  const len = w / Math.cos(rad) + 64 * scale;
  // Keep drawing only the portion that can touch the viewport.
  const width = Math.min((len / scale) * 1.4, 3200);
  const height = (+by('weight').value / 5) * 34 * scale;
  for (const i of [0, 1]) {
    const upper = i === 1;
    g.save();
    g.translate(upper ? w : 0, upper ? inset : h - inset);
    g.rotate(rad);
    const x = upper ? -len + 32 * scale : -32 * scale;
    const extent = h + w;
    rect(g, x, 0, len, upper ? -extent : extent, '#030203');
    const strip = PreviewEdge.paint(upper ? 'def' : 'atk', width, time, plan.clashes[0] ?? Infinity);
    g.shadowColor = '#ffca5080';
    g.shadowBlur = 7 * scale;
    g.drawImage(strip, x, -height / 2, len, height);
    g.shadowBlur = 0;
    if (winner === i && frame.opacity > 0) {
      g.globalAlpha = frame.opacity;
      const zoom = Math.min(
        scale * (+by('size').value / 100),
        (depth - 8 * scale) / (245 * Math.sin(rad) + 94 * Math.cos(rad)),
      );
      g.scale(zoom, zoom);
      // Place text inside the black corner, with the same baseline angle as the edge.
      g.translate(upper ? -225 : 76, upper ? -82 : 14);
      const flash = Math.max(0, 1 - frame.age / 320);
      g.save();
      g.scale(0.63, 1);
      label(g, 'TOTAL', 45, 13, 25, flash > 0.5 ? '#fff' : '#ffdfae', '#3d170d');
      g.restore();
      g.translate(96, 32);
      const pop = 1 + 0.12 * Math.sin(flash * Math.PI);
      g.scale((frame.amount > 99 ? 0.72 : 0.91) * pop, pop);
      digits(
        g,
        frame.amount,
        59,
        flash > 0.5 ? '#fff' : ramp(g, 0, -30, 0, 30, '#fffef3', '#ffe4ae', '#ffc686'),
        flash > 0.5 ? '#ffc878' : '#b54d24',
      );
    }
    g.restore();
  }
}
