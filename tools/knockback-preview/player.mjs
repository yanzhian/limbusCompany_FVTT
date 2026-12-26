import { defaults, scenes, sequence, advanceTime, MAX_COMBO } from './motion.mjs';
import { makeStage } from './stage.mjs';
import { setupEditor } from './editor.mjs';
import { actionName, selectSlot } from './actions.mjs';
const el = (s) => document.getElementById(s),
  all = (s) => Array.from(document.querySelectorAll(s));
const paths = {
  tune: 'M3 6H6M11 6H21M3 17H13M18 17H21M6 4H11V9H6ZM13 14H18V19H13Z',
  play: 'M6 4L20 12L6 20Z',
  pause: 'M6 4H9V20H6ZM15 4H18V20H15Z',
  repeat: 'M3 11V8Q3 5 6 5H20L16 1M21 13V16Q21 19 18 19H4L8 23',
  reset: 'M4 10A8 8 0 1 1 5 17M4 3V10H11',
  next: 'M19 4V20M5 5L15 12L5 19Z',
  back: 'M5 4V20M19 5L9 12L19 19Z',
  sound: 'M2 9H6L12 4V20L6 15H2ZM16 9Q19 12 16 15M19 5Q26 12 19 19',
  mute: 'M2 9H6L12 4V20L6 15H2ZM16 9L22 15M22 9L16 15',
};
const svg = (name) =>
  '<svg aria-hidden="true" viewBox="0 0 24 24" fill="' +
  (['play', 'pause'].includes(name) ? 'currentColor' : 'none') +
  '" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="' +
  paths[name] +
  '"/></svg>';
const pressed = (btn, value) => btn.setAttribute('aria-pressed', String(value));
const stamp = (ms) => (ms / 1000).toFixed(2) + 's';
const board = el('board'),
  stage = await makeStage(board);
let scene = 'rush',
  opt = { ...defaults },
  plan = sequence(scenes[scene]),
  time = 0,
  rate = 1,
  playing = true,
  loop = true,
  sound = false,
  context,
  last = 0,
  raf = 0;
