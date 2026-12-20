'use strict';
const $ = (id) => document.getElementById(id);
const stage = $('stage'),
  storage = 'lc.loot.demo.v3';
const rarity = ['', 'common', 'fine', 'epic', 'artistic', 'mythic'];
const fmt = (n) => n.toLocaleString('en-US');
const player = () => state.players[state.who];
const locate = (side, id) =>
  (side === 'loot' ? state.items : side === 'box' ? box().inside : player().items).find((p) => p.id === id);
function sample() {
  const items = pieces([
    ['fire', 5, 0],
    ['heal', 9, 0, 3],
    ['robe', 10, 0],
    ['gun', 7, 1],
    ['wire', 4, 1, 5],
    ['med', 4, 2, 2],
    ['watch', 6, 1],
    ['ammo', 9, 1, 14],
    ['stim', 9, 2],
    ['knife', 10, 3],
    ['cell', 5, 1, 4],
    ['gear', 5, 2, 2],
  ]);
  const pool = { band: 6, ammo: 5, watch: 2, gun: 1, fire: 1, wire: 4, cell: 4, heal: 2 };
  for (const p of items) p.known = ['fire', 'ammo', 'med', 'wire', 'watch'].includes(p.key);
  return {
    items,
    players: sampleMarket().players,
    who: 0,
    coins: 1280,
    tables: [
      { name: '工坊零件', key: 'gear', pool },
      { name: '应急补给', key: 'kit', pool: { med: 6, band: 5, water: 5, jerky: 3, pills: 3, stim: 1, kit: 1 } },
      { name: '收尾人装备', key: 'gun', pool: { knife: 6, hat: 4, gun: 3, glove: 3, robe: 2, blade: 1, bag: 1 } },
    ],
    title: '旧工坊储物箱',
    cols: 12,
    rows: 5,
  };
}
let state;
try {
  state = JSON.parse(localStorage.getItem(storage));
} catch {}
state ??= sample();
let gm = false,
  tableIndex = 0;
let selectedId,
  scale,
  toastTimer,
  timer,
  current,
  continuous = false,
  drag;
