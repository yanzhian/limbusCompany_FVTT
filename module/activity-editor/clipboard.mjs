import { icon } from '../sheets/item-buttons.mjs';

// 只在用户点击导入或右击编辑按钮时读取系统剪贴板。原生粘贴只绑定在此按钮组，
// 不拦截简介、聊天框、其他物品窗口的粘贴，也不使用编辑器内部的规则剪贴板。
export function bindClipboardImport(edit, append, warn) {
  if (!edit || edit.closest('.activity-entry')) return;
  const doc = edit.ownerDocument;
  const entry = doc.createElement('div');
  entry.className = 'activity-entry';
  const paste = doc.createElement('button');
  paste.type = 'button';
  paste.className = 'ib-action activity-import';
  paste.title = '从剪贴板追加效果 JSON';
  paste.setAttribute('aria-label', paste.title);
  paste.innerHTML = icon('paste');
  edit.title = '左键编辑激活效果，右键从剪贴板追加 JSON';
  edit.before(entry);
  entry.append(edit, paste);

  // HTTP、剪贴板权限被拒等情况，留在当前卡片上接收一次用户主动粘贴。
  function manualPaste() {
    const input = doc.createElement('input');
    input.type = 'text';
    input.className = 'activity-paste-input';
    input.autocomplete = 'off';
    input.placeholder = /Mac|iPhone|iPad/.test(doc.defaultView.navigator.platform)
      ? '按 ⌘V 粘贴'
      : '按 Ctrl+V 粘贴';
    input.setAttribute('aria-label', '粘贴效果 JSON，Esc 取消');
    input.addEventListener('blur', () => input.remove(), { once: true });
    input.addEventListener('keydown', (event) => {
      event.stopPropagation();
      if (event.key === 'Escape') {
        event.preventDefault();
        paste.focus();
      } else if (event.key === 'Enter') event.preventDefault();
    });
    entry.append(input);
    input.focus({ preventScroll: true });
  }

  let busy = false;
  async function run(text) {
    if (busy) return;
    busy = true;
    entry.setAttribute('aria-busy', 'true');
    try {
      if (text === undefined) {
        try {
          text = await doc.defaultView.navigator.clipboard.readText();
        } catch {
          if (entry.isConnected) manualPaste();
          return;
        }
      }
      if (entry.isConnected) await append(text);
    } catch (error) {
      warn(error.message || '效果导入失败');
    } finally {
      busy = false;
      entry.removeAttribute('aria-busy');
    }
  }
  paste.addEventListener('click', (event) => {
    if (event.detail < 2) run();
  });
  edit.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    event.stopPropagation();
    run();
  });
  entry.addEventListener('paste', (event) => {
    event.preventDefault();
    event.stopPropagation();
    const text = event.clipboardData?.getData('text/plain') ?? '';
    if (event.target.matches('.activity-paste-input')) paste.focus({ preventScroll: true });
    run(text);
  });
}
