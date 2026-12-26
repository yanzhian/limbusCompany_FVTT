import { icon } from '../sheets/item-buttons.mjs';
import { createChoices } from './choices.mjs';
import {
  names,
  newRow,
  assign,
  valueAt,
  buildFields,
  includes,
  rowLabels,
  poolRow,
  scalesGap,
} from './fields.mjs';
import { toDraft } from './rules.mjs';

const fresh = (name = '', trigger = '') => ({
  name,
  trigger,
  preconditions: [],
  costs: [],
  effects: [],
  limit: { type: 'unlimited', count: 1 },
});

export function mountEditor(document, DATA, bridge) {
  const window = document.defaultView;
  const { opts, pick, label, esc, picture, normalize, editableTypes, describe } = createChoices(DATA);
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));
  let library = bridge.library,
    index = 0,
    draft,
    active,
    clean,
    busy = false,
    menu = null,
    toastTimer,
    invalid = '',
    confirmAction,
    backFocus;
  function notify(message) {
    window.clearTimeout(toastTimer);
    const el = $('#toast');
    el.textContent = message;
    el.hidden = false;
    toastTimer = window.setTimeout(() => (el.hidden = true), 2000);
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
    $('.record[aria-pressed=true]')?.scrollIntoView({ block: 'nearest' });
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
  // 标题常以 [攻击前] 开头。仅折叠与实际时机一致的前缀，保留原始名称和不同的前缀。
  function recordText(rule) {
    const timing = rule.trigger;
    const raw = rule.name.trim();
    const prefix = raw.match(/^(?:\[([^\]]+)\]|【([^】]+)】|［([^］]+)］)\s*/);
    const title = prefix && prefix.slice(1).includes(timing) ? raw.slice(prefix[0].length) : raw;
    return (
      '<span class="timing">[' +
      esc(timing || '待选时机') +
      ']</span>' +
      esc(title || (raw ? '' : '新规则')).replace(/【[^【】]{1,10}】/g, '<span class="keyword">$&</span>')
    );
  }
  function filterLibrary() {
    const query = $('#filter').value.trim();
    const terms = query.split(/\s+/).map(normalize);
    const rows = $$('.record');
    let visible = 0;
    for (const row of rows) {
      const text = normalize(row.textContent);
      row.hidden = !terms.every((word) => text.includes(word));
      if (!row.hidden) visible++;
    }
    $('#qty').textContent = query ? visible + ' / ' + rows.length : rows.length;
    $('.empty-filter').hidden = visible > 0;
  }
  $('#filter').addEventListener('input', filterLibrary);
  function setLibrary() {
    const entries = index === -1 ? [...library, draft] : library;
    $('#library').innerHTML =
      entries
        .map((item, i) => {
          const key = i === library.length ? -1 : i;
          const selected = key === index;
          return `<button class="record" data-act="load" data-index="${key}" aria-pressed="${selected}">${recordText(selected ? draft : item)}</button>`;
        })
        .join('') + '<div class="empty-filter" hidden>没有匹配的触发规则</div>';
    filterLibrary();
    $('#rail').classList.remove('show');
  }
  function heading() {
    $('#heading').innerHTML =
      `<button class="rail-open" data-act="rail" aria-label="触发规则">${icon('list')}</button>
  <div class="effect-name"><label for="name">规则名称</label>
   <div><textarea aria-label="规则名称" rows="1" id="name" data-path="name" autocomplete="off" spellcheck="false" placeholder="输入规则名称">${esc(draft.name)}</textarea>${button('rename', 'edit', '重命名')}</div>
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
      l.type === 'unlimited' ? '' : `<small>（${esc(label('limit', l.type))}限 ${esc(l.count)} 次）</small>`;
    $('#summary').innerHTML =
      `<strong>[${esc(draft.trigger || '待选时机')}]</strong> ${condition}${cost}${effect}${cap}${limit}。`;
    $('#status').innerHTML = dirty() ? '<i></i>尚未保存' : '';
    const current = $('.record[aria-pressed="true"]');
    if (current) {
      current.innerHTML = recordText(draft);
      if ($('#filter').value) filterLibrary();
    }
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
  function check(draft) {
    if (!draft.trigger) return ['trigger', '请选择触发时机'];
    if (draft.trigger === '反应' && !draft.preconditions.length)
      return ['preconditions', '「反应」必须设置至少一条前置条件'];
    if (!draft.effects.length) return ['effects', '请至少添加一项效果'];
    for (const group of Object.keys(rowLabels)) {
      for (const [i, row] of draft[group].entries()) {
        const prefix = group + '.' + i + '.';
        if (
          row.type === 'discard' &&
          row.discardMode === 'level' &&
          !/^[1-9]\d*(?:[、，,\s/]+[1-9]\d*)*$/.test(String(row.discardLevel ?? '').trim())
        )
          return [prefix + 'discardLevel', '请填写要丢弃的技能等级，如 2 或 2/3'];
        for (const f of buildFields(group, row)) {
          const v = valueAt(row, f.name);
          if (f.required && (v == null || !String(v).trim() || (f.multi && !row.buffs?.length)))
            return [prefix + f.name, '请填写' + f.title];
          if (f.control === 'num' && (!Number.isInteger(v) || v < f.min || v > f.max))
            return [prefix + f.name, '请检查' + f.title];
        }
      }
    }
    if (draft.limit.type !== 'unlimited' && (!Number.isInteger(draft.limit.count) || draft.limit.count < 1))
      return ['limit.count', '请设置次数限制'];
  }
  function valid() {
    const err = check(draft);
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
  async function commit(next, pos) {
    if (busy) return;
    busy = true;
    $('#window').inert = true;
    $('#status').textContent = '正在保存…';
    try {
      const saved = await bridge.save(next);
      if (next.length > library.length) $('#filter').value = '';
      library = saved.library;
      load(pos);
      notify(saved.message);
    } catch (error) {
      review();
      notify(error.message || '保存失败，请重试');
      console.error(error);
    } finally {
      busy = false;
      $('#window').inert = false;
    }
  }
  function save() {
    if (busy || !valid()) return;
    const pos = index < 0 ? library.length : index;
    draft.name = draft.name.trim() || '新规则';
    const next = library.slice();
    next[pos] = structuredClone(draft);
    return commit(next, pos);
  }
  function appendCopy(src, duplicate = false) {
    const copy = structuredClone(src);
    delete copy.id;
    if (duplicate) copy.name = (copy.name.trim() || '新规则') + ' · 副本';
    const pos = duplicate && index >= 0 ? index + 1 : library.length;
    const next = library.slice();
    next.splice(pos, 0, copy);
    return commit(next, pos);
  }
  function importRules() {
    ask(
      '粘贴效果 JSON',
      '粘贴单条规则、数组或包含 activities 的对象。导入的规则会追加到列表。<textarea aria-label="效果 JSON" spellcheck="false"></textarea>',
      '导入',
      () => {
        try {
          const parsed = JSON.parse($('#modal textarea').value);
          const rows = Array.isArray(parsed) ? parsed : (parsed?.activities ?? [parsed]);
          if (!Array.isArray(rows) || !rows.length) throw new Error('没有找到效果条目');
          const drafts = rows.map((row, i) => {
            const d = toDraft(row);
            delete d.id;
            const err = check(d);
            if (err) throw new Error('第 ' + (i + 1) + ' 条规则：' + err[1]);
            if (
              !pick('trigger', d.trigger) ||
              !pick('limit', d.limit.type) ||
              Object.keys(rowLabels).some((group) => d[group].some((r) => !pick(group, r.type)))
            )
              throw new Error('第 ' + (i + 1) + ' 条规则包含未知的时机或类型');
            return d;
          });
          commit([...library, ...drafts], library.length);
        } catch (error) {
          notify(error instanceof SyntaxError ? 'JSON 格式错误' : error.message);
        }
      },
    );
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

  const popup = $('#popup');
  function closeMenu(refocus = false) {
    if (!menu) return;
    const original = menu.el;
    original.setAttribute('aria-expanded', 'false');
    popup.hidden = true;
    popup.replaceChildren();
    menu = null;
    if (refocus) original.focus({ preventScroll: true });
  }
  function positionMenu() {
    if (!menu) return;
    const r = menu.el.getBoundingClientRect(),
      w = Math.min(window.innerWidth - 20, Math.max(menu.large ? 370 : 205, r.width));
    const below = window.innerHeight - r.bottom - 14,
      above = r.top - 14;
    popup.style.width = w + 'px';
    popup.style.left = Math.max(10, Math.min(window.innerWidth - w - 10, r.left)) + 'px';
    const down = below >= Math.min(362, menu.items.length * 40 + 20) || below >= above;
    popup.style.maxHeight = Math.max(140, Math.min(370, down ? below : above)) + 'px';
    popup.style.top = down ? r.bottom + 5 + 'px' : 'auto';
    popup.style.bottom = down ? 'auto' : window.innerHeight - r.top + 5 + 'px';
  }
  function openMenu(el) {
    if (menu?.el === el) {
      closeMenu(true);
      return;
    }
    closeMenu();
    const { group: addGroup, path, multi } = el.dataset;
    const kind = addGroup || el.dataset.kind,
      items = opts[kind].slice();
    if (kind === 'tremor') items.unshift({ key: '', label: '不附带' });
    const many = multi === 'true',
      free = editableTypes.includes(kind);
    const selected = addGroup
      ? []
      : many
        ? valueAt(draft, path.replace(/buff$/, 'buffs')) || []
        : [valueAt(draft, path)];
    const groups = [...new Set(items.map((o) => o.group).filter(Boolean))];
    const large = items.length >= 6 || free || kind === 'costs';
    menu = {
      el,
      addGroup,
      kind,
      path,
      many,
      free,
      items,
      large,
      selected: [...selected],
      group: '',
      cursor: 0,
    };
    el.setAttribute('aria-expanded', 'true');
    const showGroups = groups.length > 1 && kind !== 'trigger' && groups.length <= 5;
    const flags = showGroups
      ? ['', ...groups]
          .map((g) => `<button type="button" data-tab="${g}" aria-pressed="${!g}">${g || '全部'}</button>`)
          .join('')
      : '';
    const title = names[kind] || el.getAttribute('aria-label');
    popup.className = large ? 'large' : 'small';
    popup.innerHTML = `${large ? `<div class="search">${icon('search')}<input type="search" aria-label="搜索${title}" autocomplete="off" placeholder="${free ? '搜索或输入' + title + '名称' : '搜索' + title}"></div>` : ''}
  ${flags ? '<div class="groups">' + flags + '</div>' : ''}
  <div role="listbox" id="options" tabindex="-1" aria-label="${title}" aria-multiselectable="${many}"></div>
  ${many ? '<div class="menu-action"><span></span><button data-act="finish">完成</button></div>' : ''}`;
    popup.hidden = false;
    const input = popup.querySelector('input');
    if (input)
      input.addEventListener('input', () => {
        menu.group = '';
        filterMenu();
      });
    filterMenu(true);
    (input || $('#options')).focus({ preventScroll: true });
  }
  function filterMenu(onOpen = false) {
    const q = popup.querySelector('input')?.value.trim() || '';
    const { group, items, free, selected, many } = menu;
    const query = normalize(q);
    const choices = items.filter(
      (o) =>
        (!group || o.group === group) &&
        (!q || [o.label, o.group, o.key, o.hint].some((s) => s && normalize(s).includes(query))),
    );
    if (query)
      choices.sort(
        (a, b) => Number(normalize(b.label).startsWith(query)) - Number(normalize(a.label).startsWith(query)),
      );
    const exact = items.find((o) => normalize(o.label) === query || normalize(o.key) === query);
    if (free && q && !exact)
      choices.push({ label: q, key: q, hint: '使用输入的名称', glyph: 'plus', group: '新名称' });
    for (const el of $$('[data-tab]')) el.setAttribute('aria-pressed', String(el.dataset.tab === group));
    menu.shown = choices;
    menu.cursor = Math.max(
      0,
      choices.findIndex((o) => (onOpen ? selected.includes(o.key) : o === exact)),
    );
    let last = '';
    $('#options').innerHTML =
      choices
        .map((o, i) => {
          const active = selected.includes(o.key);
          const header = !q && !group && o.group && last !== o.group;
          last = o.group;
          const hint = (o.hint || '').slice(0, 150);
          return `${header ? '<div class="category">' + esc(o.group) + '</div>' : ''}<button type="button" tabindex="-1" role="option" data-idx="${i}" aria-selected="${active}" title="${esc(o.label + ' ' + hint)}">${picture(o, menu.kind.includes('uff') ? 'star' : '')}
    <span class="option-body"><b>${esc(o.label)}</b>${hint ? '<small>' + esc(hint) + '</small>' : ''}</span>${active ? icon('check') : ''}</button>`;
        })
        .join('') || '<div class="none">没有匹配项，请换个关键词</div>';
    if (many) $('#popup .menu-action span').textContent = '已选 ' + selected.length + ' 项 · 合计数值';
    positionMenu();
    highlight(true);
  }
  function highlight(scroll) {
    const node = $('#options'),
      buttons = node.querySelectorAll('button');
    buttons.forEach((el, i) => el.classList.toggle('highlight', menu.cursor === i));
    const cur = buttons[menu.cursor];
    if (scroll && cur) {
      const top = cur.getBoundingClientRect().top - node.getBoundingClientRect().top;
      if (top < 0) node.scrollTop += top - 24;
      else if (top + cur.offsetHeight > node.clientHeight)
        node.scrollTop += top + cur.offsetHeight - node.clientHeight;
    }
  }
  function choose(i) {
    const o = menu.shown[i];
    if (!o) return;
    const { path, many, selected, addGroup } = menu;
    if (addGroup) {
      closeMenu();
      active = addGroup + '.' + draft[addGroup].length;
      draft[addGroup].push(newRow(addGroup, o.key));
      invalid = '';
      render();
      focusRow();
      return;
    }
    if (many) {
      const idx = selected.indexOf(o.key);
      if (idx === -1) selected.push(o.key);
      else selected.splice(idx, 1);
      const y = $('#options').scrollTop;
      filterMenu();
      $('#options').scrollTop = y;
      menu.cursor = i;
      highlight(false);
      popup.querySelector('input')?.focus({ preventScroll: true });
    } else {
      closeMenu();
      selectValue(path, o.key);
    }
  }
  popup.addEventListener('pointermove', (event) => {
    const btn = event.target.closest('[data-idx]');
    if (btn && menu.cursor !== +btn.dataset.idx) {
      menu.cursor = +btn.dataset.idx;
      highlight(false);
    }
  });
  popup.addEventListener('click', (event) => {
    const btn = event.target.closest('button');
    if (!btn) return;
    if (btn.hasAttribute('data-tab')) {
      menu.group = btn.dataset.tab;
      popup.querySelector('input').value = '';
      filterMenu();
      popup.querySelector('input').focus({ preventScroll: true });
    } else if (btn.dataset.act === 'finish') {
      const { selected, path } = menu;
      assign(draft, path.replace(/buff$/, 'buffs'), selected);
      closeMenu();
      selectValue(path, selected[0] || '');
    } else if (btn.dataset.idx != null) choose(+btn.dataset.idx);
  });
  document.addEventListener('pointerdown', (e) => {
    if (menu && !popup.contains(e.target) && !menu.el.contains(e.target)) closeMenu();
  });
  window.addEventListener('resize', positionMenu);
  $('#form').addEventListener('scroll', () => {
    if (menu) positionMenu();
  });
  document.addEventListener('keydown', (event) => {
    if (event.isComposing) return;
    const key = event.key;
    if (event.target.id === 'filter' && key === 'Escape' && event.target.value) {
      event.preventDefault();
      event.target.value = '';
      filterLibrary();
      return;
    }
    if (event.target.id === 'name' && key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      event.target.blur();
      return;
    }
    if (key === 'Escape') event.preventDefault();
    if (busy) return;
    if (menu) {
      if (key === 'Escape') {
        event.preventDefault();
        closeMenu(true);
      }
      if (key === 'Tab') closeMenu(true);
      if (key === 'ArrowUp' || key === 'ArrowDown') {
        event.preventDefault();
        const n = menu.shown.length;
        menu.cursor = n ? (menu.cursor + (key === 'ArrowDown' ? 1 : -1) + n) % n : 0;
        highlight(true);
      }
      if (key === 'Enter') {
        event.preventDefault();
        choose(menu.cursor);
      }
      if ((event.metaKey || event.ctrlKey) && key === 's') event.preventDefault();
      return;
    }
    if (!$('#overlay').hidden) {
      if (key === 'Escape') dismiss();
      if (key === 'Tab') {
        const buttons = $$('#modal textarea, #modal button');
        const i = buttons.indexOf(document.activeElement);
        event.preventDefault();
        buttons[(i + 1) % buttons.length].focus();
      }
      return;
    }
    if ($('#window').hidden) return;
    if ((event.metaKey || event.ctrlKey) && key === 's') {
      event.preventDefault();
      save();
    }
    if (key === 'Escape') {
      if ($('#rail').classList.contains('show')) $('#rail').classList.remove('show');
      else if (document.activeElement.matches('input,textarea')) document.activeElement.blur();
      else $('[data-act="close"]').click();
    }
    if (key === 'ArrowDown' && document.activeElement.matches('[data-act=select]')) {
      event.preventDefault();
      openMenu(document.activeElement);
    }
  });

  function changeCount(el) {
    const input = el.parentElement.querySelector('input');
    const v = Number(input.value) + (el.dataset.act === 'inc' ? 1 : -1);
    input.value = Math.max(+input.min, Math.min(+input.max, v));
    input.dispatchEvent(new window.Event('input', { bubbles: true }));
  }
  function focusRow() {
    const el = $('[data-row="' + active + '"]');
    reveal(el);
    el?.querySelector('button')?.focus({ preventScroll: true });
  }
  document.addEventListener('click', (e) => {
    if (busy) return;
    if ($('#rail').classList.contains('show') && !e.target.closest('#rail,.rail-open')) {
      $('#rail').classList.remove('show');
      return;
    }
    const el = e.target.closest('[data-act]');
    if (!el || popup.contains(el)) return;
    const { act, index: ix, path, value } = el.dataset;
    if (act !== 'select') closeMenu();
    switch (act) {
      case 'open':
        $('#window').hidden = false;
        $('#launcher').hidden = true;
        break;
      case 'close':
        switchTo(() => {
          if (bridge.close) return bridge.close();
          load(library[index] ? index : library.length ? 0 : -1);
          $('#window').hidden = true;
          $('#launcher').hidden = false;
        });
        break;
      case 'rename':
        $('#name').select();
        break;
      case 'rail':
        $('#rail').classList.toggle('show');
        $('.record[aria-pressed=true]')?.scrollIntoView({ block: 'nearest' });
        break;
      case 'load':
        if (index !== +ix) switchTo(() => load(+ix));
        else $('#rail').classList.remove('show');
        break;
      case 'create':
        switchTo(() => {
          $('#filter').value = '';
          load(-1);
          $('#name').focus();
          $('#library').scrollTop = $('#library').scrollHeight;
        });
        break;
      case 'select':
        openMenu(el);
        break;
      case 'add': {
        openMenu(el);
        break;
      }
      case 'expand':
        active = active === path ? '' : path;
        steps();
        focusRow();
        break;
      case 'remove': {
        const [key, i] = path.split('.');
        draft[key].splice(+i, 1);
        active = draft[key].length ? key + '.' + Math.min(+i, draft[key].length - 1) : '';
        render();
        break;
      }
      case 'many': {
        const arr = valueAt(draft, path);
        const pos = arr.indexOf(value);
        if (pos === -1) arr.push(value);
        else arr.splice(pos, 1);
        el.closest('.invalid')?.classList.remove('invalid');
        el.setAttribute('aria-pressed', pos === -1);
        review();
        break;
      }
      case 'poolAdd':
        valueAt(draft, active).pool.push(poolRow());
        steps();
        review();
        reveal($('[data-act=poolAdd]'));
        break;
      case 'poolDel': {
        const pool = valueAt(draft, active).pool;
        if (pool.length === 1) return notify('请至少保留一个候选');
        pool.splice(+ix, 1);
        steps();
        review();
        break;
      }
      case 'inc':
      case 'dec':
        changeCount(el);
        break;
      case 'limit':
        draft.limit.type = value;
        steps();
        review();
        reveal($('.limit'));
        break;
      case 'cancel': {
        const reset = () => load(index < 0 && library.length ? 0 : index);
        if (dirty()) switchTo(reset);
        else if (index < 0 && library.length) reset();
        else $('[data-act=close]').click();
        break;
      }
      case 'save':
        save();
        break;
      case 'copy':
        if (valid()) {
          bridge.copy(draft);
          notify('已复制规则');
        }
        break;
      case 'paste':
        if (bridge.paste()) switchTo(() => appendCopy(bridge.paste()));
        else notify('先用名称旁的复制按钮复制规则');
        break;
      case 'dupe':
        if (valid()) {
          const src = structuredClone(draft);
          switchTo(() => appendCopy(src, true));
        }
        break;
      case 'delete':
        ask('删除规则？', '将删除「' + esc(draft.name || '新规则') + '」。', '删除', () => {
          if (index < 0) return load(library.length ? 0 : -1);
          const next = library.filter((_, i) => i !== index);
          commit(next, Math.min(index, next.length - 1));
        });
        break;
      case 'import':
        switchTo(importRules);
        break;
      case 'restore':
        ask('恢复示例？', '这会替换本地预览中的效果列表。', '恢复', () => {
          commit(bridge.samples(), 0);
        });
        break;
      case 'accept': {
        const action = confirmAction;
        dismiss();
        action();
        break;
      }
      case 'dismiss':
        dismiss();
        break;
    }
  });
  $('#window').addEventListener('input', (event) => {
    const el = event.target,
      path = el.dataset.path;
    if (!path) return;
    if (el.type === 'checkbox') {
      assign(draft, path, el.checked);
      steps();
      reveal($('[data-path="' + path + '"]'));
    } else if (el.type === 'number') assign(draft, path, el.value === '' ? '' : Number(el.value));
    else assign(draft, path, el.value);
    if (invalid === path) {
      invalid = '';
      el.closest('.invalid')?.classList.remove('invalid');
    }
    review();
  });
  $('#window').addEventListener('change', (event) => {
    const el = event.target;
    if (el.type === 'number') {
      el.value = Math.max(+el.min, Math.min(+el.max, Math.round(+el.value)));
      assign(draft, el.dataset.path, Number(el.value));
      review();
    }
  });
  if (bridge.samples) {
    document.documentElement.style.setProperty('--scene', 'url("' + DATA.scene + '")');
    document.documentElement.style.setProperty('--desk', 'url("' + DATA.desk + '")');
  } else {
    const btn = $('[data-act=restore]');
    btn.dataset.act = 'import';
    btn.dataset.icon = 'document';
    btn.title = '粘贴效果 JSON';
    btn.setAttribute('aria-label', btn.title);
  }
  for (const el of $$('[data-icon]')) el.innerHTML = icon(el.dataset.icon);
  const { img, name, label: type, level, frame } = bridge.identity;
  document.title = name + ' · 效果触发编辑器';
  document.addEventListener(
    'error',
    (e) => {
      if (e.target.tagName === 'IMG') e.target.hidden = true;
    },
    true,
  );
  $('#identity').innerHTML =
    `<div class="medallion"><img alt="" src="${esc(img)}">${frame ? '<img alt="" src="' + esc(frame) + '">' : ''}</div>
  <div><h2 title="${esc(name)}">${esc(name)}</h2><div class="sub">${esc(type)} ${level ? '<span>' + esc(level) + '</span>' : ''}</div></div>`;
  load(library.length ? 0 : -1);
}