function persist() {
  try {
    localStorage.setItem(storage, JSON.stringify(state));
  } catch {}
}
function commit() {
  persist();
  draw();
}
function tile(p, rows, cols) {
  const d = info(p.key),
    big = p.w > 1 && p.h > 1;
  const { iw, ih, angle } = tileArt(d.image, p.w, p.h, p.rotated);
  const style = `${coords(p, rows, cols)};--grade:${[0, 1, 2, 4, 3, 2][d.tier]};--iw:${iw}%;--ih:${ih}%;--angle:${angle}deg;--cy:${big ? '55%' : '50%'}`;
  const art = `<img src="${ART[p.key]}" alt="" draggable="false">`;
  const tag = `data-id="${p.id}" style="${style}"`;
  if (!gm && p.known === false)
    return `<button class="tile cg-item-tile unknown" ${tag} title="双击搜索" aria-label="未搜索，双击搜索">${art}</button>`;
  const flags = `${big ? 'large' : 'small-item'} ${p.w * p.h === 1 ? 'single' : ''} ${p.worn ? 'worn' : ''}`;
  const label = `${d.name} ×${p.q} · ${TIERS[d.tier]}`;
  return `<button class="tile cg-item-tile rarity-${rarity[d.tier]} ${flags}" ${tag} aria-label="${label}" title="${label}${gm && p.known != null ? ' · 双击编辑' : p.known ? ' · Ctrl 单击拾取，双击查看' : ''}">
  ${tileFrame(p.w, p.h)}${art}${marks(d.tier)}<strong>${d.name}</strong>
  ${p.q > 1 ? `<b>${p.q}</b>` : d.type === 6 ? icon('box') : ''}</button>`;
}
function grid(side, items, cols, rows) {
  const node = $(side + 'Grid');
  node.className = 'grid';
  node.style.cssText = `--cols:${cols};--rows:${rows}`;
  node.innerHTML = '<i class="cg-cell"></i>'.repeat(cols * rows) + items.map((p) => tile(p, rows, cols)).join('');
  if (!items.length && side === 'loot') node.innerHTML += '<p class="empty">已搜空</p>';
}
function fit() {
  scale = Math.min(innerWidth / 2048, innerHeight / 1080);
  stage.style.transform = 'translate(-50%,-50%) scale(' + scale + ')';
}
function notice(msg) {
  clearTimeout(toastTimer);
  $('toast').textContent = msg;
  $('toast').hidden = false;
  toastTimer = setTimeout(() => ($('toast').hidden = true), 2250);
}
function coords({ x, y, w, h }, rows, cols) {
  return `--x:${(100 * x) / cols}%;--y:${(100 * y) / rows}%;--w:${(100 * w) / cols}%;--h:${(100 * h) / rows}%`;
}
function profile() {
  const p = player(),
    hp = (p.hp / p.max) * 100;
  $('origin').textContent = p.origin;
  $('player').textContent = p.name;
  $('playerCash').textContent = fmt(p.funds);
  $('capacity').textContent = totalCells(p.items);
  $('vitals').innerHTML = `
    <div><div class="stat-line"><b class="level">LV<strong>${p.level}</strong></b><small><em>${p.xp}</em>/${p.next}</small></div>
      <div class="meter" style="--fill:${(100 * p.xp) / p.next}%"></div></div>
    <div class="hp"><div class="stat-line"><b>体力</b><small><em>${p.hp}</em>/${p.max}</small></div>
      <div class="meter" style="--fill:${hp}%">${[20, 44, 78].map((n) => `<i style="left:${n}%" class="${hp <= n ? 'burned' : ''}" title="混乱阈值 ${n}%"></i>`).join('')}</div></div>
    <div class="stat-line sanity"><b>理智值</b><strong>${p.sanity}</strong></div>`;
}
function selectedItem() {
  return locate('bag', selectedId) ?? player().items.find((p) => p.worn) ?? player().items[0];
}
function equipment() {
  const item = selectedItem();
  selectedId = item?.id;
  $('gear').innerHTML = Array.from({ length: 9 }, (_, i) => {
    const p = player().items.find((o) => o.slot === i);
    return `<button class="slot" data-slot="${i}" ${p ? `data-id="${p.id}" aria-label="${info(p.key).name}"` : `aria-label="空装备位 ${i + 1}"`}>
      ${p ? `<img src="${ART[p.key]}" alt="" draggable="false">` : ''}</button>`;
  }).join('');
  showSelection(item);
}
function showSelection(p) {
  selectedId = p?.id;
  for (const el of $('pockets').querySelectorAll('[data-id]'))
    el.setAttribute('aria-pressed', el.dataset.id === selectedId);
  if (!p) {
    $('selected').innerHTML = '';
    return;
  }
  const d = info(p.key),
    name = d.image.split('/').pop().replace('.webp', '');
  const tags = name.includes('-') ? name.split('-')[0] : d.name;
  $('selected').innerHTML = `<div class="rarity-${rarity[d.tier]}">
    <h3 title="${name}">${name}</h3><p>${TYPES[d.type]}<b>${TIERS[d.tier]}</b></p>
    <p><small>${tags}</small><small>${p.worn ? '已装备' : p.w + ' × ' + p.h}</small></p></div>
    <aside>${
      d.type <= 3
        ? `<button data-do="use">使用</button><button data-do="wear">${p.worn ? '卸下' : '装备'}</button>`
        : `${d.type === 6 ? '<button data-do="openBox">打开背包</button>' : d.type === 4 ? '<button data-do="use">使用</button>' : ''}<button data-do="detail">详情</button>`
    }</aside>`;
}
function draw() {
  $('title').textContent = state.title;
  $('coins').textContent = fmt(state.coins);
  $('take').disabled = !state.coins;
  $('split').disabled = state.coins < state.players.length;
  // 小箱保持格子尺寸，大箱可滚动，不让高列数挤掉图标。
  const cell = Math.min(78, Math.max(62, 780 / state.cols));
  $('lootView').style.width = Math.min(780, cell * state.cols) + 'px';
  $('lootView').style.height = Math.min(365, cell * state.rows) + 'px';
  grid('loot', state.items, state.cols, state.rows);
  $('lootGrid').style.width = cell * state.cols + 'px';
  grid('bag', player().items, COLS, rowsFor(player().items));
  profile();
  equipment();
  paintBox();
  const selected = state.items.find((p) => p.id === lootId);
  if (selected) lootTile(selected)?.setAttribute('aria-pressed', 'true');
  progress();
}
const lootTile = (p) => $('lootGrid').querySelector('[data-id="' + p.id + '"]');
function progress() {
  const left = state.items.filter((p) => !p.known).length;
  const total = state.items.length + (state.taken || 0);
  $('scan').title = '已搜索 ' + (total - left) + ' / ' + total;
  $('scan').disabled = !left;
  $('scan').innerHTML =
    icon(continuous ? 'close' : left ? 'search' : 'tick') +
    (continuous ? '暂停搜索' : left ? '连续搜索' : '搜索完成');
  if (current) lootTile(current)?.classList.add('busy');
}
function stop() {
  clearTimeout(timer);
  continuous = false;
  if (current) lootTile(current)?.classList.remove('busy');
  current = null;
  progress();
}
function search(p) {
  if (!p || p.known || current) return;
  current = p;
  progress();
  lootTile(p).scrollIntoView({ block: 'nearest' });
  timer = setTimeout(() => {
    p.known = true;
    current = null;
    lootTile(p).outerHTML = tile(p, state.rows, state.cols);
    lootTile(p).classList.add('reveal');
    persist();
    const next = state.items.find((i) => !i.known);
    if (continuous && next) search(next);
    else stop();
  }, 800);
}
$('scan').onclick = () => {
  if (continuous) return stop();
  continuous = true;
  search(state.items.find((i) => !i.known));
  progress();
};
const number = (label, name, value, min, max) =>
  `<label>${label}<input class="field" type="number" name="${name}" value="${value}" min="${min}" max="${max}" required></label>`;
