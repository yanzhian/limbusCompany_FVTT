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
  vertical = false,
  zoom = 1,
  offset = 0,
  time = 0,
  playing = true,
  speed = 1,
  last = 0;
let rows = structuredClone(defaults),
  plan = timings(rows);
const form = by('edit'),
  drawer = document.querySelector('aside');
function render() {
  if (!w || !h) return;
  const slots = layout(w, h, vertical, zoom, offset, rows);
  const u = time - plan.hit;
  const best = Math.max(...rows.map(total)),
    tie = total(rows[0]) === total(rows[1]);
  g.clearRect(0, 0, w, h);
  embers(g, w, h, time);
  if (by('grid').checked) {
    const cell = 185 * slots[0].unit;
    for (let x = (w / 2) % cell; x < w; x += cell) rect(g, x, 0, 1, h, '#fff5cf21');
    for (let y = (h / 2) % cell; y < h; y += cell) rect(g, 0, y, w, 1, '#fff5cf21');
    for (const { x, y, badgeX, badgeY, unit } of slots) {
      shape(
        g,
        [
          [badgeX, badgeY],
          [x, y - 92 * unit],
        ],
        null,
        '#ffc264bd',
        1.5,
      );
      rect(g, x - 6, y - 1, 12, 2, '#ffc264');
    }
  }
  slots.forEach((slot, i) => token(g, slot, i, u, time, total(rows[i]) === best, vertical));
  if (!vertical) impact(g, w / 2, h / 2 + 66 * slots[0].unit, u);
  else {
    verticalSlash(g, slots, u);
    impact(g, w / 2, h / 2 + 7 * slots[0].unit, u);
  }
  slots.forEach((slot, i) => badge(g, slot, rows[i], time, plan, !tie && total(rows[i]) === best));
  by('seek').value = time;
  by('marks').style.setProperty('--p', (time / plan.end) * 100 + '%');
  by('marks')
    .querySelectorAll('i')
    .forEach((m) => m.classList.toggle('on', time >= +m.dataset.t));
  const next = plan.marks.findIndex((x) => x > time);
  by('phase').textContent =
    time < lead
      ? '基础值'
      : next >= 0
        ? '第 ' + (next + 1) + ' 骰'
        : u < 0
          ? '威力合计'
          : tie
            ? '平局'
            : rows.find((row) => total(row) === best).name + ' · 拼点胜利';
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
  plan = timings(rows);
  time = 0;
  by('seek').max = plan.end;
  by('marks').replaceChildren();
  for (const t of [...plan.marks, plan.hit]) {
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
function switchView(v) {
  vertical = v;
  by('across').setAttribute('aria-pressed', !v);
  by('down').setAttribute('aria-pressed', v);
  fields.forEach(
    (f, i) => (f.querySelector('legend').textContent = (v ? ['上方', '下方'] : ['左侧', '右侧'])[i] + '技能'),
  );
  render();
}
const fields = rows.map((row, i) => {
  const f = document.createElement('fieldset');
  f.innerHTML =
    '<legend></legend><label class="wide">技能名<input maxlength="12" required></label>' +
    '<label>罪孽<select>' +
    sins.map((s, j) => '<option value="' + j + '">' + s.name + '</option>').join('') +
    '</select></label>' +
    '<label>基础值<input type="number" min="0" max="99" required></label>' +
    '<label>骰数<input type="number" min="1" max="6" required></label>' +
    '<label>面数<input type="number" min="2" max="20" required></label>' +
    '<label class="wide">每骰结果（空格分隔）<input maxlength="24" required></label>' +
    '<label>技能分类<select>' +
    Object.entries(categories)
      .map(([key, item]) => '<option value="' + key + '">' + item.name + '</option>')
      .join('') +
    '</select></label>' +
    '<label>行动值<input type="number" min="0" max="12" required></label>' +
    '<label class="wide">行动币类型<select><option value="default">普通</option><option value="unbreakable">不可摧毁</option></select></label>';
  by('actors').append(f);
  const [name, sin, base, count, faces, rolls] = f.elements;
  function fillResults() {
    rolls.setCustomValidity('');
    if (!count.checkValidity() || !faces.checkValidity()) return;
    const list = rolls.value
      .trim()
      .split(/[\s,，]+/)
      .map(Number);
    rolls.value = Array.from({ length: +count.value }, (_, k) =>
      Math.min(+faces.value, Math.max(1, list[k] || 1)),
    ).join(' ');
  }
  count.onchange = faces.onchange = fillResults;
  rolls.oninput = () => rolls.setCustomValidity('');
  return f;
});
function populate() {
  rows.forEach((row, i) => {
    const [name, sin, base, count, faces, rolls, category, ap, diceType] = fields[i].elements;
    name.value = row.name;
    sin.value = row.sin;
    category.value = row.category;
    ap.value = row.ap;
    diceType.value = row.diceType;
    base.value = row.base;
    count.value = row.rolls.length;
    faces.value = row.faces;
    rolls.value = row.rolls.join(' ');
    rolls.setCustomValidity('');
  });
}
form.onsubmit = (e) => {
  e.preventDefault();
  const next = [];
  for (const f of fields) {
    const [name, sin, base, count, faces, values, category, ap, diceType] = f.elements;
    const rolls = values.value
      .trim()
      .split(/[\s,，]+/)
      .map(Number);
    if (
      rolls.length !== +count.value ||
      rolls.some((n) => !Number.isInteger(n) || n < 1 || n > +faces.value)
    ) {
      values.setCustomValidity('请填写 ' + count.value + ' 个 1 到 ' + faces.value + ' 的整数');
      values.reportValidity();
      return;
    }
    next.push({
      name: name.value.trim() || '未命名',
      sin: +sin.value,
      category: category.value,
      ap: +ap.value,
      diceType: diceType.value,
      base: +base.value,
      faces: +faces.value,
      rolls,
    });
  }
  rows = next;
  toggleDrawer(false);
  replay();
};
form.onreset = (e) => {
  e.preventDefault();
  rows = structuredClone(defaults);
  populate();
  by('size').value = 100;
  by('offset').value = 0;
  by('grid').checked = false;
  updateSize();
  replay();
};
function updateSize() {
  zoom = by('size').value / 100;
  offset = +by('offset').value;
  by('size').nextElementSibling.textContent = by('size').value + '%';
  by('offset').nextElementSibling.textContent = offset;
  render();
}
function toggleDrawer(open) {
  drawer.hidden = !open;
  by('settings').setAttribute('aria-expanded', open);
  resize();
}
by('size').oninput = by('offset').oninput = updateSize;
by('grid').onchange = render;
by('across').onclick = () => switchView(false);
by('down').onclick = () => switchView(true);
by('settings').onclick = () => toggleDrawer(drawer.hidden);
by('close').onclick = () => toggleDrawer(false);
by('play').onclick = () => setPlay(!playing);
by('again').onclick = replay;
by('roll').onclick = () => {
  for (const row of rows) row.rolls = row.rolls.map(() => 1 + Math.floor(Math.random() * row.faces));
  populate();
  replay();
};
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
populate();
switchView(false);
replay();
resize();
new ResizeObserver(resize).observe(stage);
requestAnimationFrame(tick);
