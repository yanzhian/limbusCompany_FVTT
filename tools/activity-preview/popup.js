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
    w = Math.min(innerWidth - 20, Math.max(menu.large ? 370 : 205, r.width));
  const below = innerHeight - r.bottom - 14,
    above = r.top - 14;
  popup.style.width = w + 'px';
  popup.style.left = Math.max(10, Math.min(innerWidth - w - 10, r.left)) + 'px';
  const down = below >= Math.min(362, menu.items.length * 40 + 20) || below >= above;
  popup.style.maxHeight = Math.max(140, Math.min(370, down ? below : above)) + 'px';
  popup.style.top = down ? r.bottom + 5 + 'px' : 'auto';
  popup.style.bottom = down ? 'auto' : innerHeight - r.top + 5 + 'px';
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
      const buttons = $$('#modal button');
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
    else if (document.activeElement.tagName === 'INPUT') document.activeElement.blur();
    else $('[data-act="close"]').click();
  }
  if (key === 'ArrowDown' && document.activeElement.matches('[data-act=select]')) {
    event.preventDefault();
    openMenu(document.activeElement);
  }
});
