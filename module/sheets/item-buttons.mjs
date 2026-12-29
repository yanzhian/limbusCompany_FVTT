// 离线预览与 FVTT 共用按钮图标。保留原按钮、表单字段与点击目标。
const paths = {
  lock: 'M6 10V7a6 6 0 0 1 12 0v3M4 10h16v12H4zM12 15v2',
  unlock: 'M10 10V7a6 6 0 0 1 12 0M2 10h15v12H2zM9.5 15v2',
  send: 'M3 3h18v13h-8l-6 5v-5H3zM7 8h10M7 12h6',
  document: 'M5 3h14v18H5zM9 7h6v5H9zM9 16h6',
  more: 'M12 5h.01M12 12h.01M12 19h.01',
  book: 'M12 6Q8 2 2 4v15q5-2 10 2 5-4 10-2V4q-6-2-10 2v15M6 9l3 1m6 0 3-1',
  edit: 'M12 4H4v16h16v-8M10 15l1-5 8-8 3 3-8 9zM17 4l3 3',
  vfx: 'M10 4q1.2 7.4 8 9-6.8 1.3-8 9-1-7.7-8-9 7-1.6 8-9Zm9-3v6m-3-3h6m-3 13v5m-2.5-2.5h5',
  up: 'm6 15 6-6 6 6',
  down: 'm6 9 6 6 6-6',
  plus: 'M12 4v16M4 12h16',
  cross: 'M5 5l14 14M19 5 5 19',
  check: 'M3 12l6 6L21 5',
  play: 'M6 3v18l15-9z',
  split: 'M2 4h20v16H2zM12 4v16M5 8h4m6 0h4',
  reset: 'M3 10a9 9 0 1 1 1.4 7M3 4v6h6',
  switch: 'M3 8h18l-5-5m5 13H3l5 5',
};
function icon(key) {
  return (
    '<svg class="ib-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"><path d="' +
    paths[key] +
    '"/></svg>'
  );
}
export function decorateItemButtons(root, canPaste) {
  const lock = root.querySelector('.sheet-lock-icon');
  if (!lock) return;
  const editing = lock.classList.contains('unlocked');
  lock.innerHTML = icon(editing ? 'unlock' : 'lock');
  lock.setAttribute('aria-label', lock.title);
  for (const el of root.querySelectorAll(
    '.sheet-lock-icon,.ego-form-toggle,.skill-train-badge:not(.locked),.stellar-cost-edit',
  )) {
    el.setAttribute('role', 'button');
    el.tabIndex = 0;
  }
  const actions = {
    'item-send-chat': 'send',
    'activity-edit-toggle': 'edit',
    'vfx-edit-toggle': 'vfx',
    'skillbook-learn-btn': 'book',
    'bg-edit-rewards-btn': editing ? 'check' : 'edit',
    'rb-toggle-edit': editing ? 'check' : 'edit',
    'bg-add-level': 'plus',
    'rb-add': 'plus',
    'vfx-preview': 'play',
    'vfx-import': 'plus',
    'vfx-webm': 'plus',
    'activity-add-btn': 'plus',
    'rb-edit': 'edit',
    'ego-form-toggle': 'switch',
    'activity-delete-btn': 'cross',
    'rb-delete': 'cross',
    'bg-item-remove': 'cross',
    'bg-level-remove': 'cross',
    'sin-cost-remove-btn': 'cross',
    'res-change-remove-btn': 'cross',
    'sin-cost-add-btn': 'plus',
    'res-change-add-btn': 'plus',
  };
  for (const btn of root.querySelectorAll('button,.ego-form-toggle')) {
    // 富文本与 ProseMirror 工具栏保持原样。
    if (btn.closest('.item-desc-block, .editor') || btn.classList.contains('ib-action')) continue;
    btn.classList.add('ib-action');
    const action = Array.from(btn.classList).find((k) => actions[k]);
    const glyph = actions[action];
    const label = btn.textContent.trim();
    if (btn.matches('.activity-paste-btn')) {
      btn.textContent = '粘贴';
      if (canPaste !== undefined) btn.disabled = !canPaste;
      continue;
    }
    const arrow = label.match(/[▼▲]$/);
    const compact = btn.matches(
      '.rb-edit,.rb-delete,.activity-delete-btn,.bg-item-remove,.bg-level-remove,[class^=sin-cost-],[class^=res-change-]',
    );
    if (compact) {
      btn.classList.add('ib-compact');
      if (!btn.title) {
        const verb = glyph === 'cross' ? '移除' : '添加';
        btn.title = verb + (action.startsWith('sin-cost') ? '罪孽消耗' : '罪孽抗性调整');
      }
      btn.setAttribute('aria-label', btn.title);
    }
    const textLabel = document.createElement('span');
    textLabel.textContent = label.replace(/^[＋+]\s*/, '').replace(/\s*[▼▲]$/, '');
    btn.replaceChildren();
    if (glyph) btn.insertAdjacentHTML('afterbegin', icon(glyph));
    if (!compact) btn.append(textLabel);
    if (arrow) {
      const open = arrow[0] === '▼';
      btn.setAttribute('aria-expanded', String(open));
      btn.insertAdjacentHTML('beforeend', icon(open ? 'down' : 'up'));
    }
  }
}

export { paths, icon };
