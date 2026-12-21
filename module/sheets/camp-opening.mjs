export function campOpening(stage, crest, layer, baseDuration) {
  const mark = layer.querySelector('.mark');
  const halo = mark.querySelector('.halo');
  const seams = [...layer.querySelectorAll('.seam')];
  const svg = crest.querySelector('svg');
  mark.append(svg.cloneNode(true));
  let frame, complete, dx, dy;
  const clamp = t => Math.max(0, Math.min(1, t));
  const ease = t => t * t * (3 - 2 * t);

  function align() {
    const { left, top, width, height } = svg.getBoundingClientRect();
    Object.assign(mark.style, {
      left: left+'px', top: top+'px', width: width+'px', height: height+'px',
      color: getComputedStyle(crest).color,
    });
    dx = (innerWidth - width) / 2 - left;
    dy = (innerHeight - height) / 2 - top;
  }

  function finish() {
    cancelAnimationFrame(frame);
    stage.style.removeProperty('clip-path');
    stage.classList.remove('entering');
    stage.inert = false;
    layer.hidden = true;
    complete?.();
    complete = null;
  }

  // 与玩家卡一样直接逐帧绘制。整个开场共用一条时间轴，不依赖窗口的动画队列。
  function paint(t) {
    const grow = 1 - (1 - clamp(t / .24)) ** 3;
    const width = ease(clamp((t - .24) / .20));
    const open = ease(clamp((t - .44) / .56));
    const remaining = 1 - open;
    const scale = 1 + (.08 + 2.92 * grow - 1) * remaining;
    mark.style.transform = `translate3d(${dx * remaining}px,${dy * remaining}px,0) scale(${scale})`;
    mark.style.opacity = grow;
    halo.style.opacity = clamp((1 - t) / .31);
    stage.style.setProperty('clip-path', `inset(${50 * remaining}% 0)`, 'important');
    for (const [i, line] of seams.entries()) {
      line.style.transform = `translateY(${(i ? 50 : -50) * open}vh) scaleX(${width})`;
      line.style.opacity = clamp((1 - t) / .25);
    }
  }

  function play({ manual = false, slow = false } = {}) {
    if (complete) return;
    if (!manual && matchMedia('(prefers-reduced-motion: reduce)').matches) return finish();
    const duration = baseDuration * (slow ? 8 : 2);
    stage.inert = true;
    stage.classList.add('entering');
    layer.hidden = false;
    align();
    paint(0);
    let elapsed = 0, last;
    return new Promise(resolve => {
      complete = resolve;
      const tick = now => {
        // 打开大仓库时，图片解码或窗口挂载可能阻塞首帧，不能把等待时间算成已播放。
        elapsed += Math.min(64, now - (last ?? now));
        last = now;
        if (elapsed >= duration || !stage.isConnected) return finish();
        paint(elapsed / duration);
        frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
    });
  }

  return { play, align, finish, get active() { return stage.inert; } };
}
