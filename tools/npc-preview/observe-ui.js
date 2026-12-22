// 观察者能读到的信息。实际库存始终保留原始物品，死亡后交由战利品面板独立搜索。
const observing = () => npc.nonRational && npc.observation.level < finalRank;
const resistances = () => [...data.physical, ...data.sins];
const resistTitle = (r) => r.label + '抗性 · ' + r.text + ' ×' + r.value;

function clues() {
  const entries = new Map(resistances().map((r) => [r.key, resistTitle(r)]));
  for (const doc of data.actor.items.contents) {
    if (doc.type === 'skill' || doc.type === 'equipment') entries.set(doc.id, doc.name);
  }
  return entries;
}

function switchKind() {
  npc.nonRational = !npc.nonRational;
  page = npc.nonRational ? 1 : 2;
  boxId = drag = null;
  unlocked = false;
  catalog = newCatalogState();
  toast.hidden = true;
  previewMessages.length = 0;
  commit();
}

function clearObservation() {
  modal('重置观察', '观察等级将回到 Ⅰ，已揭露的信息会重新隐藏。体力和物品保持不变。', '重置', () => {
    npc.observation = newObservation();
    boxId = null;
    catalog = newCatalogState();
    toast.hidden = true;
    previewMessages.length = 0;
    commit();
  });
}

function damageDialog(selected) {
  const hp = npc.system.hp;
  if (!hp.value) return notice('体力已归零');
  const choices = (name, title, rows) => `<fieldset><legend>${title}</legend>
    <div class="damage-choices">${rows
      .map(
        (
          r,
        ) => `<label><input type="checkbox" name="${name}" value="${r.key}" ${r.key === selected ? 'checked' : ''}>
    <img alt="" src="${r.icon}">${r.label}</label>`,
      )
      .join('')}</div></fieldset>`;
  modal(
    '受到伤害',
    `<div class="damage-form">
    ${choices('physical', '物理类型', data.physical)}
    ${choices('sin', '罪孽属性', data.sins)}
    ${numberField('实际扣除体力', Math.min(5, hp.value), 1, hp.value)}
    </div>`,
    '受伤',
    (d) => {
      const types = [d.get('physical'), d.get('sin')];
      const loss = Number(d.get('value'));
      const keys = revealDamage(
        npc,
        loss,
        types,
        resistances().map((r) => r.key),
      );
      const revealed = resistances()
        .filter((r) => keys.includes(r.key))
        .map(resistTitle);
      changeHP(hp.value - loss);
      if (revealed.length) notice('已揭露　' + revealed.join('　') + (hp.value ? '' : '　· 体力归零'));
    },
  );
  const options = form.querySelectorAll('.damage-form input[type=checkbox]');
  const update = () => {
    form.querySelector('[data-button=ok]').disabled = ![...options].some((i) => i.checked);
  };
  for (const input of options)
    input.onchange = () => {
      for (const other of options) if (other !== input && other.name === input.name) other.checked = false;
      update();
    };
  update();
}

function revealCheck(success, target) {
  const entries = clues();
  const before = npc.observation.level;
  const keys = observe(npc, success, entries.keys(), target);
  if (!success) return '观察等级保持 ' + observationRanks[before];
  commit();
  const detail = observing() && keys.length ? '揭露　' + entries.get(keys[0]) : '全部抗性、装备和技能已公开';
  return (
    '观察等级 ' + observationRanks[before] + ' → ' + observationRanks[npc.observation.level] + '<br>' + esc(detail)
  );
}

function inspect(id) {
  if (!disclosed(npc, id)) return check('per', id);
  viewDoc(id);
}

function conceal(element, id) {
  // 替换整个控件，避免双击、悬停提示、右键或拖拽泄露原始内容。
  const btn = node('button', '???', 'unknown-doc');
  btn.title = '感知鉴定 · 揭露此项';
  btn.onclick = () => inspect(id);
  element.replaceWith(btn);
  return btn;
}

