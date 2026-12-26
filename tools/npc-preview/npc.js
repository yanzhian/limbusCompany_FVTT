const root = document.querySelector('main');
const lobby = document.querySelector('#lobby');
const panel = document.querySelector('#panel');
const form = document.querySelector('#form');
const toast = document.querySelector('output');
const esc = Handlebars.escapeExpression;
const one = (sel) => root.querySelector(sel);
const storage = 'lc.npc.preview.1';
let npc,
  portrait,
  page = 2,
  unlocked = false,
  zoomed = false,
  boxId,
  catalog,
  el,
  data,
  timer,
  drag;
try {
  npc = JSON.parse(localStorage.getItem(storage));
} catch {}
npc ??= sampleNPC();
// 兼容上一版已保存的普通 NPC。
npc.observation ??= newObservation();
npc.nonRational ??= false;

function persist() {
  try {
    localStorage.setItem(storage, JSON.stringify(npc));
  } catch {}
}
function notice(text) {
  toast.hidden = false;
  toast.textContent = text;
  clearTimeout(timer);
  timer = setTimeout(() => (toast.hidden = true), 2600);
}
const ui = { notifications: { warn: notice } };
function modal(title, body, confirm, apply = () => {}) {
  form.innerHTML = `<div class="dialog window-app limbus-check-dialog-window">
    <div class="window-header"><div class="window-title">${esc(title)}</div><button type="button" class="close" aria-label="关闭"></button></div>
    <div class="window-content"><div class="dialog-content">${body}</div>
    <div class="dialog-buttons"><button type="button" data-button="cancel">取消</button>
      <button data-button="ok" type="submit">${esc(confirm)}</button></div></div></div>`;
  form.style.setProperty('--action-text', JSON.stringify('√ ' + confirm));
  form
    .querySelectorAll('button[type=button]:is(.close,[data-button])')
    .forEach((b) => (b.onclick = () => panel.close()));
  form.onsubmit = (e) => {
    e.preventDefault();
    const values = new FormData(form);
    panel.close();
    apply(values);
  };
  panel.showModal();
  form.querySelector('input,select,[type=submit]')?.focus();
}
const showChatDialog = (title, html) => modal(title, html, '关闭');
const numberField = (label, value, min, max) =>
  `<label>${label}<input class="field" name="value" required type="number" value="${value}" min="${min}" max="${max}"></label>`;