function dismiss() {
  $('veil').hidden = true;
  $('sheet').inert = false;
  $('form').onsubmit = null;
}
function showChatDialog(title, content) {
  modal(title, content, '关闭', () => {});
}
function modal(title, html, label, apply) {
  stop();
  $('menu').hidden = true;
  $('dialogTitle').textContent = title;
  $('form').innerHTML =
    html +
    `<div class="actions"><button type="button" data-do="dismiss">取消</button><button class="action">${label}</button></div>`;
  $('sheet').inert = true;
  $('veil').hidden = false;
  $('form').onsubmit = (e) => {
    e.preventDefault();
    try {
      apply(new FormData($('form')));
      dismiss();
      commit();
    } catch (err) {
      notice(err.message);
    }
  };
  $('form').querySelector('input,select,.action')?.focus();
}
function details(p) {
  const d = info(p.key);
  return `<div class="detail"><span class="thumb"><img alt="" src="${ART[p.key]}"></span><div><h3>${d.name}</h3><p>${TYPES[d.type]}　${TIERS[d.tier]}　${p.w} × ${p.h}</p><p>数量　${p.q}</p></div></div>`;
}
// 右侧容器只引用当前角色的背包。旧示例用坐标数组存储内容，首次打开时转换为带 ID 的物品。
let boxId, lootId;
const box = () => player().items.find((p) => p.id === boxId);
const configOf = (p) => CATALOG[p.key][6];
const pane = document.createElement('section');
pane.id = 'boxPane';
pane.innerHTML =
  '<div class="bar"><h2 id="boxTitle"></h2><button class="action" data-do="back">装备栏</button></div><div id="boxView" class="viewport"><div id="boxGrid" data-side="box"></div></div><div class="bar"><span id="boxCount"></span><small>Ctrl + 单击取出</small></div>';