function renderObservation() {
  one('.lc-sheet').classList.add('creature');
  one('.lc-sanity').remove();
  el['pane-4'].remove();
  el['pc-foot'].remove();
  const badge = one('.lc-origin');
  const level = npc.observation.level;
  badge.innerHTML = '观察等级 <b>' + observationRanks[level] + '</b>';
  const observeBtn = node('button', observing() ? '感知鉴定' : '观察完成', 'observe-button');
  observeBtn.insertAdjacentHTML(
    'afterbegin',
    '<svg aria-hidden="true" viewBox="0 0 28 18"><path d="M1 9Q14 -7 27 9Q14 25 1 9Z"/><circle cx="14" cy="9" r="4"/></svg>',
  );
  observeBtn.disabled = !observing();
  observeBtn.onclick = () => check('per');
  badge.onclick = () => observeBtn.click();
  badge.title = observing() ? '感知成功时公开一项信息并提升一级' : '已公开全部信息';
  one('.lc-vitals').append(observeBtn);
  const rows = resistances();
  root.querySelectorAll('.lc-damage > span,.lc-sins .lc-values > span').forEach((span, i) => {
    const r = rows[i];
    if (!disclosed(npc, r.key)) {
      span.className = 'unknown-resist';
      span.querySelector('b').textContent = '???';
    }
    span.setAttribute('role', 'button');
    span.tabIndex = 0;
    span.dataset.resistance = r.key;
    span.title = r.label + ' · 点击模拟受到伤害';
    span.onclick = () => damageDialog(r.key);
  });
  const hurt = node('button', '受到伤害', 'hurt-button');
  hurt.onclick = () => damageDialog();
  one('.lc-ap').append(hurt);
  if (!observing()) return;
  for (const btn of root.querySelectorAll('.learn-points-btn')) btn.remove();
  for (const slot of root.querySelectorAll('[data-ui=pane-1] [data-doc]')) {
    const id = slot.dataset.doc;
    if (!disclosed(npc, id)) conceal(slot, id);
  }
  el['inventory-foot'].children[1].hidden = true;
  if (page === 2) renderObservedBag();
  if (page === 3) renderObservedSkills();
}

// 未完成观察时用只读目录，避免通过筛选条件、星芒消耗和训练菜单反查未知属性。
function renderObservedBag() {
  one('.inv-detail').remove();
  el['bag-filter'].remove();
  el['view-mode'].remove();
  const grid = el['bag-grid'];
  for (const cell of data.bagGrid.cells) {
    const div = node('div', null, 'cg-cell');
    div.style.gridArea = cell.row + ' / ' + cell.col;
    grid.append(div);
  }
  for (const doc of data.bagItems) {
    const p = doc.piece;
    const unknown = doc.type === 'equipment' && !disclosed(npc, doc.id);
    const b = node(
      'button',
      unknown ? '???' : null,
      unknown ? 'unknown-doc' : 'cg-item-tile rarity-' + doc.system.rarity,
    );
    b.style.gridArea = [p.y + 1, p.x + 1, 'span ' + p.h, 'span ' + p.w].join(' / ');
    if (!unknown) {
      b.append(image(doc.img, 'cg-tile-icon'), node('span', doc.name, 'cg-tile-name'));
      if (p.q > 1) b.append(node('span', '×' + p.q, 'cg-tile-qty'));
      sizeArt(b, p);
      b.title = doc.name;
    } else b.title = '感知鉴定 · 揭露此项';
    b.onclick = () => (unknown ? inspect(doc.id) : viewDoc(doc.id));
    grid.append(b);
  }
  el['equipped-count'].textContent = data.gear.length + ' / 9';
  for (const { item } of data.equipmentGrid) {
    const b = node('button', null, 'equip-slot');
    el.equipment.append(b);
    if (!item) continue;
    if (!disclosed(npc, item.id)) conceal(b, item.id);
    else {
      b.append(image(item.img));
      b.title = item.name;
      b.onclick = () => inspect(item.id);
    }
  }
}

function renderObservedSkills() {
  const board = node('section', null, 'observed-skills');
  for (const [type, label] of Object.entries(skillTypes)) {
    const group = node('section');
    group.append(node('h2', label));
    for (const d of data.actor.items.contents.filter((d) => d.type === 'skill' && d.system.type === type)) {
      const shown = disclosed(npc, d.id);
      const btn = node('button', null, shown ? 'identified' : 'unknown-doc');
      if (shown) btn.append(image(d.img), node('b', d.name), node('small', d.system.diceFormula));
      else btn.textContent = '???';
      btn.title = shown ? d.name : '感知鉴定 · 揭露此项';
      btn.onclick = () => inspect(d.id);
      group.append(btn);
    }
    board.append(group);
  }
  el['pane-3'].replaceChildren(board);
}
