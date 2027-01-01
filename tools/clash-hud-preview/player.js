const by = (id) => document.getElementById(id);
const stage = by('stage'),
  board = by('board'),
  g = board.getContext('2d');
const still = by('back').getContext('2d');
async function loadImage(src) {
  const image = new Image();
  image.src = src;
  await image.decode();
  return image;
}
const poses = await Promise.all(
  [1, 0].map(async (side) => {
    const art = {};
    for (const i of [0, 3, 5, 6]) {
      art[i] = await loadImage(
        'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(figureSource(side, i)),
      );
    }
    return art;
  }),
);
for (const type of Object.keys(coinImages)) coinImages[type] = await loadImage(coinImages[type]);
for (const category of Object.values(categories)) {
  category.icon = await loadImage(category.icon);
}
for (const sin of sins) {
  sin.frame = await loadImage(sin.frame);
  sin.symbol = await loadImage(sin.symbol);
}
let w,
  h,
  time = 0,
  playing = true,
  speed = 1,
  last = 0;
const form = by('edit'),
  drawer = document.querySelector('aside');
let plan;
function updateProgress() {
  by('seek').value = time;
  by('marks').style.setProperty('--p', (time / plan.end) * 100 + '%');
  by('marks')
    .querySelectorAll('i')
    .forEach((m) => m.classList.toggle('on', time >= +m.dataset.t));
  document.querySelector('time').textContent =
    (time / 1000).toFixed(2) + ' / ' + (plan.end / 1000).toFixed(2) + ' s';
}
function resize() {
  w = stage.clientWidth;
  h = stage.clientHeight;
  if (!w || !h) return;
  const scale = Math.min(2, devicePixelRatio || 1);
  for (const ctx of [still, g]) {
    ctx.canvas.width = Math.round(w * scale);
    ctx.canvas.height = Math.round(h * scale);
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
  }
  skyline(still, w, h);
  render();
}
function setPlay(b) {
  playing = b;
  last = 0;
  by('play').querySelector('span').textContent = b ? '暂停' : '播放';
  by('play')
    .querySelector('use')
    .setAttribute('href', b ? '#pause-icon' : '#play-icon');
}
function replay() {
  plan = makePlan();
  time = 0;
  by('seek').max = plan.end;
  by('marks').replaceChildren();
  for (const t of plan.cues) {
    const m = document.createElement('i');
    m.dataset.t = t;
    m.style.left = (t / plan.end) * 100 + '%';
    by('marks').append(m);
  }
  setPlay(true);
  render();
}
function tick(now) {
  if (playing) {
    if (last) time = (time + Math.min(100, now - last) * speed) % plan.end;
    last = now;
    render();
  }
  requestAnimationFrame(tick);
}
function toggleDrawer(open) {
  drawer.hidden = !open;
  by('settings').setAttribute('aria-expanded', open);
  resize();
}
by('settings').onclick = () => toggleDrawer(drawer.hidden);
by('close').onclick = () => toggleDrawer(false);
by('play').onclick = () => setPlay(!playing);
by('again').onclick = replay;
by('seek').oninput = (e) => {
  setPlay(false);
  time = +e.target.value;
  render();
};
const speeds = document.querySelectorAll('[data-speed]');
for (const btn of speeds)
  btn.onclick = () => {
    speed = +btn.dataset.speed;
    for (const b of speeds) b.setAttribute('aria-pressed', btn === b);
  };
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') toggleDrawer(false);
  if (e.target.matches('input,select') || e.altKey || e.ctrlKey || e.metaKey) return;
  if (e.code === 'Space') {
    e.preventDefault();
    setPlay(!playing);
  }
  if (e.code === 'KeyR') replay();
  if (['ArrowRight', 'ArrowLeft'].includes(e.key)) {
    e.preventDefault();
    setPlay(false);
    time = Math.min(plan.end, Math.max(0, time + ((e.key === 'ArrowRight' ? 1 : -1) * 1000) / 60));
    render();
  }
});
function start() {
  replay();
  resize();
  new ResizeObserver(resize).observe(stage);
  requestAnimationFrame(tick);
}
