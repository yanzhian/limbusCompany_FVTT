const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
const esc = Handlebars.escapeExpression;
const editorText = (html) => {
  const tmp = document.createElement('div');
  tmp.innerHTML = html.replaceAll('</p>', '\n').replaceAll('<br>', '\n');
  return tmp.textContent.trim();
};
Handlebars.registerHelper({
  eq(a, b, opts) {
    const ok = a === b;
    return opts.fn ? (ok ? opts.fn(this) : opts.inverse(this)) : ok;
  },
  and: (...args) => args.slice(0, -1).every(Boolean),
  or: (...args) => args.slice(0, -1).some(Boolean),
  not: (a) => !a,
  gt: (a, b) => a > b,
  trim: (a) => a.trim(),
  join: (a, b) => a.join(b),
  split: (a, b) => (Array.isArray(a) ? a : a.split(b)),
  linkify: (a) => a,
  isResistWeak(a, opts) {
    return parseFloat(a.slice(1)) < 1 ? opts.fn(this) : opts.inverse(this);
  },
  selectOptions(values, opts) {
    return new Handlebars.SafeString(
      values
        .map((v) => '<option ' + (v === opts.hash.selected ? 'selected' : '') + '>' + esc(v) + '</option>')
        .join(''),
    );
  },
  editor(value, opts) {
    return new Handlebars.SafeString(
      '<textarea class="editor-sample" name="' +
        esc(opts.hash.target) +
        '">' +
        esc(editorText(value)) +
        '</textarea>',
    );
  },
});
let type = 'skill',
  key = type,
  locked = true,
  panel = '',
  copy = null,
  index = 1,
  states = {},
  data,
  clock;
const types = Object.keys(labels);
const nav = $('#types');
$$('[data-ico]').forEach((el) => (el.innerHTML = icon(el.dataset.ico)));
nav.innerHTML = types
  .map((t) => '<button data-type="' + t + '"><img alt="" src="' + art[t] + '">' + labels[t] + '</button>')
  .join('');
