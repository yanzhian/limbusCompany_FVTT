const el = (id) => document.getElementById(id);
const root = document.documentElement;
const roster = el('roster');
const members = el('members');
const more = el('more');
const users = [
  [
    '雨雀',
    '雪音',
    89,
    89,
    18,
    3,
    [
      ['守护', 6],
      ['充能', 10],
    ],
    '#69c6e0',
  ],
  ['浅灰', '格斯', 67, 107, -12, 2, [['流血', 3]], '#eb7566'],
  ['千羽', '千羽', 77, 86, 0, 3, [], '#efc753'],
  [
    '赤鸦',
    '赤鸦',
    39,
    101,
    -26,
    1,
    [
      ['烧伤', 5],
      ['强壮', 1],
    ],
    '#da8653',
  ],
  ['暮星', '暮星', 104, 104, 31, 3, [['迅捷', 2]], '#ad87df'],
  ['路灯', '守夜人', 75, 75, 0, 3, [], '#5fc9b3'],
  [
    '白夜',
    '雾港的银色守望者',
    98,
    116,
    45,
    4,
    [
      ['呼吸法', 4],
      ['忍耐', 2],
    ],
    '#90b9ec',
  ],
  ['布谷', '埃里克', 0, 88, -45, 0, [], '#8fb983'],
  ['残页', '柠檬', 81, 110, 22, 3, [['守护', 6]], '#f5a36f'],
  ['长夜', '远山', 69, 92, 0, 2, [], '#e66582'],
  ['青竹', '夜巡', 105, 124, 11, 2, [['充能', 5]], '#c58bef'],
  ['雨', '训练', 90, 90, 4, 3, [], '#479bdf'],
  ['旅人', null, null, null, null, null, [], '#e7a582'],
].map(([user, name, hp, max, san, ap, buffs, color], id) => ({ id, user, name, hp, max, san, ap, buffs, color }));
const second = [
  { name: '训练', hp: 75, max: 75, san: 0, ap: 3, buffs: [['守护', 6]] },
  { name: '训练', hp: 63, max: 75, san: 0, ap: 3, buffs: [] },
  { name: '巡查员', hp: 0, max: 107, san: -30, ap: 0, buffs: [['震颤', 10]] },
].map((a, index) => ({ ...a, id: users.length + index, user: '队伍 2', color: '#bf9851' }));
const initial = [...users, ...second];
let actors,
  online,
  openPanel = null,
  selected = null,
  lastTrigger = null;
const bound = users.filter((u) => u.name);
const party = () => [...online].map((id) => actors[id]).filter((a) => a.name);
const pressed = (id, value) => el(id).setAttribute('aria-expanded', value);

