// 窗口工具在真实 FVTT 中由 window-header.mjs 收纳。这里只挂载可交互的离线替身。
function setupItemHeader(root) {
  const bar = root.querySelector('.item-sheet-titlebar');
  bar.prepend(bar.querySelector('.sheet-lock-icon'));
  const tools = document.querySelector('#window-tools').content.cloneNode(true);
  for (const el of tools.querySelectorAll('[data-ico]')) el.innerHTML = icon(el.dataset.ico);
  bar.append(tools);
}

// 仅在对照栏还原旧版的布局和测试按钮。
function setupOriginal(root, type, data) {
  for (const el of root.querySelectorAll(
    '.sheet-lock-icon,.ego-form-toggle,.skill-train-badge:not(.locked),.stellar-cost-edit',
  )) {
    el.setAttribute('role', 'button');
    el.tabIndex = 0;
  }
  const lock = root.querySelector('.sheet-lock-icon');
  lock.innerHTML = icon(data.isLocked ? 'lock' : 'unlock');
  const footer = root.querySelector('.item-sheet-footer');
  if (type === 'equipment') footer.append(root.querySelector('.footer-stellar'));
  if (type === 'consumable') {
    root.querySelector('.stack-max')?.remove();
    const stack = root.querySelector('.stack-options');
    if (stack) stack.replaceWith(stack.firstElementChild);
  }
  if (type === 'background') {
    const list = root.querySelector('.rewards-scroll');
    list.replaceWith(...list.children);
    lock.parentElement.append(lock);
  }
  if (type === 'skill') {
    const dice = root.querySelector('.skill-cat-dice-row');
    const flags = root.querySelector('.skill-specials');
    if (flags?.classList.contains('skill-flag-row')) dice.after(flags);
    else if (flags) {
      dice.append(...flags.children);
      flags.remove();
    }
  }
  if (!['skill', 'equipment', 'consumable'].includes(type)) return;
  const clash = type === 'skill' && !data.isDefense;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'sheet-btn ' + (clash ? 'item-start-clash' : 'item-activate');
  btn.textContent = clash ? '发起对抗' : '激活';
  btn.disabled = type === 'consumable' && data.system.quantity <= 0;
  footer.querySelector('.item-send-chat').after(btn);
}