$('pockets').append(pane);
function openBox(p) {
  if (!p || !player().items.includes(p) || !configOf(p)) return;
  if (Array.isArray(p.inside[0])) p.inside = pieces(p.inside);
  selectedId = boxId = p.id;
  commit();
}
function paintBox() {
  const b = box();
  $('gear').parentElement.hidden = !!b;
  pane.hidden = !b;
  if (!b) return;
  const [cols, rows] = configOf(b).size;
  $('boxTitle').textContent = info(b.key).name;
  $('boxCount').textContent = totalCells(b.inside) + ' / ' + cols * rows + ' 格';
  $('boxView').style.width = Math.min(380, (365 * cols) / rows) + 'px';
  grid('box', b.inside, cols, rows);
}
function placement(p, b, at, turn = false) {
  const list = (b ? b.inside : player().items).filter((i) => i !== p);
  const [cols, rows] = b ? configOf(b).size : [COLS, 200];
  if (b) {
    const type = info(p.key).type;
    const types = ['', 'equipment', 'equipment', 'equipment', 'consumable', 'material', 'container', 'recipebook'];
    const category = Object.keys(GROUPS).find((k) => GROUPS[k].split(' ').includes(p.key)) || TYPES[type];
    const gate = canContainerAccept(
      { name: info(b.key).name, system: configOf(b) },
      { type: types[type], system: { category } },
    );
    if (!gate.ok) return null;
  }
  const w = turn ? p.h : p.w,
    h = turn ? p.w : p.h;
  const rotated = !!p.rotated !== turn;
  if (at && canPlace(list, at.x, at.y, w, h, cols, rows)) return { ...at, w, h, rotated };
  const spot = autoPlace(list, w, h, cols, rows);
  return spot && { ...spot, rotated: rotated !== !!spot.rotated };
}
function moveInside(p, toBox, at, turn) {
  const b = box();
  if (!b || p === b) return;
  if (p.worn && toBox) return notice('请先卸下这件装备');
  const src = b.inside.includes(p) ? b.inside : player().items;
  const dst = toBox ? b.inside : player().items;
  const spot = placement(p, toBox ? b : null, at, turn);
  if (!spot || (src === dst && at && (spot.x !== at.x || spot.y !== at.y)))
    return notice('空间不足或容器不接受该物品');
  if (src !== dst) {
    src.splice(src.indexOf(p), 1);
    dst.push(p);
  }
  Object.assign(p, spot);
  selectedId = p.id;
  commit();
}
function pickup(p, preferred, at, turn = false, quick = false) {
  if (gm || !p.known || !state.items.includes(p)) return;
  let dest = preferred;
  let spot = placement(p, dest, at, turn);
  if (!spot && dest) {
    dest = null;
    spot = placement(p, null, null, turn);
  }
  if (!spot) return notice('物品栏空间不足');
  const name = dest ? info(dest.key).name : '物品栏';
  const take = (qty) => {
    const copy = { ...p, ...spot, id: makeId(), q: qty };
    delete copy.known;
    (dest ? dest.inside : player().items).push(copy);
    selectedId = copy.id;
    p.q -= qty;
    if (!p.q) {
      state.items.splice(state.items.indexOf(p), 1);
      state.taken = (state.taken || 0) + 1;
    }
    requestAnimationFrame(() =>
      $(dest ? 'boxGrid' : 'bagGrid')
        .querySelector('[data-id="' + copy.id + '"]')
        ?.scrollIntoView({ block: 'nearest' }),
    );
    notice(info(p.key).name + ' ×' + qty + ' → ' + name);
  };
  if (quick) {
    take(p.q);
    commit();
    return;
  }
  modal(
    '拾取战利品',
    details(p) +
      (p.q > 1 ? number('拾取数量', 'qty', p.q, 1, p.q) : '') +
      '<p>放入　' +
      player().name +
      ' · ' +
      name +
      '</p>',
    '确认拾取',
    (data) => take(Number(data.get('qty') ?? 1)),
  );
}
$('take').onclick = () =>
  modal('拿走眼', number('金额', 'amount', state.coins, 1, state.coins), '交给' + player().name, (data) => {
    const n = Number(data.get('amount'));
    player().funds += n;
    state.coins -= n;
  });
