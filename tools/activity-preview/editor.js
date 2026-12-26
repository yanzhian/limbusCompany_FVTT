const $ = (s) => document.querySelector(s);
const $$ = (s) => Array.from(document.querySelectorAll(s));
const storageKey = 'limbus.activity-preview.v1';
const fresh = (name = '', trigger = '') => ({
  name,
  trigger,
  preconditions: [],
  costs: [],
  effects: [],
  limit: { type: 'unlimited', count: 1 },
});
function samples() {
  const hit = fresh('空间裂隙', '命中时');
  hit.effects = [{ ...newRow('effects', 'addBuff'), buff: 'rupture', intensity: 2 }];
  const charge = fresh('充能强化', '使用时');
  charge.costs = [{ ...newRow('costs', 'forced'), buff: 'charge', stacks: 10 }];
  charge.effects = [{ ...newRow('effects', 'baseValue'), value: '+2' }];
  const power = fresh('蓄力', '攻击前');
  power.effects = [{ ...newRow('effects', 'addBuff'), target: 'self', buff: 'charge', stacks: 5 }];
  const speed = fresh('速度压制', '攻击前');
  speed.preconditions = [{ ...newRow('preconditions', 'targetCompare'), perEach: true, maxTimes: 4 }];
  speed.effects = [{ ...newRow('effects', 'baseValue'), value: '+1' }];
  const action = fresh('行动压制', '反应');
  action.preconditions = [{ ...newRow('preconditions', 'targetCompare'), attrType: 'ap' }];
  action.effects = [newRow('effects', 'seismicBlast')];
  return [speed, action, hit, charge, power];
}
function restore() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    if (Array.isArray(saved)) return saved;
  } catch {}
  return samples();
}
let library = restore(),
  index = 0,
  draft,
  active,
  clean,
  clip = null,
  menu = null,
  toastTimer,
  invalid = '',
  confirmAction,
  backFocus;
