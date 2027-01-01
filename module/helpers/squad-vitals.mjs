import {
  TokenRingHUD,
  ringPainter,
  bloodLayers,
  bloodShift,
  sanityPulseFrame,
  paintSanityPulse,
} from "./token-ring-hud.mjs";

// 生命环的数字和理智球画在同一透明层。坐标改为横向队伍条，颜色、刻度和脉冲沿用生命环。
const vitalsScale = 1.25;
const resolution = 3;
const cfg = { ...TokenRingHUD.CFG, pos: { ...TokenRingHUD.CFG.pos } };
cfg.hpFont = 22;
cfg.pos.hp = { x: 29 / vitalsScale, y: 46 / vitalsScale };
cfg.pos.san = { x: 284 / vitalsScale, y: 57 / vitalsScale };
export function drawVitals(button, actor) {
  const canvas = button.querySelector(".vitals");
  const unit = resolution * vitalsScale;
  const g = canvas.getContext("2d");
  g.scale(unit, unit);
  ringPainter(g, unit, cfg).vitals(actor);
  const glow = button.querySelector(".pulse");
  if (!glow) return;
  const ctx = glow.getContext("2d");
  ctx.scale(resolution, resolution);
  ctx.translate(24, 24);
  paintSanityPulse(ctx, actor.san, resolution);
}

// 血条只改变裁切宽度，不拉伸剩余部分的纹理。各行复用同一对反向流动的血纹。
function drawBlood(canvas, now) {
  const ctx = canvas.getContext("2d");
  const { width, height } = canvas;
  for (const layer of bloodLayers()) {
    const stripe = layer.image.width / 2;
    ctx.drawImage(layer.image, bloodShift(layer, now) * stripe, 0, stripe, layer.image.height, 0, 0, width, height);
  }
  if (canvas.classList.contains("low")) {
    ctx.globalCompositeOperation = "multiply";
    ctx.fillStyle = "#ff7474";
    ctx.fillRect(0, 0, width, height);
    ctx.globalCompositeOperation = "source-over";
  }
}

// 一条时间线服务两支队伍。折叠、下线或滚出可视区域的角色无需更新。
export function squadFlow(root) {
  let flowFrame;
  const stop = () => cancelAnimationFrame(flowFrame);
  function refresh() {
    stop();
    const visible = root.querySelectorAll(
      "#roster:not([hidden]) .member:not(.outside), #squad-two:not([hidden]) .member",
    );
    const bars = [];
    const pulses = [];
    for (const button of visible) {
      const bar = button.querySelector(".health canvas");
      const pulse = button.querySelector(".pulse");
      if (bar) bars.push(bar);
      if (pulse) pulses.push(pulse);
    }
    if (!bars.length && !pulses.length) return;
    function paint(now) {
      for (const bar of bars) drawBlood(bar, now);
      for (const pulse of pulses) {
        const { alpha, scale, rotation } = sanityPulseFrame(Number(pulse.dataset.san), now);
        pulse.style.opacity = alpha;
        pulse.style.transform = "scale(" + scale + ") rotate(" + rotation + "rad)";
      }
      flowFrame = requestAnimationFrame(paint);
    }
    paint(performance.now());
  }
  return { refresh, stop };
}