all('[data-i]').forEach((i) => (i.outerHTML = svg(i.dataset.i)));
for (const [key, { name }] of Object.entries(scenes)) {
  const btn = document.createElement('button');
  btn.textContent = name;
  btn.dataset.key = key;
  btn.onclick = () => {
    scene = key;
    rebuild();
    play(true);
  };
  el('scenes').append(btn);
}
const fields = [
  ['wind', '蓄力时间', 70, 450, 10, 'ms'],
  ['lunge', '前冲幅度', 30, 140, 5, '%'],
  ['hold', '碰撞停顿', 0, 200, 2, 'ms'],
  ['flight', '击退时间', 120, 500, 10, 'ms'],
  ['chase', '追击时间', 80, 400, 5, 'ms'],
  ['shock', '镜头震动', 0, 100, 5, '%'],
];
for (const [key, name, min, max, step, suffix] of fields) {
  const label = document.createElement('label');
  label.innerHTML =
    '<span>' +
    name +
    '</span><input aria-label="' +
    name +
    '" type="range" id="' +
    key +
    '" min="' +
    min +
    '" max="' +
    max +
    '" step="' +
    step +
    '"><output></output>';
  el('sliders').append(label);
  el(key).oninput = () => {
    opt[key] = +el(key).value;
    opt.original = false;
    rebuild(true);
  };
}
for (const [key, name] of Object.entries({
  trails: '冲刺残影',
  fx: '招式特效',
  rings: '生命环',
  grid: '地面网格',
  fixed: '固定全景',
})) {
  const label = document.createElement('label');
  label.innerHTML = '<input id="' + key + '" type="checkbox">' + name;
  el('checks').append(label);
  el(key).onchange = () => {
    opt[key] = el(key).checked;
    plan.opt[key] = opt[key];
    el('shock').disabled = opt.fixed;
    paint();
  };
}
const sides = all('.side');
const overlay = el('phase').querySelector('strong');
let previous = '';
function paint() {
  const f = stage.render(plan, time),
    s = f.step;
  el('seek').value = Math.round(time);
  el('seek').style.setProperty('--pos', (time / plan.duration) * 100 + '%');
  el('now').textContent = stamp(time);
  for (const [i, side] of sides.entries()) {
    const label = side.querySelector('.running');
    const key = f.actors[i].action;
    const value = key == null ? '' : actionName(key < 5 ? key : selectSlot(stage.art[i].set, key));
    if (label.textContent !== value) label.textContent = value;
  }
  const scored = f.u >= 0,
    crack = f.u >= 95 && s.broken;
  const key = [s.index, scored, crack, f.label].join('|');
  if (key !== previous) {
    previous = key;
    const label = el('seal').querySelector('small');
    const combo = el('combo');
    const showCombo = s.combo > 0 && plan.scene.rounds.length > 1;
    label.hidden = showCombo;
    combo.hidden = !showCombo;
    if (showCombo) {
      combo.querySelector('b').textContent = String(s.combo).padStart(2, '0');
      combo.querySelector('em').textContent = '×' + s.speed.toFixed(2);
      combo.style.setProperty('--progress', (s.combo / MAX_COMBO) * 100 + '%');
      combo.classList.toggle('full', s.combo === MAX_COMBO);
    } else {
      label.textContent = s.solo ? '伤害计算' : s.reaction ? '攻防演练' : '第 ' + (s.index + 1) + ' 次拼点';
    }
    sides.forEach((a, i) => {
      a.querySelector('b').textContent = s.solo && s.lose === i ? '—' : s.points[i];
      a.classList.toggle('dim', scored && s.lose === i);
      const row = a.querySelector('.coins');
      row.replaceChildren();
      const n = s.coins[i] - (crack && i === s.lose ? 1 : 0);
      for (let j = 0; j < s.coins[i]; j++) {
        const item = new Image();
        item.src = assets.coin;
        item.alt = '行动币';
        if (j >= n) item.className = 'gone';
        row.append(item);
      }
    });
    overlay.textContent = f.label;
    if (f.label === '震颤引爆') {
      const icon = new Image();
      icon.src = assets.tremor;
      icon.alt = '';
      overlay.prepend(icon);
    }
  }
  sides.forEach((side, i) => {
    const punch = f.u >= 0 && s.win === i ? 0.26 * Math.exp(-f.u / 170) : 0;
    side.querySelector('b').style.transform = 'scale(' + (0.88 + punch) + ',' + (1 + punch) + ')';
  });
}
function resize() {
  const d = Math.min(window.devicePixelRatio || 1, 2, 1800 / board.clientWidth);
  board.width = Math.max(1, Math.round(board.clientWidth * d));
  board.height = Math.max(1, Math.round(board.clientHeight * d));
  paint();
}
function rebuild(keep = false) {
  const at = plan.list.findIndex((s) => time < s.finish),
    ratio = time / plan.duration;
  const dt = at < 0 ? 0 : time - plan.list[at].hit;
  const selected = scenes[scene];
  // 演练补足平局轮次，保证任意数量的攻击立绘都有一次实际出手机会。
  const extra =
    scene === 'drill'
      ? Math.max(0, ...stage.art.map((a, i) => a.set.slice(5).filter((x) => x.source).length - (4 - i)))
      : 0;
  const rounds = selected.rounds.slice();
  if (extra) rounds.splice(-1, 0, ...Array.from({ length: extra }, () => [16, 16]));
  plan = sequence({ ...selected, rounds }, opt);
  time = keep
    ? at < 0
      ? ratio * plan.duration
      : Math.max(plan.list[at].begin, Math.min(plan.list[at].finish, time === 0 ? 0 : plan.list[at].hit + dt))
    : 0;
  last = 0;
  previous = '';
  all('#scenes button').forEach((b) => pressed(b, b.dataset.key === scene));
  pressed(el('compare'), opt.original);
  el('compare').textContent = opt.original ? '原版位移 ✓' : '原版位移';
  el('compare').title = opt.original ? '返回新版碰撞演出' : '切换到现有的瞬移顺序';
  for (const [key, , , , , suffix] of fields) {
    el(key).value = opt[key];
    el(key).nextElementSibling.textContent = opt[key] + suffix;
  }
  all('#checks input').forEach((input) => (input.checked = opt[input.id]));
  el('shock').disabled = opt.fixed;
  el('end').textContent = stamp(plan.duration);
  el('seek').max = Math.ceil(plan.duration);
  el('marks').innerHTML = plan.list
    .map(
      (s) =>
        '<i style="left:' +
        (100 * s.hit) / plan.duration +
        '%"></i>' +
        (s.wall ? '<i class="wall" style="left:' + (100 * s.land) / plan.duration + '%"></i>' : ''),
    )
    .join('');
  paint();
}
// 只合成接触、风声、碎裂等短音效。音频由手势开启，不读取系统音量。
function events(seq) {
  const list = [];
  for (const s of seq.list) {
    list.push([s.hit - 132 / s.speed, 'wind']);
    if (s.reaction !== 'dodge') list.push([s.hit, s.solo ? 'heavy' : 'hit']);
    if (s.wall) list.push([s.land, 'wall']);
    if (s.broken) list.push([s.hit + 87 / s.speed, 'coin']);
    if (s.follow) list.push([s.dash, 'wind']);
  }
  if (seq.approach) list.push([145, 'wind']);
  return list.sort((a, b) => a[0] - b[0]);
}
function foley(ctx, kind, at) {
  const wind = kind === 'wind',
    coin = kind === 'coin',
    wall = kind === 'wall',
    heavy = kind === 'heavy';
  const len = wind ? 0.17 : coin ? 0.35 : wall ? 0.59 : 0.38;
  const buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * len), ctx.sampleRate),
    a = buffer.getChannelData(0);
  let low = 0;
  const rand = randomStream(482);
  for (let i = 0; i < a.length; i++) {
    const x = i / ctx.sampleRate,
      n = rand() * 2 - 1;
    low += 0.155 * (n - low);
    const clang = Math.sin(x * 9380) + 0.57 * Math.sin(x * 14763) + 0.35 * Math.sin(x * 19100);
    const bang = Math.sin(305 * x + 12 * (1 - Math.exp(-x * 45))) * Math.exp(-x * 17);
    a[i] = wind
      ? low * Math.sin((Math.PI * x) / len) ** 2 * 0.69
      : coin
        ? 0.073 * clang * Math.cos(x * 617) * Math.exp(-x * 10)
        : (wall ? 0.58 : 0.36) * bang +
          (wall ? 1.5 : 0.9) * low * Math.exp(-x * (wall ? 7 : 22)) +
          n * 0.33 * Math.exp(-x * 60) +
          (wall ? 0 : heavy ? 0.044 : 0.09) * clang * Math.exp(-x * 13);
    a[i] *= Math.min(1, (a.length - i) / 180);
  }
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.connect(ctx.destination);
  source.start(at);
}
function frame(now) {
  raf = 0;
  if (!playing) return;
  const from = time;
  if (last) time = advanceTime(plan, time, Math.min(76, now - last), rate);
  last = now;
  if (sound)
    for (const [ms, k] of events(plan)) if (ms > from && ms <= time) foley(context, k, context.currentTime);
  if (time >= plan.duration) {
    if (loop) time %= plan.duration;
    else {
      time = plan.duration;
      play(false);
    }
  }
  paint();
  if (playing) raf = requestAnimationFrame(frame);
}
function play(value) {
  playing = value;
  last = 0;
  if (value && time >= plan.duration) time = 0;
  el('play').innerHTML = value ? svg('pause') + '暂停' : svg('play') + '播放';
  if (playing && !raf) raf = requestAnimationFrame(frame);
  if (!playing) {
    cancelAnimationFrame(raf);
    raf = 0;
  }
}
function seek(ms) {
  play(false);
  time = Math.min(plan.duration, Math.max(ms, 0));
  paint();
}
el('seek').oninput = () => seek(+el('seek').value);
el('play').onclick = () => play(!playing);
el('again').onclick = () => {
  seek(0);
  play(true);
};
el('back').onclick = () => seek(time - 1000 / 60);
el('next').onclick = () => seek(time + 1000 / 60);
el('loop').onclick = () => pressed(el('loop'), (loop = !loop));
el('hit').onclick = () => {
  const hits = plan.list.flatMap((s) => (s.wall ? [s.hit, s.land] : [s.hit]));
  seek((hits.find((h) => h > time + 0.01) ?? hits[0]) + 24);
};
el('sound').innerHTML = svg('mute');
el('sound').onclick = async () => {
  context ??= new AudioContext();
  await context.resume();
  pressed(el('sound'), (sound = !sound));
  el('sound').innerHTML = svg(sound ? 'sound' : 'mute');
};
all('#rates button').forEach(
  (b) =>
    (b.onclick = () => {
      rate = parseFloat(b.textContent);
      all('#rates button').forEach((x) => pressed(x, x === b));
    }),
);
el('compare').onclick = () => {
  opt.original = !opt.original;
  rebuild();
  play(true);
};
function panel(show) {
  el('panel').hidden = !show;
  el('settings').setAttribute('aria-expanded', String(show));
}
el('settings').onclick = () => panel(el('panel').hidden);
el('close').onclick = () => panel(false);
el('save').onclick = () => {
  const payload = { scene, ...opt, speed: rate };
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }));
  link.download = '拼点击退-演出参数.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
};
el('reset').onclick = () => {
  opt = { ...defaults };

  rebuild();
  play(true);
};
const openActions = setupEditor(stage, {
  isPlaying: () => playing,
  play,
  preview(stored) {
    scene = 'drill';
    opt.original = false;
    panel(false);
    rebuild();
    play(true);
    const note = el('pose-message');
    note.hidden = false;
    note.textContent = stored ? '动作已保存到当前浏览器' : '本次预览已应用，浏览器存储不可用，请导出配置';
    clearTimeout(note.timer);
    note.timer = setTimeout(() => (note.hidden = true), stored ? 1400 : 4000);
  },
});
el('costumes').onclick = () => openActions();
all('#pose-links button').forEach((b, i) => (b.onclick = () => openActions(i)));
document.addEventListener('keydown', (e) => {
  if (el('wardrobe').open) return;
  if (e.code === 'Escape') panel(false);
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.target.matches('input') && e.target.id !== 'seek') return;
  const id = { Space: 'play', ArrowLeft: 'back', ArrowRight: 'next', KeyR: 'again', KeyF: 'hit' }[e.code];
  if (id) {
    e.preventDefault();
    el(id).click();
  }
});
document.addEventListener('visibilitychange', () => {
  last = 0;
});
new ResizeObserver(resize).observe(board);
resize();
rebuild();
play(true);
