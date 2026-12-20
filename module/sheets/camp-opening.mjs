export function campOpening(stage, crest, layer, baseDuration) {
  const mark = layer.querySelector('.mark');
  mark.append(crest.querySelector('svg').cloneNode(true));
  const duration = baseDuration * 2; // 营地按角色卡开场的半速播放。
  let animations = [];
  const reveal = { offset: .44, easing: 'cubic-bezier(.46,0,.2,1)' };

  function finish() {
    for (const animation of animations) animation.cancel();
    animations = [];
    stage.classList.remove('entering');
    stage.inert = false;
    layer.hidden = true;
  }

  function logoFrames() {
    // 实际落点包含舞台缩放。独立图层让篝火穿过横线时不受舞台裁切。
    const { left, top, width, height } = crest.querySelector('svg').getBoundingClientRect();
    Object.assign(mark.style, {
      left: left+'px', top: top+'px', width: width+'px', height: height+'px',
      color: getComputedStyle(crest).color,
    });
    const center = 'translate(' + ((innerWidth-width)/2-left) + 'px,' + ((innerHeight-height)/2-top) + 'px)';
    const peak = center+' scale(3)';
    const grow = 'cubic-bezier(.27,.45,.32,1)';
    return [
      { transform: center+' scale(.08)', opacity: 0, easing: grow },
      { offset: .24, transform: peak, opacity: 1 },
      { ...reveal, transform: peak },
      { transform: 'translate(0,0) scale(1)' },
    ];
  }

  function align() {
    // 保留已播放的进度，窗口的 resize 通知只更新篝火的起终点。
    const logo = animations.find(a => a.effect.target === mark);
    if (logo) logo.effect.setKeyframes(logoFrames());
  }

  function play({ manual = false, slow = false } = {}) {
    if (animations.length) return;
    if (!stage.animate || (!manual && matchMedia('(prefers-reduced-motion: reduce)').matches)) {
      finish();
      return;
    }
    stage.inert = true;
    stage.classList.add('entering');
    layer.hidden = false;

    const animate = (el, frames) => animations.push(el.animate(frames, {
      duration: slow ? duration * 4 : duration, fill: 'both',
    }));

    animate(mark, logoFrames());
    animate(mark.querySelector('.halo'), [
      { opacity: 1 }, { offset: .69, opacity: 1 }, { opacity: 0 },
    ]);

    // 两道边线起初重合。展开时与裁切边缘共用起点和缓动曲线，仓库本身保持原尺寸。
    const closed = 'inset(50% 0px)';
    animate(stage, [
      { clipPath: closed }, { ...reveal, clipPath: closed }, { clipPath: 'inset(0% 0px)' },
    ]);
    layer.querySelectorAll('.seam').forEach((line, i) => {
      const start = 'translateY(0) scaleX(0)';
      animate(line, [
        { transform: start, opacity: 1 },
        { offset: .24, transform: start, easing: 'cubic-bezier(.52,0,.4,1)' },
        { ...reveal, transform: 'translateY(0) scaleX(1)' },
        { offset: .75, opacity: 1 },
        { transform: 'translateY('+(i ? 50 : -50)+'vh) scaleX(1)', opacity: 0 },
      ]);
    });
    const run = animations;
    const done = () => { if (run === animations) finish(); };
    return Promise.all(run.map(a => a.finished)).then(done, done);
  }

  return { play, align, finish, get active() { return stage.inert; } };
}