function reset() {
  modal('重置演示', '恢复初始体力、装备、背包和示例队伍？', '重置', () => {
    if (portrait) URL.revokeObjectURL(portrait);
    portrait = null;
    npc = sampleNPC();
    persist();
    document.querySelector('iframe')?.remove();
    openSheet();
  });
}
function closeSheet() {
  if (panel.open) panel.close();
  root.hidden = true;
  root.replaceChildren();
  document.querySelector('iframe')?.remove();
  toast.hidden = true;
  lobby.hidden = false;
  lobby.querySelector('img').src = art.token;
  lobby.querySelector('b').textContent =
    npc.system.hp.value > 0 ? '打开角色卡 · ' + npc.name : '打开战利品 · ' + npc.name;
}
function openSheet() {
  lobby.hidden = true;
  if (panelOnOpen(npc) === 'loot') {
    const frame = document.createElement('iframe');
    frame.title = '战利品';
    frame.srcdoc = lootPage;
    document.body.append(frame);
    frame.onload = () => frame.focus();
    return;
  }
  page = npc.nonRational ? 1 : 2;
  boxId = null;
  unlocked = zoomed = false;
  catalog = newCatalogState();
  catalog.picked.bag = npc.items.find((p) => p.slot === 1)?.id;
  root.hidden = false;
  draw();
  root.classList.add('opening');
  setTimeout(() => root.classList.remove('opening'), 410);
}
// 仅在首次以死亡状态打开时转移所有权。后续打开直接引用剩余战利品。
window.lootSession = {
  token: art.token,
  close: closeSheet,
  reset,
  extendCatalog(entries, images) {
    entries.cap = CATALOG.cap;
    images.cap = ART.cap;
  },
  open(base) {
    const loot = openRemains(npc, base, arrange);
    persist();
    return loot;
  },
  save(state) {
    npc.loot = state;
    persist();
  },
};
document.querySelector('#enter').onclick = openSheet;
document.querySelector('#restart').onclick = reset;
function commit() {
  persist();
  draw();
}
function changeHP(value) {
  npc.system.hp.value = Math.max(0, Math.min(npc.system.hp.max, value));
  commit();
  if (!npc.system.hp.value) notice('体力已归零 · 关闭角色卡后再次打开可查看战利品');
}
function hpDialog() {
  const { value, max } = npc.system.hp;
  modal(
    '体力',
    numberField('当前体力', value, 0, max) + '<p>体力归零后，再次打开将显示战利品。</p>',
    '保存',
    (d) => changeHP(+d.get('value')),
  );
}
function check(attr, target = null) {
  const perception = attr === 'per' && observing();
  const { label, value } = data.attributes.find((a) => a.key === attr);
  const face = art['硬币_正面'],
    tail = art['硬币_反面'];
  const observer = perception ? numberField('观察者感知', value, 1, 99) : '';
  modal(label + '鉴定', observer + checkPrompt(face, tail), '鉴定', (values) => {
    const { difficulty, bonus } = readSettings(),
      base = perception ? +values.get('value') : value,
      threshold = npc.nonRational ? 50 : npc.system.sanity.value + 50;
    const results = Array.from(
      { length: Math.max(2, Math.min(200, base + bonus)) },
      () => 1 + Math.floor(Math.random() * 100),
    );
    const heads = results.filter((r) => r < threshold).length;
    const outcome = perception ? revealCheck(heads > difficulty, target) : '';
    modal(
      label + '鉴定结果',
      `<p>难度等级　${difficulty}　正面　${heads} / ${results.length}</p>
      <div class="outcome">${results.map((r, i) => `<img style="animation-delay:${Math.min(i, 10) * 45}ms" title="${r} ${r < threshold ? '&lt;' : '≥'} ${threshold}" src="${r < threshold ? face : tail}">`).join('')}</div>
      <p>${heads > difficulty ? '成功' : '失败'}</p>${outcome ? '<p class="reveal-result">' + outcome + '</p>' : ''}`,
      '关闭',
    );
  });
  const readSettings = bindCheckPrompt(form, face, tail);
  form.querySelector('[name=bonus]').max = 200 - value;
}
function sizeArt(tile, p) {
  const { iw, ih, angle } = tileArt(info(p.key).image, p.w, p.h, p.rotated);
  Object.assign(tile.querySelector('img').style, {
    width: iw + '%',
    height: ih + '%',
    maxWidth: 'none',
    transform: 'rotate(' + angle + 'deg)',
  });
}
function draw() {
  data = context(npc, page);
  root.innerHTML = renderSheet(data);
  one('form').onsubmit = (e) => e.preventDefault();
  el = Object.fromEntries([...root.querySelectorAll('[data-ui]')].map((n) => [n.dataset.ui, n]));
  const sheet = {
    actor: data.actor,
    isEditable: true,
    page,
    _registerBagGrid(grid) {
      for (const tile of grid.querySelectorAll('[data-doc]')) {
        tile.draggable = true;
        const p = piece(tile.dataset.doc);
        sizeArt(tile, p);
      }
    },
    _persistBagLayout() {},
    _onQuickToggleEquip: (e) => toggleEquip(piece(e.currentTarget.dataset.itemId)),
    _activateItem: (item) => use(item.piece),
    _onEquipSlotContextMenu: menuFor,
    _onItemContextMenu: menuFor,
    _onSkillSlotContextMenu: menuFor,
    _onDropItem: (event, { uuid }) => assignSkill(uuid, event.currentTarget),
  };
  if (!observing()) bindCatalog(sheet, root, el, data, catalog)();
  el['inventory-foot'].hidden = page !== 2 && page !== 3;
  for (const index of [0, 2]) el['inventory-foot'].children[index].hidden = page === 3;
  el['pc-foot'].hidden = page !== 4;
  root.querySelectorAll('[role=tab]').forEach((tab, i) => {
    tab.onclick = () => {
      page = i + 1;
      catalog.filtering = false;
      boxId = null;
      draw();
    };
    tab.onkeydown = (e) => {
      if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
      const count = data.sheetPages.length;
      el['tab-' + (((i + (e.key === 'ArrowRight' ? 1 : count - 1)) % count) + 1)].click();
      el['tab-' + page].focus();
    };
  });
  toolbar();
  if (npc.nonRational) renderObservation();
  if (boxId) paintInside();
}
function popup(key) {
  for (const p of root.querySelectorAll('.lc-popup')) p.hidden = p.dataset.ui !== key;
  el.menu.setAttribute('aria-expanded', key === 'more');
}
function train() {
  popup();
  const s = npc.system;
  const options = skillDocs(npc).flatMap(({ name, system }, i) => {
    if (system.type === 'ego') return [];
    const next = system.trainLevel + 1,
      stage = config.training[next];
    const cost = stage?.costs[system.level - 1];
    const reason = !stage
      ? '已满阶'
      : stage.min > s.level
        ? '需要 Lv.' + stage.min
        : cost > s.learnPoints
          ? '点数不足'
          : '';
    return [{ i, cost, name, reason, next }];
  });
  if (!options.some((t) => !t.reason)) return notice('没有符合等级和点数要求的技能');
  const rows = options
    .map(
      ({ i, name, reason, next, cost }) =>
        `<option value="${i}" ${reason ? 'disabled' : ''}>${name} · ${reason || '升至 ' + next + ' 阶　' + cost + ' 点'}</option>`,
    )
    .join('');
  modal(
    '学习等级',
    `<p>剩余学习点数　${s.learnPoints}</p><select name="id" style="width:100%">${rows}</select>`,
    '学习',
    (d) => {
      const row = options.find((t) => t.i === +d.get('id'));
      if (!row || row.reason) return;
      npc.levels[row.i] = row.next;
      s.learnPoints -= row.cost;
      commit();
    },
  );
}
function updatePanic(side, n) {
  npc.panic[side] = Math.min(3, n);
  if (npc.panic[side] === 3) npc.system.sanity.value = side === 'fear' ? -20 : 20;
}
function toolbar() {
  el.close.onclick = closeSheet;
  const layer = el['portrait-layer'];
  const toggleArt = () => {
    layer.classList.toggle('large', zoomed);
    el.portrait.title = zoomed ? '返回场景' : '放大立绘';
    el.portrait.setAttribute('aria-pressed', zoomed);
  };
  toggleArt();
  el.portrait.onclick = () => {
    zoomed = !zoomed;
    toggleArt();
  };
  el['portrait-art'].disabled = false;
  el['portrait-art'].title = unlocked && zoomed ? '单击更换立绘' : '双击场景关闭';
  el['portrait-image'].src = zoomed && portrait ? portrait : art.token;
  if (unlocked && zoomed)
    el['portrait-art'].onclick = () => {
      const file = document.createElement('input');
      file.type = 'file';
      file.accept = 'image/png,image/jpeg,image/webp';
      file.onchange = () => {
        if (!file.files.length) return;
        if (portrait) URL.revokeObjectURL(portrait);
        portrait = URL.createObjectURL(file.files[0]);
        draw();
      };
      file.click();
    };
  layer.ondblclick = closeSheet;
  el.uuid.title = '复制 NPC 标识';
  el.uuid.onclick = async () => {
    try {
      await navigator.clipboard.writeText('Actor.offline-npc');
      notice('已复制 NPC 标识');
    } catch {
      notice('Actor.offline-npc');
    }
  };
  el.lock.setAttribute('aria-pressed', !unlocked);
  el.lock.title = unlocked ? '锁定资料' : '解锁编辑';
  el.lock.onclick = () => {
    unlocked = !unlocked;
    draw();
    if (unlocked) popup('editor');
  };
  el.more.querySelector('[data-panel=editor]').disabled = !unlocked;
  el.menu.onclick = () => popup(el.more.hidden ? 'more' : null);
  const action = (label, fn, cls = '') => {
    const b = node('button', label, cls);
    b.onclick = () => {
      popup();
      fn();
    };
    el['native-actions'].append(b);
  };
  action(npc.nonRational ? '切换为普通 NPC' : '切换为非理智生物', switchKind, 'kind-switch');
  if (npc.nonRational) action('重置观察', clearObservation);
  action('模拟死亡 · 体力归零', () => changeHP(0), 'death');
  action('整理背包', () => {
    npc.items = arrange(npc.items);
    commit();
  });
  action('聊天框', previewChat);
  action('重置演示', reset);
  one('.lc-health').title = '点击修改体力';
  for (const b of root.querySelectorAll('[data-panel]')) {
    b.onclick = () => {
      const type = b.dataset.panel;
      if (b.matches('.lc-health')) return hpDialog();
      if (type === 'editor' && !unlocked) return notice('请先点击右上角的锁，解锁角色资料');
      popup(type);
    };
  }
  for (const b of root.querySelectorAll('[data-dismiss]')) b.onclick = () => popup();
  el.save.onclick = () => {
    for (const field of el.editor.querySelectorAll('[data-field]')) {
      const path = field.dataset.field.split('.'),
        key = path.pop();
      const obj = path.reduce((a, k) => a[k], npc);
      if (field.type === 'text') obj[key] = field.value.trim() || npc.name;
      else
        obj[key] =
          field.tagName === 'SELECT'
            ? +field.value
            : Math.max(key === 'value' && path[1] === 'sanity' ? -45 : 0, Math.trunc(+field.value));
    }
    npc.system.level = Math.min(100, Math.max(1, npc.system.level));
    npc.system.xp.next = config.xp[npc.system.level];
    npc.system.sanity.value = clampSanity(npc.system.sanity.value);
    npc.system.ap.value = Math.min(3, npc.system.ap.value);
    changeHP(npc.system.hp.value);
  };
  one('.lc-origin').onclick = () => {
    modal(
      '角色背景',
      '<label>背景<input class="field" name="origin" maxlength="30" value="' +
        esc(npc.origin) +
        '" required></label>',
      '保存',
      (d) => {
        npc.origin = d.get('origin');
        commit();
      },
    );
  };
  for (const btn of root.querySelectorAll('.attr-check-btn')) btn.onclick = () => check(btn.dataset.attr);
  for (const btn of root.querySelectorAll('.ap-coin,.panic-counter-dot')) {
    btn.onclick = () => {
      const { side, index } = btn.dataset;
      const obj = side ? npc.panic : npc.system.ap,
        key = side || 'value';
      const value = obj[key] === +index ? +index - 1 : +index;
      if (side) updatePanic(side, value);
      else obj[key] = value;
      commit();
    };
  }
  const s = npc.system;
  if (el.advance)
    el.advance.onclick = () =>
      modal('角色升级', '使用 ' + s.xp.next + ' 经验升至 LV ' + (s.level + 1) + '？', '升级', () => {
        s.xp.value -= s.xp.next;
        s.level++;
        s.xp.next = config.xp[s.level] ?? s.xp.next;
        s.learnPoints++;
        commit();
      });
  for (const b of root.querySelectorAll('.learn-points-btn')) b.onclick = train;
  el['pc-description'].contentEditable = unlocked ? 'plaintext-only' : 'false';
  el['pc-description'].onblur = () => {
    npc.panicText = el['pc-description'].textContent.trim();
    persist();
  };
  el['pc-symbol'].onclick = () => modal('恐慌效果', data.panic.text, '关闭');
  el['pc-roll'].onclick = () => {
    const roll = 1 + Math.floor(Math.random() * 10);
    const side = roll <= s.attributes.int ? 'resolve' : 'fear';
    updatePanic(side, npc.panic[side] + 1);
    notice('1D10 = ' + roll + '　智力 ' + s.attributes.int + '　' + (side === 'resolve' ? '坚定 +1' : '恐慌 +1'));
    commit();
  };
  const more = (cls, fn) =>
    (one('.' + cls).onclick = () => {
      popup();
      fn();
      commit();
    });
  more('ap-reset-btn', () => (s.ap.value = 3));
  more('ap-clear-btn', () => (s.ap.value = 0));
  more('long-rest-btn', () => {
    s.hp.value = s.hp.max;
    if (!npc.nonRational) s.sanity.value = 0;
    s.ap.value = 3;
  });
  more('roll-initiative-btn', () => notice('先攻　' + (14 + Math.floor(Math.random() * 6))));
  more('combat-activate-btn', () => {
    s.ap.value = 3;
    notice('战斗已激活');
  });
  more('combat-clear-btn', () => {
    npc.buffs = [];
    notice('已清除战斗状态');
  });
  for (const row of root.querySelectorAll('.lc-buff')) {
    const i = +row.dataset.buffId;
    for (const input of row.querySelectorAll('input')) {
      input.disabled = !unlocked;
      input.onchange = () => {
        npc.buffs[i][input.dataset.field] = Math.max(0, +input.value);
        persist();
      };
    }
    row.querySelector('.buff-delete').onclick = () => {
      npc.buffs.splice(i, 1);
      commit();
    };
    row.querySelector('.buff-trigger').onclick = () => {
      notice(npc.buffs[i].name + ' · 已触发');
      commit();
    };
  }
  one('.add-buff-btn').onclick = () =>
    modal(
      '添加状态',
      '<select name="effect">' + effects.map((v) => '<option>' + v + '</option>').join('') + '</select>',
      '添加',
      (d) => {
        npc.buffs.push({ name: d.get('effect'), stacks: 1, intensity: 0 });
        commit();
      },
    );
}
function box() {
  return npc.items.find((p) => p.id === boxId);
}
function piece(id) {
  return npc.items.find((p) => p.id === id) ?? box()?.inside.find((p) => p.id === id);
}
function assignSkill(id, slot) {
  const d = data.actor.items.get(id);
  if (!d || d.type !== 'skill') return;
  const { type, egoDiceRating } = d.system;
  if (type !== slot.dataset.slotType || (type === 'ego' && slot.dataset.grade !== egoDiceRating))
    return notice('技能槽类型或等级不匹配');
  const i = type === 'basic' ? +slot.dataset.slotIndex : type === 'defense' ? 6 : 7 + ranks.indexOf(egoDiceRating);
  npc.slots[i] = id;
  commit();
}
function toggleEquip(p, slot) {
  if (!npc.items.includes(p)) return;
  if (p.worn && slot == null) unequip(p);
  else
    try {
      equip(npc.items, p, slot);
    } catch (e) {
      return notice(e.message);
    }
  catalog.picked.bag = p.id;
  commit();
}
function details(p) {
  const d = info(p.key);
  return `<div class="detail"><span class="thumb"><img alt="" src="${ART[p.key]}"></span>
    <div><h3>${d.name}</h3><p>${TYPES[d.type]}　${TIERS[d.tier]}　${p.w} × ${p.h}</p><p>数量　${p.q}</p></div></div>`;
}
function use(p) {
  if (CATALOG[p.key][6]) return openBox(p);
  modal('使用物品', details(p), '使用', () => {
    if (info(p.key).type === 4) {
      if (!--p.q) npc.items.splice(npc.items.indexOf(p), 1);
      if (p.key === 'heal') npc.system.hp.value = Math.min(npc.system.hp.max, npc.system.hp.value + 15);
      if (p.key === 'stim') npc.buffs.push({ name: effects[0], stacks: 1, intensity: 0 });
    }
    notice('已使用 ' + info(p.key).name);
    commit();
  });
}
function viewDoc(id) {
  const p = piece(id);
  if (observing() && !disclosed(npc, id) && (!p || info(p.key).type <= 3)) return;
  if (!p) {
    const d = data.actor.items.get(id);
    if (!d) return;
    const s = d.system;
    return modal(
      d.name,
      `<div class="detail"><span class="thumb"><img src="${d.img}"></span>
      <div>${s.diceFormula} · ${config.SIN_LABELS_ZH[s.sinType]}<p>${s.effectDesc}　训练 Lv.${s.trainLevel}</p></div></div>`,
      '关闭',
    );
  }
  if (observing() || !info(p.key).stack) return modal('物品详情', details(p), '关闭');
  modal('查看/编辑', details(p) + numberField('数量', p.q, 1, 9999), '保存', (d) => {
    p.q = +d.get('value');
    commit();
  });
}
function menuFor(e) {
  const target = e.currentTarget,
    id = target.dataset.doc,
    p = piece(id);
  const options = [['查看/编辑', () => viewDoc(id)]];
  if (!p) {
    if (target.dataset.slotType)
      options.push([
        '卸下',
        () => {
          const idx = target.dataset.slotType === 'basic' ? +target.dataset.slotIndex : npc.slots.indexOf(id);
          npc.slots[idx] = null;
          commit();
        },
      ]);
    return previewMenu(e, data.actor.items.get(id).name, options);
  }
  const inside = box()?.inside.includes(p);
  const list = inside ? box().inside : npc.items;
  const size = inside ? CATALOG[box().key][6].size : [5, 200];
  options.push(['发送聊天框', () => postItem(p)]);
  if (p.q > 1) options.push(['拆分', () => previewSplit(p, list, ...size, commit)]);
  if (!inside && info(p.key).type <= 3) options.push([p.worn ? '卸下' : '装备', () => toggleEquip(p)]);
  options.push([
    '删除',
    () =>
      modal('删除物品', details(p), '删除', () => {
        list.splice(list.indexOf(p), 1);
        if (boxId === id) boxId = null;
        commit();
      }),
  ]);
  previewMenu(e, info(p.key).name, options);
}
function openBox(p) {
  if (!npc.items.includes(p)) return;
  boxId = p.id;
  catalog.picked.bag = p.id;
  draw();
}
function paintInside() {
  const b = box();
  const [cols, rows] = CATALOG[b.key][6].size;
  const target = one('.inv-equipment');
  target.classList.add('open');
  const pane = node('section', null, 'inside');
  pane.innerHTML = `<header><b>${info(b.key).name} · ${cols} × ${rows}</b><button class="catalog-action" type="button">返回装备栏</button></header>
    <div class="inside-grid limbuscompany" style="grid-template-columns:repeat(${cols},var(--cell))"></div>
    <button type="button" class="catalog-action">整理</button><p>Ctrl + 单击存入或取出</p>`;
  target.append(pane);
  pane.querySelector('header button').onclick = () => {
    boxId = null;
    draw();
  };
  pane.lastElementChild.previousElementSibling.onclick = () => {
    b.inside = arrange(b.inside, cols, rows);
    commit();
  };
  const grid = pane.querySelector('.inside-grid');
  for (let i = 0; i < cols * rows; i++) {
    const cell = node('div', null, 'cg-cell');
    cell.style.gridArea = Math.floor(i / cols) + 1 + ' / ' + ((i % cols) + 1);
    grid.append(cell);
  }
  for (const p of b.inside) {
    const el = node('div', null, 'cg-item-tile rarity-' + itemDoc(p).system.rarity);
    el.style.gridArea = [p.y + 1, p.x + 1, 'span ' + p.h, 'span ' + p.w].join(' / ');
    el.dataset.doc = p.id;
    el.draggable = true;
    el.title = info(p.key).name;
    el.append(image(ART[p.key], 'cg-tile-icon'));
    if (p.q > 1) el.append(node('span', '×' + p.q, 'cg-tile-qty'));
    sizeArt(el, p);
    el.oncontextmenu = menuFor;
    grid.append(el);
  }
}
function move(p, inside, at, rotate = false) {
  if (!p || (inside && !box())) return;
  if (inside && (box() === p || CATALOG[p.key][6] || p.worn)) return notice('容器或穿戴中的物品不能放入背包');
  const from = npc.items.includes(p) ? npc.items : box().inside;
  const to = inside ? box().inside : npc.items;
  const size = inside ? CATALOG[box().key][6].size : [5, 200];
  const others = to.filter((x) => x !== p);
  const [w, h] = rotate ? [p.h, p.w] : [p.w, p.h];
  const spot = at
    ? canPlace(others, at.x, at.y, w, h, ...size)
      ? { ...at, w, h }
      : null
    : autoPlace(others, w, h, ...size);
  if (!spot) return notice('该位置放不下');
  if (from !== to) {
    from.splice(from.indexOf(p), 1);
    to.push(p);
  }
  Object.assign(p, spot, { rotated: (!!p.rotated !== rotate) !== !!spot.rotated });
  commit();
}
root.addEventListener('click', (e) => {
  if (!e.target.closest('.lc-popup,[data-panel],[data-ui=menu],[data-ui=lock]')) popup();
  const tile = e.target.closest('[data-doc]');
  if (!tile) return;
  const p = piece(tile.dataset.doc);
  if (p && box() && (e.ctrlKey || e.metaKey)) return move(p, npc.items.includes(p));
  if (page === 1) inspect(tile.dataset.doc);
});
root.ondblclick = (e) => {
  const tile = e.target.closest('[data-doc]');
  if (!tile) return;
  const p = piece(tile.dataset.doc);
  if (p && CATALOG[p.key][6]) openBox(p);
  else viewDoc(tile.dataset.doc);
};
root.ondragstart = (e) => {
  const tile = e.target.closest('[data-doc]');
  if (!tile) return;
  drag = { id: tile.dataset.doc, rotate: false };
  e.dataTransfer.setData('text/plain', drag.id);
};
root.ondragover = (e) => {
  if (drag) e.preventDefault();
};
root.ondragend = () => (drag = null);
root.ondrop = (e) => {
  e.preventDefault();
  if (!drag) return;
  const { id, rotate } = drag;
  drag = null;
  const p = piece(id),
    slot = e.target.closest('[data-slot-type]');
  if (slot) return assignSkill(id, slot);
  if (!p) return;
  const gear = e.target.closest('.equip-slot');
  if (gear) return toggleEquip(p, +gear.dataset.slot);
  const grid = e.target.closest('.inside-grid,[data-ui=bag-grid]');
  if (!grid) return;
  const inside = grid.classList.contains('inside-grid');
  const rect = grid.getBoundingClientRect(),
    size = grid.querySelector('.cg-cell').getBoundingClientRect().width;
  move(
    p,
    inside,
    {
      x: Math.floor((e.clientX - rect.left + grid.scrollLeft) / size),
      y: Math.floor((e.clientY - rect.top + grid.scrollTop) / size),
    },
    rotate,
  );
};
document.addEventListener('keydown', (e) => {
  if (panel.open || e.target.matches('input,select') || e.target.isContentEditable || e.repeat) return;
  if (e.key.toLowerCase() === 'c' && !e.ctrlKey && !e.metaKey) return lobby.hidden ? closeSheet() : openSheet();
  if (root.hidden) return;
  if (e.key === 'Escape') {
    if (one('.lc-popup:not([hidden])')) popup();
    else if (catalog.filtering) el['finish-filter'].click();
    else if (boxId) {
      boxId = null;
      draw();
    } else closeSheet();
  }
  if (e.key.toLowerCase() === 'r' && drag) drag.rotate = !drag.rotate;
  if (e.key === 'Enter' && e.target.matches('[role=button]')) e.target.click();
});
openSheet();