function persist() {
  try {
    localStorage.setItem(storageKey, JSON.stringify(library));
    return true;
  } catch {
    return false;
  }
}
function notify(message) {
  clearTimeout(toastTimer);
  const el = $('#toast');
  el.textContent = message;
  el.hidden = false;
  toastTimer = setTimeout(() => (el.hidden = true), 2000);
}
function button(action, glyph, title, extra = '') {
  return `<button type="button" data-act="${action}" title="${title}" aria-label="${title}" ${extra}>${icon(glyph)}</button>`;
}
function load(idx, item) {
  index = idx;
  draft = structuredClone(item || library[idx] || fresh());
  active =
    draft.preconditions[0]?.type === 'targetCompare'
      ? 'preconditions.0'
      : draft.effects.length
        ? 'effects.0'
        : '';
  clean = JSON.stringify(library[idx] ?? fresh());
  invalid = '';
  render();
  $('#form').scrollTop = 0;
}
const dirty = () => JSON.stringify(draft) !== clean;
function ask(title, msg, verb, fn) {
  closeMenu();
  backFocus = document.activeElement;
  $('#overlay').hidden = false;
  $('#window').inert = true;
  $('#modal').innerHTML =
    `<h2>${esc(title)}</h2><div>${msg}</div><div class="buttons"><button class="ib-action" data-act="dismiss">取消</button><button class="ib-action save" data-act="accept">${esc(verb)}</button></div>`;
  confirmAction = fn;
  ($('#modal textarea') || $('#modal [data-act="dismiss"]')).focus();
}
function dismiss() {
  $('#overlay').hidden = true;
  $('#window').inert = false;
  backFocus?.focus({ preventScroll: true });
}
function switchTo(fn) {
  if (dirty()) ask('放弃本次修改？', '未保存的编辑内容将丢失。', '放弃修改', fn);
  else fn();
}
function setLibrary() {
  $('#qty').textContent = library.length + (index === -1 ? 1 : 0);
  const entries = index === -1 ? [...library, draft] : library;
  $('#library').innerHTML = entries
    .map((item, i) => {
      const key = i === library.length ? -1 : i,
        selected = key === index;
      const current = selected ? draft : item;
      const effect = current.effects[0],
        mark = effect?.buff || effect?.trigBuff || (effect?.type === 'seismicBlast' ? 'seismicBlast' : '');
      const glyph = picture(pick('buff', mark), effect?.type === 'baseValue' ? 'dice' : 'vfx');
      return `<button class="record" data-act="load" data-index="${key}" aria-pressed="${selected}">
    <span class="art">${glyph}</span><span class="entry"><b>${esc(current.name || '新规则')}</b><small>${esc(current.trigger || '待选时机')}</small></span>${selected ? icon('next') : ''}</button>`;
    })
    .join('');
  $('#rail').classList.remove('show');
}
function heading() {
  $('#heading').innerHTML =
    `<button class="rail-open" data-act="rail" aria-label="触发规则">${icon('list')}</button>
  <div class="effect-name"><label for="name">规则名称</label>
   <div><input aria-label="规则名称" type="text" id="name" data-path="name" autocomplete="off" placeholder="输入规则名称" value="${esc(draft.name)}">${button('rename', 'edit', '重命名')}</div>
  </div>
  <div class="tools">${button('copy', 'copy', '复制规则') + button('dupe', 'dupe', '创建副本') + button('delete', 'trash', '删除规则')}</div>`;
}
function selectButton(path, kind, title, multi = false) {
  const value = valueAt(draft, path);
  const selected = multi ? valueAt(draft, path.replace(/buff$/, 'buffs')) || [] : [value].filter(Boolean);
  const name = selected.map((k) => label(kind, k)).join(' / ');
  const blank = !name;
  return `<button class="select ${blank ? 'placeholder' : ''}" type="button" data-act="select" data-path="${path}" data-kind="${kind}" data-multi="${multi}" aria-haspopup="listbox" aria-expanded="false" aria-label="${esc(title)}" title="${esc(name || title)}">
  ${picture(pick(kind, selected[0]))}<span>${esc(name || (kind === 'tremor' ? '不附带' : editableTypes.includes(kind) ? '输入或选择' + title : '请选择' + title))}</span>${icon('down')}</button>`;
}
function number(path, title, min = 1, max = 9999) {
  const n = valueAt(draft, path);
  return `<div class="number">${button('dec', 'minus', '减少' + title)}<input aria-label="${title}" type="number" data-path="${path}" min="${min}" max="${max}" value="${esc(n)}">${button('inc', 'plus', '增加' + title)}</div>`;
}
function control(base, f) {
  const path = base + '.' + f.name;
  const v = valueAt(draft, path);
  let body = '';
  if (f.control === 'poolDelete') return button('poolDel', 'trash', '删除候选', `data-index="${f.index}"`);
  if (f.control === 'poolAdd')
    return `<button class="add" data-act="poolAdd">${icon('plus')}添加候选</button>`;
  if (f.control === 'select') body = selectButton(path, f.kind, f.title, f.multi);
  if (f.control === 'num') body = number(path, f.title, f.min, f.max);
  if (f.control === 'text')
    body = `<input class="entry-field" data-path="${path}" aria-label="${f.title}" value="${esc(v)}" placeholder="${esc(f.placeholder)}">`;
  if (f.control === 'check')
    body = `<label class="toggle"><input type="checkbox" data-path="${path}" ${v ? 'checked' : ''}>${f.title}</label>`;
  if (f.control === 'many')
    body = `<div class="many">${opts[f.kind].map((o) => `<button type="button" data-act="many" data-path="${path}" data-value="${o.key}" aria-pressed="${v.includes(o.key)}">${picture(o)}${o.label}</button>`).join('')}</div>`;
  const extra = f.showConsumeAll
    ? `<label class="consume-all" title="消耗全部余量，按整份计算倍数。上限只限制效果倍数。"><input type="checkbox" data-path="${base}.consumeAll" ${valueAt(draft, base).consumeAll ? 'checked' : ''}>全部消耗</label>`
    : '';
  return `<div class="field ${f.control}Field ${invalid === path ? 'invalid' : ''}" data-field="${path}">${f.control === 'check' ? '' : '<div class="caption">' + f.title + extra + '</div>'}${body}</div>`;
}
function editRow(group, r, i) {
  const base = group + '.' + i;
  const open = active === base;
  const extra = `data-path="${base}"`;
  let body = '';
  if (open) {
    const fields = buildFields(group, r);
    for (const f of fields) {
      if (f.name.endsWith('.buff')) body += '<div class="pool">';
      body += control(base, f);
      if (f.control === 'poolDelete') body += '</div>';
    }
    if (group === 'effects' && r.type === 'discard')
      body += '<div class="format-hint discard-hint">没有可丢弃的技能时，仍继续结算其他效果。</div>';
    if (
      group === 'effects' &&
      includes('hpAdj sanityAdj apAdj weightAdj diceAdj diceFacesAdj baseValue', r.type)
    )
      body += '<div class="format-hint">填 3 设为固定值，填 +3 或 -3 增减数值，也可输入 1D4+2。</div>';
  } else
    body = `<button data-act="expand" ${extra} class="compact"><span>${describe(group, r)}</span>${icon('down')}</button>`;
  return `<div class="row ${open ? 'open' : ''}" data-row="${base}"><div class="${open ? 'grid' : ''}">${body}</div>
  <div class="row-tools">${button('remove', 'cross', '移除' + rowLabels[group], extra)}${open ? button('expand', 'up', '收起编辑', extra) : ''}</div></div>`;
}
const needsCondition = () => draft.trigger === '反应';
function section(num, title, key, content, required = false) {
  return `<section class="step ${key} ${active.startsWith(key + '.') ? 'expanded' : ''}">
   <div class="stephead"><span class="diamond"><b>${num}</b></span><b>${title}</b><small class="${required ? 'required' : ''}">${required ? '必选' : '可选'}</small>
   ${draft[key]?.length && rowLabels[key] ? `<button type="button" class="add another" data-act="add" data-group="${key}" title="追加${rowLabels[key]}" aria-label="追加${rowLabels[key]}">${icon('plus')}追加${rowLabels[key]}</button>` : ''}</div>
   <div class="values">${content}</div></section>`;
}
function rows(k) {
  return draft[k].length
    ? draft[k].map((r, i) => editRow(k, r, i)).join('')
    : `<button class="add ${k === 'effects' ? 'needed' : ''} ${invalid === k ? 'invalid' : ''}" data-act="add" data-group="${k}">${icon('plus')}添加${rowLabels[k]}</button>`;
}
function steps() {
  const l = draft.limit;
  const choices = opts.limit
    .map(
      (o) =>
        `<button type="button" data-act="limit" aria-pressed="${o.key === l.type}" data-value="${o.key}">${o.label}</button>`,
    )
    .join('');
  const count = l.type === 'unlimited' ? '' : number('limit.count', '次数') + '<span>次</span>';
  const trigger = `<div class="${invalid === 'trigger' ? 'invalid' : ''}" data-field="trigger">${selectButton('trigger', 'trigger', '触发时机')}</div>`;
  $('#form').innerHTML =
    section(1, '触发时机', 'trigger', trigger, true) +
    section(2, '前置条件', 'preconditions', rows('preconditions'), needsCondition()) +
    section(3, '消耗', 'costs', rows('costs')) +
    section(4, '效果', 'effects', rows('effects'), true) +
    section(5, '次数限制', 'limit', '<div class="segments">' + choices + '</div>' + count);
}
// 单一差值条件配合固定修正时，直接显示最终加减上限，公式及复合条件仍显示倍数。
function adjustmentCap() {
  const [cond] = draft.preconditions,
    [eff] = draft.effects;
  if (
    draft.preconditions.length !== 1 ||
    !scalesGap(cond) ||
    !cond.maxTimes ||
    draft.costs.length ||
    draft.effects.length !== 1 ||
    eff.type !== 'baseValue' ||
    !/^[+-]\d+$/.test(eff.value)
  )
    return '';
  const amount = Number(eff.value) * cond.maxTimes;
  return Number.isSafeInteger(amount) ? '（最多 ' + (amount > 0 ? '+' : '') + amount + '）' : '';
}
function review() {
  const group = (key, join) => draft[key].map((r) => describe(key, r)).join(join);
  const l = draft.limit;
  const cap = adjustmentCap();
  const condition = draft.preconditions.length
    ? '若' +
      (cap
        ? describe('preconditions', { ...draft.preconditions[0], maxTimes: 0 })
        : group('preconditions', '且')) +
      '，'
    : needsCondition()
      ? '<em>请先添加前置条件，</em>'
      : '';
  const cost = draft.costs.length ? group('costs', '，') + '，' : '';
  const effect = group('effects', '；') || '<em>待添加效果</em>';
  const limit =
    l.type === 'unlimited' ? '' : `<small>（${label('limit', l.type)}限 ${esc(l.count)} 次）</small>`;
  $('#summary').innerHTML =
    `<strong>[${esc(draft.trigger || '待选时机')}]</strong> ${condition}${cost}${effect}${cap}${limit}。`;
  $('#status').innerHTML = dirty() ? '<i></i>尚未保存' : '';
  const current = $('.record[aria-pressed="true"] .entry b');
  if (current) current.textContent = draft.name || '新规则';
}
function render() {
  closeMenu();
  setLibrary();
  heading();
  steps();
  review();
}
function reveal(element) {
  if (!element) return;
  const box = $('#form'),
    rect = element.getBoundingClientRect(),
    view = box.getBoundingClientRect();
  if (rect.y < view.y || rect.height > view.height) box.scrollTop += rect.y - view.y - 6;
  else if (rect.bottom > view.bottom) box.scrollTop += rect.bottom - view.bottom + 8;
}
function check() {
  if (!draft.trigger) return ['trigger', '请选择触发时机'];
  if (needsCondition() && !draft.preconditions.length)
    return ['preconditions', '「反应」必须设置至少一条前置条件'];
  if (!draft.effects.length) return ['effects', '请至少添加一项效果'];
  for (const group of Object.keys(rowLabels)) {
    for (const [i, row] of draft[group].entries()) {
      const prefix = group + '.' + i + '.';
      for (const f of buildFields(group, row)) {
        const v = valueAt(row, f.name);
        if (f.required && (v == null || !String(v).trim() || (f.multi && !row.buffs?.length)))
          return [prefix + f.name, '请填写' + f.title];
        if (f.control === 'num' && (!Number.isInteger(v) || v < f.min || v > f.max))
          return [prefix + f.name, '请检查' + f.title];
      }
    }
  }
  if (draft.limit.type !== 'unlimited' && !(draft.limit.count >= 1)) return ['limit.count', '请设置次数限制'];
}
function valid() {
  const err = check();
  if (!err) return true;
  invalid = err[0];
  if (invalid.includes('.') && !invalid.startsWith('limit'))
    active = invalid.split('.').slice(0, 2).join('.');
  steps();
  const node = $('.invalid') || $('[data-path="limit.count"]');
  reveal(node);
  (node?.matches('input,button') ? node : node?.querySelector('input,button'))?.focus({
    preventScroll: true,
  });
  notify(err[1]);
  return false;
}
function save() {
  if (!valid()) return;
  draft.name = draft.name.trim() || '新规则';
  if (index < 0) index = library.length;
  library[index] = structuredClone(draft);
  const disk = persist();
  clean = JSON.stringify(draft);
  invalid = '';
  render();
  notify(disk ? '规则已保存到本地' : '已保存到本次预览');
}
function appendCopy(src) {
  const copy = structuredClone(src);
  copy.name = (copy.name.trim() || '新规则') + ' · 副本';
  library.push(copy);
  persist();
  load(library.length - 1);
  $('#library').scrollTop = $('#library').scrollHeight;
}
function selectValue(path, value) {
  const parts = path.split('.');
  if (parts.at(-1) === 'type' && rowLabels[parts[0]]) {
    if (valueAt(draft, path) !== value) draft[parts[0]][parts[1]] = newRow(parts[0], value);
  } else assign(draft, path, value);
  invalid = '';
  setLibrary();
  steps();
  review();
  const node = $('[data-path="' + path + '"]');
  reveal(node);
  node?.focus({ preventScroll: true });
}