$('split').onclick = () => {
  const n = Math.floor(state.coins / state.players.length),
    rest = state.coins % state.players.length;
  modal(
    '一键平分',
    `<p>队伍 1　${state.players.map((p) => p.name).join('、')}</p><p>每人获得 ${fmt(n)} 眼，剩余 ${rest} 眼留在箱中。</p>`,
    '确认平分',
    () => {
      for (const p of state.players) p.funds += n;
      state.coins = rest;
    },
  );
};
function settings() {
  modal(
    '战利品设置',
    '<label>名称<input class="field" name="title" required maxlength="12"></label>' +
      number('眼', 'coins', state.coins, 0, 99999999) +
      number('列数', 'cols', state.cols, 1, 20) +
      number('行数', 'rows', state.rows, 1, 20),
    '保存',
    (data) => {
      const cols = Number(data.get('cols')),
        rows = Number(data.get('rows'));
      if (cols !== state.cols || rows !== state.rows) state.items = arrange(state.items, cols, rows);
      state.title = data.get('title').trim() || '战利品箱';
      state.coins = Number(data.get('coins'));
      state.cols = cols;
      state.rows = rows;
    },
  );
  $('form').elements.title.value = state.title;
}
function refill() {
  stop();
  gm = !gm;
  $('customer').hidden = gm;
  $('supply').hidden = !gm;
  $('scan').hidden = gm;
  $('config').hidden = !gm;
  stage.classList.toggle('gm', gm);
  $('mode').textContent = gm ? '退出补货' : '补货模式';
  $('lock').title = gm ? '锁定并退出补货' : '解锁补货';
  $('lock').setAttribute('aria-pressed', gm);
  $('lock').innerHTML = icon(gm ? 'unlock' : 'lock');
  directory(false);
  if (gm) showTable();
  draw();
}
function showTable() {
  $('tables').innerHTML = state.tables
    .map(
      ({ name, pool, key }, i) =>
        `<button aria-pressed="${i === tableIndex}" data-index="${i}"><img src="${ART[key]}" alt="">${name}<small>${Object.keys(pool).length} 项</small></button>`,
    )
    .join('');
  const { name, pool } = state.tables[tableIndex];
  $('poolTitle').textContent = name;
  $('entries').innerHTML = Object.entries(pool)
    .map(
      ([k, v]) =>
        `<label><img src="${ART[k]}" alt="">${info(k).name}<input form="roll" required type="number" name="${k}" min="0" max="100" value="${v}" title="填 0 禁止抽取"></label>`,
    )
    .join('');
  $('entries').scrollTop = 0;
}
$('tables').onclick = (e) => {
  const row = e.target.closest('[data-index]');
  if (!row) return;
  tableIndex = Number(row.dataset.index);
  showTable();
};
$('entries').oninput = (e) => {
  const field = e.target;
  if (!field.validity.valid) return;
  state.tables[tableIndex].pool[field.name] = field.valueAsNumber;
  persist();
};
$('roll').onsubmit = (e) => {
  e.preventDefault();
  if (!gm) return;
  const pool = Object.entries(state.tables[tableIndex].pool);
  let added = 0;
  for (let i = 0; i < $('roll').querySelector('input').valueAsNumber; i++) {
    const candidates = pool.filter(
      ([key, weight]) => weight > 0 && autoPlace(state.items, info(key).w, info(key).h, state.cols, state.rows),
    );
    if (!candidates.length) break;
    let n = Math.random() * candidates.reduce((sum, [, w]) => sum + w, 0);
    const [key] = candidates.find(([, weight]) => (n -= weight) < 0);
    addItem(key);
    added++;
  }
  if (added) commit();
  notice(
    added
      ? '已补充 ' + added + ' 件战利品'
      : pool.some(([, w]) => w)
        ? '箱内空间不足'
        : '请至少保留一种非零权重的物品',
  );
};
$('fund').onsubmit = (e) => {
  e.preventDefault();
  if (!gm) return;
  const n = $('fund').querySelector('input').valueAsNumber;
  if (state.coins + n > 99999999) return notice('眼的总数超出上限');
  state.coins += n;
  commit();
  notice('已补充 ' + fmt(n) + ' 眼');
};
function addItem(key, at) {
  const [p] = pieces([[key, 0, 0]]);
  const spot =
    at && canPlace(state.items, at.x, at.y, p.w, p.h, state.cols, state.rows)
      ? at
      : autoPlace(state.items, p.w, p.h, state.cols, state.rows);
  if (!spot) return false;
  state.items.push({ ...p, ...spot, known: false });
  return true;
}
function directory(open) {
  $('catalogue').hidden = !open;
  $('catalogToggle').setAttribute('aria-expanded', open);
  $('catalogToggle').textContent = open ? '收起目录' : '物品目录';
  if (open) {
    renderGoods();
    $('query').focus();
  }
}
function renderGoods() {
  const term = $('query').value.trim().toLowerCase();
  $('goods').innerHTML =
    Object.keys(CATALOG)
      .filter((k) => info(k).name.toLowerCase().includes(term))
      .map(
        (k) =>
          `<button draggable="true" data-key="${k}" title="拖放或双击添加"><img draggable="false" src="${ART[k]}" alt="">${info(k).name}</button>`,
      )
      .join('') || '没有匹配的物品';
}
$('query').oninput = renderGoods;
$('catalogToggle').onclick = () => directory($('catalogue').hidden);
$('hideCatalog').onclick = () => directory(false);
$('goods').ondblclick = (e) => {
  const k = e.target.closest('[data-key]')?.dataset.key;
  if (k && gm) stock(k);
};
function stock(key, at) {
  if (!addItem(key, at)) return notice('箱内空间不足');
  commit();
  lootTile(state.items.at(-1)).scrollIntoView({ block: 'nearest' });
  notice('已添加 ' + info(key).name);
}
$('goods').ondragstart = (e) => {
  const key = e.target.closest('[data-key]')?.dataset.key;
  if (key) e.dataTransfer.setData('text/plain', 'loot-demo:' + key);
};
for (const zone of [$('lootGrid'), $('entries')]) {
  zone.ondragover = (e) => {
    if (gm) {
      e.preventDefault();
      zone.classList.add('dropping');
    }
  };
  zone.ondragleave = (e) => {
    if (!zone.contains(e.relatedTarget)) zone.classList.remove('dropping');
  };
  zone.ondrop = (e) => {
    e.preventDefault();
    zone.classList.remove('dropping');
    const key = e.dataTransfer.getData('text/plain').match(/^loot-demo:(\w+)$/)?.[1];
    if (!gm || !Object.hasOwn(CATALOG, key)) return;
    if (zone === $('entries')) {
      const pool = state.tables[tableIndex].pool;
      pool[key] = Math.min(100, (pool[key] || 0) + 1);
      persist();
      showTable();
      $('entries')
        .querySelector('[name="' + key + '"]')
        .scrollIntoView({ block: 'nearest' });
      return;
    }
    const rect = zone.getBoundingClientRect();
    stock(key, {
      x: Math.floor(((e.clientX - rect.left) * state.cols) / rect.width),
      y: Math.floor(((e.clientY - rect.top) * state.rows) / rect.height),
    });
  };
}
function editLoot(p) {
  modal(
    '编辑战利品',
    details(p) + (info(p.key).stack ? number('数量', 'qty', p.q, 1, 9999) : ''),
    '保存',
    (data) => {
      if (gm) p.q = Number(data.get('qty') ?? 1);
    },
  );
}
const actions = {
  chat: previewChat,
  openBox: () => openBox(selectedItem()),
  back: () => {
    boxId = null;
    draw();
  },
  dismiss,
  settings,
  refill,
  actor: () =>
    modal(
      '切换玩家',
      `<select class="field" name="player">${state.players.map((p, i) => `<option value="${i}" ${i === state.who ? 'selected' : ''}>${p.name}　${fmt(p.funds)} 眼</option>`).join('')}</select>`,
      '切换',
      (data) => {
        state.who = Number(data.get('player'));
        boxId = lootId = selectedId = null;
        $('bagView').scrollTop = 0;
      },
    ),
  reset: () =>
    modal('重置演示', '<p>恢复初始宝箱、队伍背包与货币？</p>', '重置', () => {
      state = sample();
      boxId = lootId = selectedId = null;
    }),
  sort: () => {
    player().items = arrange(player().items);
    commit();
  },
  detail: () => modal('物品详情', details(selectedItem()), '知道了', () => {}),
  use: () => {
    const p = selectedItem(),
      consume = info(p.key).type === 4;
    modal(
      '使用物品',
      details(p) + '<small>仅模拟使用' + (consume ? '，消耗 1 件' : '') + '。</small>',
      '使用',
      () => {
        if (consume && !--p.q) player().items.splice(player().items.indexOf(p), 1);
        notice('已使用 ' + info(p.key).name);
      },
    );
  },
  wear: () => {
    const p = selectedItem();
    if (p.worn) unequip(p);
    else equip(player().items, p);
    commit();
  },
};
function closeSheet() {
  if (gm) refill();
  stop();
  $('menu').hidden = true;
  $('sheet').hidden = true;
  $('enter').hidden = false;
}
$('leave').onclick = closeSheet;
$('scene').ondblclick = closeSheet;
$('enter').onclick = () => {
  $('sheet').hidden = false;
  $('enter').hidden = true;
};
$('more').onclick = () => {
  $('menu').hidden = !$('menu').hidden;
};
const itemOf = (node) => locate(node.closest('[data-side]').dataset.side, node.dataset.id);
stage.onclick = (e) => {
  if (!e.target.closest('#more')) $('menu').hidden = true;
  const action = e.target.closest('[data-do]')?.dataset.do;
  if (action) {
    try {
      actions[action]();
    } catch (err) {
      notice(err.message);
    }
    return;
  }
  const node = e.target.closest('[data-id]');
  if (!node) return;
  const p = itemOf(node);
  if (!p) return;
  const side = node.closest('[data-side]').dataset.side;
  if (!gm && (e.ctrlKey || e.metaKey)) {
    if (side === 'loot') pickup(p, box(), null, false, true);
    else if (box()) moveInside(p, side === 'bag');
    return;
  }
  if (side === 'loot') {
    lootId = p.id;
    for (const t of $('lootGrid').querySelectorAll('[data-id]')) t.setAttribute('aria-pressed', t === node);
  } else showSelection(p);
};
function openItem(p) {
  if (!p) return;
  if (gm) return editLoot(p);
  if (p.known === false) return search(p);
  if (configOf(p) && player().items.includes(p)) return openBox(p);
  viewItem(p);
}
function viewItem(p) {
  if (gm) return editLoot(p);
  modal('物品详情', details(p), '关闭', () => {});
}
$('sheet').ondblclick = (e) => {
  const node = e.target.closest('[data-id]');
  if (node && !e.ctrlKey && !e.metaKey) openItem(itemOf(node));
};
$('sheet').oncontextmenu = (e) => {
  const node = e.target.closest('[data-id]');
  if (!node) return;
  e.preventDefault();
  const p = itemOf(node);
  if (!p || (!gm && p.known === false)) return;
  const options = [
    ['查看/编辑', () => viewItem(p)],
    ['发送聊天框', () => postItem(p)],
  ];
  if (gm)
    options.push([
      '删除',
      () =>
        modal('删除战利品', details(p), '确认删除', () => {
          if (gm) state.items = state.items.filter((item) => item !== p);
        }),
    ]);
  previewMenu(e, info(p.key).name, options);
};
function cancel() {
  drag?.ghost?.remove();
  drag = null;
}
stage.onpointerdown = (e) => {
  const node = e.target.closest('[data-id]');
  if (gm || !node || e.button !== 0 || !$('veil').hidden) return;
  const p = itemOf(node);
  if (!gm && p.known === false) return;
  drag = { p, node, x: e.clientX, y: e.clientY, turn: false };
};
function ghost() {
  const { p, turn } = drag;
  drag.ghost.style.width = (turn ? p.h : p.w) * 60 + 'px';
  drag.ghost.style.height = (turn ? p.w : p.h) * 60 + 'px';
}
window.onpointermove = (e) => {
  if (!drag) return;
  if (!drag.ghost) {
    if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 6) return;
    drag.ghost = new Image();
    drag.ghost.className = 'ghost';
    drag.ghost.src = ART[drag.p.key];
    stage.append(drag.ghost);
    ghost();
  }
  const rect = stage.getBoundingClientRect();
  drag.ghost.style.left = (e.clientX - rect.left) / scale + 'px';
  drag.ghost.style.top = (e.clientY - rect.top) / scale + 'px';
};
window.onpointerup = (e) => {
  if (!drag?.ghost) return cancel();
  const { p, node, turn } = drag;
  cancel();
  const target = document.elementFromPoint(e.clientX, e.clientY);
  const slot = target?.closest('[data-slot]');
  const bag = target?.closest('#bagGrid');
  const rect = $('bagGrid').getBoundingClientRect();
  const at = bag
    ? {
        x: Math.floor(((e.clientX - rect.x) * COLS) / rect.width),
        y: Math.floor(((e.clientY - rect.y) * rowsFor(player().items)) / rect.height),
      }
    : null;
  const inner = target?.closest('#boxGrid');
  const boxRect = inner?.getBoundingClientRect();
  const dest = inner ? box() : null;
  const cell = inner
    ? {
        x: Math.floor(((e.clientX - boxRect.x) * configOf(dest).size[0]) / boxRect.width),
        y: Math.floor(((e.clientY - boxRect.y) * configOf(dest).size[1]) / boxRect.height),
      }
    : at;
  if (p.known) {
    if (target?.closest('#customer')) pickup(p, dest, cell, turn);
    return;
  }
  try {
    if (inner || (bag && box()?.inside.includes(p))) return moveInside(p, !!inner, cell, turn);
    if (slot) equip(player().items, p, Number(slot.dataset.slot));
    else if (bag) {
      const spot = placement(p, null, at, turn);
      if (!spot) return notice('该位置放不下');
      if (node.dataset.slot != null) unequip(p);
      else if (spot.x === at.x && spot.y === at.y && spot.rotated === (!!p.rotated !== turn))
        Object.assign(p, spot);
      else return notice('该位置放不下');
    } else return;
    selectedId = p.id;
    commit();
  } catch (err) {
    notice(err.message);
  }
};
window.onblur = window.onpointercancel = cancel;
window.onkeydown = (e) => {
  if (e.key === 'Escape') {
    if (drag) cancel();
    else if (!$('veil').hidden) dismiss();
    else if (!$('menu').hidden) $('menu').hidden = true;
    else if (!$('catalogue').hidden) directory(false);
    else if (gm) refill();
    else if (box()) actions.back();
    else if (current) stop();
    else closeSheet();
  } else if (drag?.ghost && e.key.toLowerCase() === 'r' && !e.repeat) {
    drag.turn = !drag.turn;
    ghost();
  }
};
for (const el of document.querySelectorAll('[data-icon]')) el.innerHTML = icon(el.dataset.icon);
$('crate').src = ART.case;
$('lock').innerHTML = icon('lock');
window.onresize = fit;
fit();
draw();
