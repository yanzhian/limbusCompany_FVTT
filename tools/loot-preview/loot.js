'use strict';
const $ = (id) => document.getElementById(id);
const stage = $('stage'),
  storage = 'lc.loot.demo.v1';
const rarity = ['', 'common', 'fine', 'epic', 'artistic', 'mythic'];
const fmt = (n) => n.toLocaleString('en-US');
const player = () => state.players[state.who];
const locate = (side, id) => (side === 'loot' ? state.items : player().items).find((p) => p.id === id);
function sample() {
  const items = pieces([
    ['fire', 0, 0],
    ['heal', 4, 0, 3],
    ['robe', 0, 1],
    ['gun', 2, 1],
    ['wire', 4, 1, 5],
    ['med', 4, 2, 2],
    ['watch', 2, 3],
    ['ammo', 3, 3, 14],
    ['stim', 4, 3],
    ['knife', 0, 4],
    ['cell', 2, 4, 4],
    ['gear', 4, 4, 2],
  ]);
  const pool = { band: 6, ammo: 5, watch: 2, gun: 1, fire: 1, wire: 4, cell: 4, heal: 2 };
  for (const p of items) p.known = ['fire', 'ammo', 'med', 'wire', 'watch'].includes(p.key);
  return {
    items,
    players: sampleMarket().players,
    who: 0,
    coins: 1280,
    pool,
    title: '旧工坊储物箱',
    cols: 5,
    rows: 5,
  };
}
let state;
try {
  state = JSON.parse(localStorage.getItem(storage));
} catch {}
state ??= sample();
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
  if (p.known === false)
    return `<button class="tile cg-item-tile unknown" ${tag} title="双击搜索" aria-label="未搜索，双击搜索">${art}${icon('search')}</button>`;
  const flags = `${big ? 'large' : 'small-item'} ${p.w * p.h === 1 ? 'single' : ''} ${p.worn ? 'worn' : ''}`;
  const label = `${d.name} ×${p.q} · ${TIERS[d.tier]}`;
  return `<button class="tile cg-item-tile rarity-${rarity[d.tier]} ${flags}" ${tag} aria-label="${label}" title="${label}${p.known ? ' · 双击拾取，右键分堆' : ''}">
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
        : `${d.type === 4 ? '<button data-do="use">使用</button>' : ''}<button data-do="detail">详情</button>`
    }</aside>`;
}
function draw() {
  $('title').textContent = state.title;
  $('coins').textContent = fmt(state.coins);
  $('take').disabled = !state.coins;
  $('split').disabled = state.coins < state.players.length;
  // 小箱保持格子尺寸，大箱可滚动，不让高列数挤掉图标。
  const cell = Math.max(72, 624 / Math.max(5, state.cols, state.rows));
  $('lootView').style.width = Math.min(624, cell * state.cols) + 'px';
  $('lootView').style.height = Math.min(624, cell * state.rows) + 'px';
  grid('loot', state.items, state.cols, state.rows);
  $('lootGrid').style.width = cell * state.cols + 'px';
  grid('bag', player().items, COLS, rowsFor(player().items));
  profile();
  equipment();
  progress();
}
const lootTile = (p) => $('lootGrid').querySelector('[data-id="' + p.id + '"]');
function progress() {
  const left = state.items.filter((p) => !p.known).length;
  const total = state.items.length + (state.taken || 0);
  $('progress').textContent = `${total - left} / ${total}`;
  $('meter').firstElementChild.style.width = (total ? (100 * (total - left)) / total : 0) + '%';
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
function position(items, p, at, turn = false) {
  const w = turn ? p.h : p.w,
    h = turn ? p.w : p.h;
  const list = items.filter((i) => i !== p);
  if (at && canPlace(list, at.x, at.y, w, h, COLS, 200)) return { ...at, w, h, rotated: !!p.rotated !== turn };
  const spot = autoPlace(list, w, h, COLS, 200);
  if (!spot) throw Error('背包空间不足');
  return { ...spot, rotated: (!!p.rotated !== turn) !== !!spot.rotated };
}
function pickup(p, partial = false, at, turn = false) {
  if (!p.known) return search(p);
  modal(
    '拾取战利品',
    details(p) +
      (p.q > 1 ? number('拾取数量', 'qty', partial ? 1 : p.q, 1, p.q) : '') +
      `<p>放入　${player().name} 的背包</p>`,
    '确认拾取',
    (data) => {
      const qty = Number(data.get('qty') ?? 1);
      const copy = { ...p, ...position(player().items, p, at, turn), id: makeId(), q: qty };
      delete copy.known;
      player().items.push(copy);
      selectedId = copy.id;
      p.q -= qty;
      if (!p.q) {
        state.items.splice(state.items.indexOf(p), 1);
        state.taken = (state.taken || 0) + 1;
      }
      requestAnimationFrame(() =>
        $('bagGrid')
          .querySelector('[data-id="' + copy.id + '"]')
          ?.scrollIntoView({ block: 'nearest' }),
      );
      notice('已拾取 ' + info(p.key).name + ' ×' + qty);
    },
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
  modal(
    '补充战利品',
    number('抽取次数', 'count', 3, 1, 50) +
      '<small>右侧数字为抽取权重，填 0 排除该物品。新物品需要重新搜索。</small><div class="pool">' +
      Object.entries(state.pool)
        .map(
          ([k, v]) =>
            `<label><img src="${ART[k]}" alt="">${info(k).name}<input type="number" class="field" name="${k}" min="0" max="100" required value="${v}"></label>`,
        )
        .join('') +
      '</div>',
    '随机补充',
    (data) => {
      const pool = Object.keys(state.pool).flatMap((k) => Array(Number(data.get(k))).fill(k));
      if (!pool.length) throw Error('请至少保留一种物品');
      let added = 0;
      for (let i = 0; i < Number(data.get('count')); i++) {
        const available = pool.filter((k) => autoPlace(state.items, info(k).w, info(k).h, state.cols, state.rows));
        if (!available.length) break;
        const [p] = pieces([[available[Math.floor(Math.random() * available.length)], 0, 0]]);
        Object.assign(p, autoPlace(state.items, p.w, p.h, state.cols, state.rows), { known: false });
        state.items.push(p);
        added++;
      }
      for (const k of Object.keys(state.pool)) state.pool[k] = Number(data.get(k));
      notice(added ? '已补充 ' + added + ' 件' : '没有可用空间');
    },
  );
}
const actions = {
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
        selectedId = null;
        $('bagView').scrollTop = 0;
      },
    ),
  reset: () =>
    modal('重置演示', '<p>恢复初始宝箱、队伍背包与货币？</p>', '重置', () => {
      state = sample();
      selectedId = null;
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
  if (node.closest('#pockets')) showSelection(p);
  else if (e.detail === 0) pickup(p);
};
$('lootGrid').ondblclick = (e) => {
  const node = e.target.closest('[data-id]');
  if (node) pickup(itemOf(node));
};
$('lootGrid').oncontextmenu = (e) => {
  e.preventDefault();
  const node = e.target.closest('[data-id]');
  if (!node) return;
  const p = itemOf(node);
  if (p.known) pickup(p, true);
  else notice('请先双击搜索');
};
function cancel() {
  drag?.ghost?.remove();
  drag = null;
}
stage.onpointerdown = (e) => {
  const node = e.target.closest('[data-id]');
  if (!node || e.button !== 0 || !$('veil').hidden) return;
  const p = itemOf(node);
  if (p.known === false) return;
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
  if (p.known) {
    if (target?.closest('#customer')) pickup(p, false, at, turn);
    return;
  }
  try {
    if (slot) equip(player().items, p, Number(slot.dataset.slot));
    else if (bag) {
      const spot = position(player().items, p, at, turn);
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
    else if (current) stop();
    else closeSheet();
  } else if (drag?.ghost && e.key.toLowerCase() === 'r' && !e.repeat) {
    drag.turn = !drag.turn;
    ghost();
  }
};
for (const el of document.querySelectorAll('[data-icon]')) el.innerHTML = icon(el.dataset.icon);
$('chest').src = ART.treasure;
window.onresize = fit;
fit();
draw();