function tell(s) {
  $('#notice').textContent = s;
  clearTimeout(clock);
  clock = setTimeout(() => ($('#notice').textContent = ''), 2150);
}
const dialog = $('dialog');
function promptSample(title, content, ok, done, destructive = false) {
  $('h3', dialog).textContent = title;
  $('#dialog-content').innerHTML = content;
  $('.main-action', dialog).textContent = ok;
  $('.main-action', dialog).classList.toggle('danger', destructive);
  $('[value="cancel"]', dialog).hidden = !done;
  dialog.returnValue = '';
  dialog.onclose = () => {
    if (dialog.returnValue === 'ok') done?.(Object.fromEntries(new FormData($('form', dialog))));
  };
  dialog.showModal();
}
function show(typeKey, variant = typeKey) {
  setCardClosed(false);
  type = typeKey;
  key = variant;
  panel = '';
  data = states[key] ??= sampleData(key, type);
  for (const btn of $$('button', nav)) btn.setAttribute('aria-pressed', btn.dataset.type === type);
  const active = $('[aria-pressed="true"]', nav);
  if (nav.scrollWidth > nav.clientWidth)
    nav.scrollLeft = active.offsetLeft - nav.offsetLeft - nav.clientWidth / 2 + active.clientWidth / 2;
  $('#variants').innerHTML =
    variants[type]
      ?.map(
        ([k, v]) => '<button data-variant="' + k + '" aria-pressed="' + (key === k) + '">' + v + '</button>',
      )
      .join('') || '<strong>' + esc(data.item.name) + '</strong>';
  render('top');
}
function render(scroll = 'keep') {
  const { system, form } = data;
  data.rarityLabel = { common: '平装', fine: '精良', epic: '史诗', artistic: '艺术', mythic: '神话' }[
    system.rarity
  ];
  if (type === 'equipment') {
    data.subtypeLabel = data.subtypes[system.subtype];
    data.isWeapon = system.subtype === 'weapon';
    data.isUpper = system.subtype === 'upper';
    data.rangeTypeLabel = system.rangeType === 'melee' ? '近战' : '远程';
    data.rangeFt = system.range * 5 + ' ft';
  }
  if (type === 'panic') data.panicTypeLabel = data.panicTypes[system.panicType] || '未指定类型';
  if (type === 'skill') {
    data.sinColor = config.SIN_COLORS[system.sinType];
    data.spreadModes = spreadModes;
    data.formSpreadMode ??= 'chain';
    data.formSpreadRange ??= 1;
    data.spreadMode = spreadModes[data.formSpreadMode];
    data.showSpread = form.weight >= 2 || data.formSpreadMode !== 'chain' || data.formSpreadRange > 1 || data.isEgo;
    data.weightSquares = Array.from({ length: Math.min(form.weight, 8) }, () => 1);
    data.spreadFt = data.formSpreadRange * 5 + 2.5 + 'ft';
  }
  if (!variants[type]) $('#variants strong').textContent = data.item.name;
  Object.assign(data, {
    isLocked: locked,
    trainCanToggle: !locked,
    canEditVfx: !locked,
    recipeCount: data.recipes.length,
    activitiesExpanded: panel === 'activity',
    vfxExpanded: panel === 'vfx',
    clipboardActivityName: copy?.name,
  });
  const html = templates[type === 'material' ? 'consumable' : type](data);
  for (const root of $$('.card')) {
    const modern = root.classList.contains('lc-item-ui');
    const h = ($('.rewards-scroll', root) ?? $('.equip-body', root))?.scrollTop || 0;
    const intro = $('.background-sheet :is(.item-desc-display,.editor-sample)', root)?.scrollTop || 0;
    root.innerHTML = html;
    // 旧按钮对照样稿保留折叠示例。新版编辑器由 tools/activity-preview 单独构建。
    if (data.activitiesExpanded) $('.equip-body', root)?.insertAdjacentHTML('beforeend', previewActivities(data));
    root.classList.toggle('item-sheet-locked', locked);
    if (modern) {
      decorateItemButtons(root, !!copy);
      setupItemHeader(root);
      if (type === 'background') {
        if (scroll !== 'top') $('.item-desc-display,.editor-sample', root).scrollTop = intro;
      }
    } else setupOriginal(root, type, data);
    const scroller = $('.rewards-scroll', root) ?? $('.equip-body', root);
    scroller.scrollTop = scroll === 'end' ? scroller.scrollHeight : scroll === 'top' ? 0 : h;
  }
}
function toggleEdit() {
  locked = !locked;
  render(panel ? 'end' : 'top');
}
function compare(visible = $('.previous').hidden) {
  $('.previous').hidden = !visible;
  $('[data-tool="compare"]').setAttribute('aria-pressed', visible);
  render(panel ? 'end' : 'keep');
}
// 只改窗口的像素宽高，保留当前表单、正文滚动位置和图标的原始尺寸。
const stage = $('.stage');
const grip = $('#card-resize');
const slider = $('#width');
const defaults = { width: 460, height: 500 };
let size = defaults;
let drag = null;