// Use the same slanted, angular numerals as the token's HP ring.
function drawHP(canvas, hp) {
  const g = canvas.getContext('2d');
  const text = String(hp);
  const size = Math.min(1.78, 43 / (8 * text.length - 1));
  g.scale(3, 3);
  g.translate(49 - size * (text.length * 8 - 1), 2);
  g.scale(size, 1.75);
  const red = g.createLinearGradient(0, 0, 0, 16);
  red.addColorStop(0, '#ff735b');
  red.addColorStop(0.17, '#ff3221');
  red.addColorStop(0.73, '#e82d13');
  red.addColorStop(1, '#bf2011');
  g.fillStyle = hp ? red : '#b3a69e';
  g.lineJoin = 'round';
  g.strokeStyle = '#160802';
  g.lineWidth = 2.2;
  for (let pass = 0; pass < 2; pass++) {
    g.save();
    for (const digit of text) {
      const d = digitPaths()[Number(digit)];
      if (pass) g.fill(d, 'evenodd');
      else g.stroke(d);
      g.translate(8, 0);
    }
    g.restore();
  }
}
function effect([name, value]) {
  return `<span class="effect" title="${name} × ${value}"><img alt="${name}" src="${icons[name]}"><b>${value}</b></span>`;
}
function row(actor, button = document.createElement('button')) {
  const { id, name, user, hp, max, san, ap, buffs, color } = actor;
  const hpPct = Math.max(0, Math.min(100, (hp * 100) / max));
  const negative = san < 0 ? 'negative' : '';
  const coins = Array.from({ length: 3 }, (_, i) => `<i class="${ap > i ? 'active' : ''}"></i>`).join('');
  button.dataset.actor = id;
  button.className = 'member' + (hp === 0 ? ' down' : '');
  button.setAttribute('aria-pressed', selected === id);
  button.title = `${user} [${name}]　体力 ${hp}/${max}　理智 ${san}　行动值 ${ap}`;
  button.setAttribute('aria-label', button.title);
  button.innerHTML = `<span class="plate">
    <span class="back"></span>
    <span class="identity"><i class="dot" style="--color:${color}"></i>
      <strong>${name}</strong>${user !== name ? `<small>${user}</small>` : ''}
      <span class="coins" title="行动值 ${ap}">${coins}${ap > 3 ? '+' + (ap - 3) : ''}</span>
    </span>
    <canvas class="life" width="168" height="99" title="体力 ${hp} / ${max}"></canvas>
    <span class="track health" title="体力 ${hp} / ${max}"><i style="width:${hpPct}%"></i></span>
    <span class="track mind ${negative}" title="理智 ${san}"><i style="width:${sanityPercent(san)}%"></i></span>
    ${portrait(id === users.length || id === users.length + 1 ? 5 : id)}
    <span class="dial ${negative}" title="理智 ${san}">${san}</span>
    </span>${buffs.length ? `<span class="effects">${buffs.map(effect).join('')}</span>` : ''}`;
  drawHP(button.querySelector('canvas'), hp);
  button.onclick = () => showDetail(actor, button);
  return button;
}
function scrollState() {
  const end = roster.scrollHeight - roster.clientHeight;
  roster.classList.toggle('overflow', end > 1);
  // Don't let hair or the round sanity badge of the next row leak into the padding.
  const top = roster.scrollTop + 10;
  const bottom = roster.scrollTop + roster.clientHeight - 7;
  for (const item of members.children) {
    const outside = item.offsetTop + item.offsetHeight <= top || item.offsetTop >= bottom;
    item.classList.toggle('outside', end > 1 && outside);
  }
  more.hidden = roster.hidden || end < 2;
  const above = Math.round(roster.scrollTop / Number(el('pitch').value));
  more.textContent = above ? '▲　上方还有 ' + above + ' 人' : '▼　回到队尾';
  roster.classList.toggle('at-bottom', roster.scrollTop >= end - 2);
}
roster.onscroll = scrollState;
more.onclick = () => {
  roster.scrollTop = roster.scrollTop > el('pitch').value / 2 ? 0 : roster.scrollHeight;
  scrollState();
};
function layout() {
  const style = root.style;
  const bottom = roster.scrollTop + roster.clientHeight >= roster.scrollHeight - 2;
  const step = Number(el('step').value);
  const showBuffs = el('show-buffs').checked;
  const available = innerWidth - (innerWidth > 650 ? 28 : 14);
  const width = 319 + step * 2 + (showBuffs ? 76 : 0);
  const scale = Math.min(el('scale').value / 100, available / width);
  style.setProperty('--step', step + 'px');
  style.setProperty('--pitch', el('pitch').value + 'px');
  style.setProperty('--zoom', scale);
  // Reserve space for the footer, padding and the jump control. Never cut a portrait in half at rest.
  const pitch = Number(el('pitch').value);
  const toolbar = innerWidth - el('settings').parentElement.offsetWidth < width * scale + 40 ? 72 : 8;
  const room = (innerHeight - toolbar - 14) / scale - 45 - 17;
  const rows = Math.max(1, Math.floor((party().length * pitch > room ? room - 30 : room) / pitch));
  style.setProperty('--room', rows * pitch + 17 + 'px');
  document.body.classList.toggle('no-names', !el('show-names').checked);
  document.body.classList.toggle('no-buffs', !showBuffs);
  for (const id of ['scale', 'pitch', 'step']) {
    el(id).nextElementSibling.value = id === 'scale' ? Math.round(scale * 100) + '%' : el(id).value + ' px';
  }
  if (bottom) roster.scrollTop = roster.scrollHeight;
  scrollState();
  placePanel();
}
function render() {
  const team = party();
  const current = new Map([...members.querySelectorAll('.member')].map((b) => [Number(b.dataset.actor), b]));
  members.replaceChildren(...team.map((a) => current.get(a.id) ?? row(a)));
  if (!team.length) members.innerHTML = '<div class="empty">队伍 1 暂无在线角色</div>';
  el('number').value = team.length + ' 人';
  el('minus').disabled = !team.length;
  el('plus').disabled = team.length === bound.length;
  el('online').textContent = 1 + online.size + '/' + (1 + users.length);
  el('users').innerHTML =
    '<div class="user"><i class="dot"></i><strong>Gamemaster</strong><small>GM</small><em>在线</em></div>' +
    users
      .map(
        ({ id, name, user, color }) => `<div class="user ${online.has(id) ? '' : 'off'}">
      <i class="dot" style="--color:${color}"></i><strong>${user}</strong>
      <small>${name || '未绑定角色'}</small>
      <button data-user="${id}" aria-label="${user} 在线" aria-pressed="${online.has(id)}">${online.has(id) ? '在线' : '离线'}</button>
    </div>`,
      )
      .join('');
  layout();
  roster.scrollTop = roster.scrollHeight;
  scrollState();
}
function connect(id) {
  if (selected === id) closePanel();
  // Insertion order fixes the first member to the bottom. A join never re-sorts existing rows.
  if (online.has(id)) online.delete(id);
  else online.add(id);
  render();
}
el('users').onclick = (event) => {
  const button = event.target.closest('[data-user]');
  if (!button) return;
  const id = Number(button.dataset.user);
  connect(id);
  el('users')
    .querySelector('[data-user="' + id + '"]')
    .focus({ preventScroll: true });
};
el('minus').onclick = () => connect(party().at(-1).id);
el('plus').onclick = () => connect(bound.find((u) => !online.has(u.id)).id);
function placePanel() {
  if (!openPanel || openPanel === 'options') return;
  const panel = el(openPanel);
  const dock = el('players').getBoundingClientRect();
  const right = innerWidth - panel.offsetWidth - 13;
  const left = dock.right + 12;
  panel.style.left = Math.min(left, right) + 'px';
  const base = innerHeight - 13 - panel.offsetHeight;
  panel.style.top = (left > right ? Math.max(75, base - 62) : base) + 'px';
}
function closePanel(focus = false) {
  if (!openPanel) return;
  el(openPanel).hidden = true;
  if (selected !== null) lastTrigger.setAttribute('aria-pressed', false);
  else lastTrigger.setAttribute('aria-expanded', false);
  if (focus) lastTrigger.focus({ preventScroll: true });
  openPanel = lastTrigger = selected = null;
}
function showPanel(name, trigger) {
  const same = lastTrigger === trigger;
  closePanel();
  if (same) return false;
  lastTrigger = trigger;
  openPanel = name;
  el(name).hidden = false;
  if (name !== 'detail') trigger.setAttribute('aria-expanded', true);
  placePanel();
  return true;
}
el('show-users').onclick = () => showPanel('user-panel', el('show-users'));
el('settings').onclick = () => showPanel('options', el('settings'));
document.querySelectorAll('[data-close]').forEach((btn) => (btn.onclick = () => closePanel(true)));
function showDetail(actor, button) {
  if (!showPanel('detail', button)) return;
  selected = actor.id;
  button.setAttribute('aria-pressed', true);
  el('actor-name').textContent = actor.name;
  el('owner').textContent = '属性预览　·　' + actor.user;
  el('hp').max = actor.max;
  el('statuses').innerHTML =
    actor.buffs.map((b) => `<div>${effect(b)} ${b[0]} <span>× ${b[1]}</span></div>`).join('') || '暂无状态';
  for (const key of ['hp', 'san', 'ap']) {
    const slider = el(key);
    slider.oninput = () => {
      actor[key] = Number(slider.value);
      slider.nextElementSibling.value = slider.value + (key === 'hp' ? '/' + actor.max : '');
      row(actor, button);
    };
    slider.value = actor[key];
    slider.nextElementSibling.value = actor[key] + (key === 'hp' ? '/' + actor.max : '');
  }
  el('restore').onclick = () => {
    for (const key of ['hp', 'san', 'ap']) {
      el(key).value = initial[actor.id][key];
      el(key).oninput();
    }
  };
  placePanel();
}
function collapse() {
  if (openPanel === 'detail' && selected < users.length) closePanel();
  roster.hidden = !roster.hidden;
  pressed('collapse', !roster.hidden);
  el('collapse').title = (roster.hidden ? '展开' : '收起') + '队伍 1 (Z)';
  if (!roster.hidden) roster.scrollTop = roster.scrollHeight;
  layout();
}
function toggleSecond() {
  if (openPanel === 'detail' && selected >= users.length) closePanel();
  const panel = el('squad-two');
  panel.hidden = !panel.hidden;
  pressed('toggle-two', !panel.hidden);
}
el('collapse').onclick = collapse;
el('toggle-two').onclick = el('close-two').onclick = toggleSecond;
el('map').onclick = () => el('map').setAttribute('aria-pressed', document.body.classList.toggle('grid'));
el('options').oninput = layout;
document.addEventListener('keydown', (e) => {
  if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
  if (e.key === 'Escape') closePanel(true);
  if (e.code === 'KeyZ') collapse();
  if (e.code === 'KeyX') toggleSecond();
});
document.addEventListener('pointerdown', (e) => {
  if (!e.target.closest('.tools, .panel, #players')) closePanel();
});
const two = el('squad-two');
const handle = two.querySelector('header');
handle.onpointerdown = (e) => {
  if (e.target.closest('button') || e.button !== 0) return;
  handle.setPointerCapture(e.pointerId);
  const x = e.clientX - two.offsetLeft,
    y = e.clientY - two.offsetTop;
  handle.onpointermove = (event) => {
    two.style.left = Math.max(10, Math.min(innerWidth - two.offsetWidth - 10, event.clientX - x)) + 'px';
    two.style.top = Math.max(73, Math.min(innerHeight - two.offsetHeight - 10, event.clientY - y)) + 'px';
  };
};
handle.onlostpointercapture = () => (handle.onpointermove = null);
function reset() {
  closePanel();
  members.replaceChildren();
  actors = initial.map((a) => ({ ...a }));
  online = new Set(bound.slice(0, 5).map((a) => a.id));
  document.body.classList.remove('grid');
  el('map').setAttribute('aria-pressed', false);
  if (roster.hidden) collapse();
  if (!two.hidden) toggleSecond();
  two.removeAttribute('style');
  el('options')
    .querySelectorAll('input')
    .forEach((input) => {
      input.value = input.defaultValue;
      input.checked = input.defaultChecked;
    });
  el('others').replaceChildren(...actors.slice(users.length).map((a) => row(a)));
  render();
}
el('reset').onclick = reset;
window.addEventListener('resize', () => {
  two.removeAttribute('style');
  layout();
});
reset();
