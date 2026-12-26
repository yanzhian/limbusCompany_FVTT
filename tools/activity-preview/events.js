function changeCount(el) {
  const input = el.parentElement.querySelector('input');
  const v = Number(input.value) + (el.dataset.act === 'inc' ? 1 : -1);
  input.value = Math.max(+input.min, Math.min(+input.max, v));
  input.dispatchEvent(new Event('input', { bubbles: true }));
}
function focusRow() {
  const el = $('[data-row="' + active + '"]');
  reveal(el);
  el?.querySelector('button')?.focus({ preventScroll: true });
}
document.addEventListener('click', (e) => {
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
      break;
    case 'load':
      if (index !== +ix) switchTo(() => load(+ix));
      else $('#rail').classList.remove('show');
      break;
    case 'create':
      switchTo(() => {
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
        clip = structuredClone(draft);
        notify('已复制到预览剪贴板');
      }
      break;
    case 'paste':
      if (clip) switchTo(() => appendCopy(clip));
      else notify('先用名称旁的复制按钮复制规则');
      break;
    case 'dupe':
      if (valid()) {
        const src = structuredClone(draft);
        switchTo(() => appendCopy(src));
      }
      break;
    case 'delete':
      ask('删除规则？', '将删除「' + esc(draft.name || '新规则') + '」。', '删除', () => {
        if (index >= 0) library.splice(index, 1);
        persist();
        load(library.length ? Math.max(0, Math.min(index, library.length - 1)) : -1);
      });
      break;
    case 'restore':
      ask('恢复示例？', '这会替换本地预览中的效果列表。', '恢复', () => {
        library = samples();
        persist();
        load(0);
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
document.documentElement.style.setProperty('--scene', 'url("' + DATA.scene + '")');
document.documentElement.style.setProperty('--desk', 'url("' + DATA.desk + '")');
for (const el of $$('[data-icon]')) el.innerHTML = icon(el.dataset.icon);
$('#identity').innerHTML =
  `<div class="medallion"><img alt="" src="${DATA.skills[0].icon}"><img alt="" src="${DATA.frame}"></div>
  <div><h2>次元斩</h2><div class="sub">基础技能 <span>Lv.2</span></div></div>`;
load(library.length ? 0 : -1);