function layoutCards() {
  const available = stage.clientWidth;
  if (!available) return;
  slider.max = available;
  slider.min = Math.min(340, available);
  slider.value = size.width;
  const width = slider.valueAsNumber;
  stage.style.setProperty('--width', width + 'px');
  stage.style.setProperty('--height', size.height + 'px');
  $('#measure').value = width + ' × ' + size.height;
}
function resizeCard(width, height) {
  size = {
    width: Math.min(+slider.max, Math.max(+slider.min, Math.round(width))),
    height: Math.max(360, Math.round(height)),
  };
  layoutCards();
}
function resetSize() {
  size = defaults;
  layoutCards();
}
grip.onpointerdown = (event) => {
  if (event.button !== 0 || drag) return;
  event.preventDefault();
  grip.focus({ preventScroll: true });
  grip.setPointerCapture(event.pointerId);
  const { width, height } = $('.updated .card').getBoundingClientRect();
  drag = { x: event.pageX, y: event.pageY, width, height };
};
grip.onpointermove = (event) => {
  if (!drag || !grip.hasPointerCapture(event.pointerId)) return;
  resizeCard(drag.width + event.pageX - drag.x, drag.height + event.pageY - drag.y);
};
grip.onlostpointercapture = () => {
  drag = null;
};
grip.ondblclick = resetSize;
grip.onclick = (event) => {
  if (event.detail === 0) resetSize();
};
grip.onkeydown = (event) => {
  const delta = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[event.key];
  if (!delta) return;
  event.preventDefault();
  event.stopPropagation();
  const step = event.shiftKey ? 1 : 10;
  resizeCard(slider.valueAsNumber + delta[0] * step, size.height + delta[1] * step);
  grip.scrollIntoView({ block: 'nearest', inline: 'nearest' });
};
function editLine(title, entry, onSave) {
  promptSample(
    title,
    '<label>名称</label><input required maxlength="26" name="name" value="' +
      esc(entry.name) +
      '">' +
      (entry.trigger
        ? '<label>触发时机</label><input name="trigger" required maxlength="12" value="' +
          esc(entry.trigger) +
          '">'
        : ''),
    '确认',
    (v) => {
      onSave({ ...entry, ...v });
      render('end');
    },
  );
}
function remove(list, entry) {
  promptSample(
    '确认移除',
    '移除「' + esc(entry.name || entry.item?.name || '等级 ' + entry.level) + '」？',
    '移除',
    () => {
      list.splice(list.indexOf(entry), 1);
      render('end');
    },
    true,
  );
}
function pasted(vfx) {
  promptSample(
    vfx ? '添加特效 JSON' : '粘贴 JSON',
    '<label>样例名称</label><textarea name="json" required>' +
      esc(JSON.stringify(vfx ? { name: '落刃' } : { name: '蓄力', trigger: '攻击前' }, null, 2)) +
      '</textarea>',
    '添加',
    (v) => {
      try {
        const rows = [JSON.parse(v.json)].flat();
        if (!rows.length || rows.some((r) => typeof r?.name !== 'string' || !r.name.trim())) throw Error();
        for (const r of rows)
          (vfx ? data.system.vfxProjects : data.activities).push({
            id: 'new' + index++,
            name: r.name,
            trigger: String(r.trigger || '使用时'),
          });
        render('end');
      } catch {
        tell('请填写带有名称的有效 JSON');
      }
    },
  );
}

function onButton(btn) {
  const a = btn.classList;
  if (a.contains('stellar-cost-edit'))
    return promptSample(
      '星芒费用',
      '<input aria-label="星芒费用" type="number" min="0" required name="cost" value="' +
        esc(data.system.stellarCost) +
        '">',
      '确认',
      ({ cost }) => {
        data.system.stellarCost = Number(cost);
        render();
      },
    );
  if (a.contains('sheet-lock-icon') || a.contains('bg-edit-rewards-btn') || a.contains('rb-toggle-edit'))
    return toggleEdit();
  if (a.contains('activity-edit-toggle') || a.contains('vfx-edit-toggle')) {
    const next = a.contains('activity-edit-toggle') ? 'activity' : 'vfx';
    panel = panel === next ? '' : next;
    return render(panel ? 'end' : 'top');
  }
  if (a.contains('ego-form-toggle')) {
    data.isCorrode = !data.isCorrode;
    data.egoFormLabel = data.isCorrode ? '侵蚀' : '觉醒';
    data.form.sanityCost = data.isCorrode ? 25 : 15;
    data.diceFormulaDisplay = data.isCorrode ? '20-1D8' : '2D6+8';
    return render();
  }
  if (a.contains('skill-train-badge') && !locked) {
    const n = (data.trainLevel - 2) % 3;
    data.trainLevel = n + 3;
    data.trainIcon = trainArt[n];
    data.trainNumeral = ['Ⅲ', 'Ⅳ', 'Ⅴ'][n];
    data.trainIsBase = !n;
    render();
    return;
  }
  if (a.contains('item-send-chat'))
    return promptSample(
      '发送聊天框',
      '<div class="chat-preview"><img src="' +
        data.item.img +
        '" alt=""><div><b>' +
        esc(data.item.name) +
        '</b><br>' +
        labels[type] +
        '</div></div>',
      '关闭',
    );
  if (a.contains('item-start-clash'))
    return promptSample('发起对抗', esc(data.item.name) + '　' + esc(data.diceFormulaDisplay), '确认', () =>
      tell('已模拟发起对抗'),
    );
  if (a.contains('item-activate') || a.contains('skillbook-learn-btn')) {
    const verb = a.contains('item-activate') ? '激活' : '学习技能';
    return promptSample(verb, '「' + esc(data.item.name) + '」', '确认', () => {
      if (type === 'consumable') data.system.quantity = Math.max(0, data.system.quantity - 1);
      render();
      tell('已模拟' + verb);
    });
  }
  const idx = Number(btn.closest('[data-activity-idx]')?.dataset.activityIdx);
  const entry = data.activities[idx];
  if (a.contains('activity-copy-btn')) {
    copy = { ...entry };
    render();
    return tell('已复制「' + copy.name + '」');
  }
  if (a.contains('activity-dupe-btn')) {
    data.activities.splice(idx + 1, 0, { ...entry, name: entry.name + ' 副本' });
    return render('end');
  }
  if (a.contains('activity-paste-btn')) {
    if (!copy) return tell('请先复制一条效果');
    data.activities.push({ ...copy });
    return render('end');
  }
  if (a.contains('activity-paste-json-btn')) return pasted(false);
  if (a.contains('activity-delete-btn')) return remove(data.activities, entry);
  if (a.contains('activity-edit-btn'))
    return editLine('编辑激活效果', entry, (e) => (data.activities[idx] = e));
  if (a.contains('activity-add-btn'))
    return editLine('添加效果', { name: '新效果', trigger: '使用时' }, (e) => data.activities.push(e));
  if (a.contains('vfx-delete'))
    return remove(
      data.system.vfxProjects,
      data.system.vfxProjects.find((v) => v.id === btn.dataset.id),
    );
  if (a.contains('vfx-import')) return pasted(true);
  if (a.contains('vfx-preview'))
    return promptSample(
      '特效预览',
      '<div class="preview-slash"><img src="' + data.item.img + '" alt=""></div>',
      '关闭',
    );
  if (a.contains('bg-add-level')) {
    data.levelRewards.push({
      level: (data.levelRewards.at(-1)?.level || 0) + 1,
      id: 'level' + index++,
      items: [itemRef('needle', '紧急恢复针剂')],
    });
    return render('end');
  }
  const level = data.levelRewards.find((r) => r.id === btn.dataset.levelId);
  if (a.contains('bg-level-remove')) return remove(data.levelRewards, level);
  if (a.contains('bg-item-remove')) {
    const list = level?.items || data.startingItems;
    return remove(
      list,
      list.find((ref) => ref.id === btn.dataset.refId),
    );
  }
  const r = data.recipes.find((v) => v.id === btn.dataset.recipeId);
  if (a.contains('rb-delete')) return remove(data.recipes, r);
  if (a.contains('rb-edit')) return editLine('编辑配方', r, (e) => Object.assign(r, e));
  if (a.contains('rb-add'))
    return editLine(
      '添加新配方',
      recipe('needle', '紧急恢复针剂', '配制针剂', ingredients(['herbs', '血药粉', 1])),
      (e) => data.recipes.push({ ...e, id: 'recipe' + index++ }),
    );
  if (a.contains('sin-cost-add-btn')) data.sinCosts.push({ sinType: 'lust', amount: 1 });
  if (a.contains('sin-cost-remove-btn')) data.sinCosts.splice(btn.dataset.idx, 1);
  if (a.contains('res-change-add-btn')) data.egoResChanges.push({ sinType: 'gloom', multiplier: 'x1.0' });
  if (a.contains('res-change-remove-btn')) data.egoResChanges.splice(btn.dataset.idx, 1);
  render();
}
function setCardClosed(closed) {
  $('.updated .card').hidden = closed;
  $('.closed-card').hidden = !closed;
}
function setMenu(open) {
  const menu = $('#window-menu');
  menu.hidden = !open;
  $('[data-window=more]').setAttribute('aria-expanded', String(open));
}
async function copySampleId(uuid) {
  const value = uuid ? 'Item.' + data.item.id : data.item.id;
  const title = uuid ? '示例 UUID' : '示例 ID';
  try {
    await navigator.clipboard.writeText(value);
    tell('已复制' + title);
  } catch {
    // 某些浏览器不允许本地 HTML 访问剪贴板。
    promptSample(title, '<input readonly aria-label="' + title + '" value="' + esc(value) + '">', '关闭');
    $('#dialog-content input').select();
  }
}
function windowAction(action) {
  switch (action) {
    case 'more':
      return setMenu($('#window-menu').hidden);
    case 'copy':
      return copySampleId(false);
    case 'close':
      setCardClosed(true);
      $('[data-tool=reopen]').focus();
      return;
    case 'image':
      return promptSample(data.item.name, '<img alt="" src="' + data.item.img + '">', '关闭');
    case 'reset':
      delete states[key];
      show(type, key);
      tell('已重置当前样例');
      return;
  }
}
document.addEventListener('contextmenu', (e) => {
  if (!e.target.closest('[data-window=copy]')) return;
  e.preventDefault();
  setMenu(false);
  copySampleId(true);
});
document.addEventListener('click', (e) => {
  if (dialog.open) return;
  const btn = e.target.closest('button,[role=button]');
  if (btn?.dataset.window !== 'more') setMenu(false);
  if (btn?.dataset.window) return windowAction(btn.dataset.window);
  if (btn?.dataset.tool === 'reopen') {
    setCardClosed(false);
    $('.updated .sheet-lock-icon').focus();
    return;
  }
  if (btn?.dataset.type) return show(btn.dataset.type);
  if (btn?.dataset.variant) return show(type, btn.dataset.variant);
  if (btn?.dataset.tool === 'compare') return compare();
  if (btn?.dataset.tool === 'reset') {
    states = {};
    locked = true;
    copy = null;
    resetSize();
    show(type, key);
    tell('已重置样例');
    return;
  }
  if (btn?.closest('.card')) {
    e.preventDefault();
    onButton(btn);
    return;
  }
  if (e.target.matches('.item-sheet-icon,.skill-slot-img,.bg-item-icon,.cg-tile-icon'))
    promptSample(
      e.target.closest('[data-item-name]')?.dataset.itemName || data.item.name,
      '<img alt="" src="' + e.target.src + '">',
      '关闭',
    );
});
document.addEventListener('keydown', (e) => {
  if (dialog.open || e.altKey || e.ctrlKey || e.metaKey || e.target.matches('input,textarea,select')) return;
  if (e.key === 'Escape' && !$('#window-menu').hidden) {
    setMenu(false);
    $('[data-window=more]').focus();
    return;
  }
  if (e.target.matches('[role=button]') && [' ', 'Enter'].includes(e.key)) {
    e.preventDefault();
    e.target.click();
    return;
  }
  if (e.key.toLowerCase() === 'l') toggleEdit();
  if (e.key.toLowerCase() === 'c') compare();
  if (['ArrowRight', 'ArrowLeft'].includes(e.key)) {
    e.preventDefault();
    show(types[(types.indexOf(type) + (e.key === 'ArrowRight' ? 1 : -1) + types.length) % types.length]);
  }
});
slider.oninput = () => resizeCard(slider.valueAsNumber, size.height);
new ResizeObserver(layoutCards).observe(stage);
layoutCards();
$('#spread').onsubmit = (e) => e.preventDefault();
$('#spread').oninput = (e) => {
  const t = e.target;
  if (t.matches('.bg-level-input')) {
    for (const el of $$('.bg-level-input')) if (el.dataset.levelId === t.dataset.levelId) el.value = t.value;
    return;
  }
  if (t.matches('.container-search')) {
    for (const el of $$('.container-search')) el.value = t.value;
    for (const tile of $$('.cg-item-tile'))
      tile.classList.toggle('cg-hidden', !tile.dataset.itemName.includes(t.value));
    return;
  }
  if (t.matches('.spread-mode-sel,.spread-range-input')) {
    const mode = t.matches('.spread-mode-sel');
    data[mode ? 'formSpreadMode' : 'formSpreadRange'] = t.value;
    for (const el of $$(mode ? '.spread-mode-sel' : '.spread-range-input')) el.value = t.value;
    if (mode) {
      for (const el of $$('.spread-shape')) el.textContent = spreadModes[t.value].shape || '';
      for (const el of $$('.spread-mode-sel')) el.title = spreadModes[t.value].hint;
    } else {
      for (const el of $$('.spread-ft')) el.textContent = t.value * 5 + 2.5 + 'ft';
    }
    return;
  }
  if (t.matches(".weight-input[name='system.weight']"))
    for (const el of $$('.spread-box')) el.classList.toggle('on', Number(t.value) >= 2 || data.isEgo || data.formSpreadMode !== 'chain' || data.formSpreadRange > 1);
  if (!t.name) return;
  for (const input of $$('[name]', $('#spread')))
    if (input.name === t.name && input !== t) {
      if (t.type === 'checkbox') input.checked = t.checked;
      else input.value = t.value;
    }
};
$('#spread').onchange = (e) => {
  const t = e.target;
  if (t.matches('.vfx-preset') && t.value) {
    data.system.vfxProjects.push({ id: 'vfx' + index++, name: t.selectedOptions[0].textContent });
    return render('end');
  }
  if (t.matches('.bg-level-input')) {
    data.levelRewards.find((r) => r.id === t.dataset.levelId).level = +t.value;
    return;
  }
  if (!t.name) return;
  if (type === 'consumable' && t.name === 'system.stackable') {
    data.system.stackable = t.checked;
    $('.stack-limit').hidden = !t.checked;
    $('.stack-limit input').disabled = !t.checked;
    return;
  }
  if (t.name === 'system.stackLimit') {
    if (!t.validity.valid || (t.value && !Number.isSafeInteger(t.valueAsNumber))) {
      tell('堆叠上限请填写正整数，留空表示不限');
      t.value = data.system.stackLimit ?? '';
    } else data.system.stackLimit = t.value ? t.valueAsNumber : null;
    return;
  }
  if (t.name === 'name') data.item.name = t.value;
  else if (t.name === 'system.type') return show('skill', t.value === 'basic' ? 'skill' : t.value);
  else {
    const parts = t.name.split('.').slice(1);
    const target = parts.pop();
    let obj = data.system;
    if (parts[0] === 'sinCost') {
      obj = data.sinCosts;
      parts.shift();
    } else if (parts[0] === 'egoResistanceAdj') {
      obj = data.egoResChanges;
      parts.shift();
    } else if (type === 'skill' && target in data.form) obj = data.form;
    for (const k of parts) obj = obj?.[k];
    if (!obj) return;
    if (t.matches('textarea')) obj[target] = esc(t.value).replaceAll('\n', '<br>');
    else if (target === 'tags') obj.tags = t.value.split('/');
    else if (target === 'diceFormula') data.diceFormulaDisplay = t.value;
    else obj[target] = t.type === 'number' ? Number(t.value) : t.type === 'checkbox' ? t.checked : t.value;
  }
};
show(type);
