import { activityCatalog } from './catalog.mjs';
import { mountEditor } from './editor.mjs';
import { parseActivityJSON, toActivity, toDraft } from './rules.mjs';
import { createChoices } from './choices.mjs';
import { bindClipboardImport } from './clipboard.mjs';

let clipboard;
let active = false;

export function activityStore(sheet) {
  const path = sheet._actPath;
  let saved = sheet._actList;
  const store = {
    library: saved.map(toDraft),
    copy(draft) {
      clipboard = structuredClone(draft);
    },
    paste() {
      return clipboard;
    },
    async save(next) {
      if (!sheet.isEditable || sheet.item.isOwner === false) throw new Error('此物品只可查看，无法保存');
      if (path !== sheet._actPath || JSON.stringify(sheet._actList) !== JSON.stringify(saved)) {
        throw new Error('物品形态或规则已变更，请复制本次修改后重新打开编辑器');
      }
      // 列表中未修改的规则沿用原始对象，复制、粘贴和导入一律分配新 ID。
      const existing = new Map(store.library.map((entry, i) => [entry, saved[i]]));
      const activities = next.map(
        (entry) => existing.get(entry) ?? toActivity(entry, entry.id || foundry.utils.randomID()),
      );
      const updated = await sheet.item.update({ [path]: activities });
      if (updated === false || updated === null) throw new Error('物品拒绝了这次更新');
      saved = sheet._actList;
      store.library = saved.map(toDraft);
      return { library: store.library, message: '已保存到「' + sheet.item.name + '」' };
    },
  };
  return store;
}

export async function appendActivityJSON(sheet, text) {
  const store = activityStore(sheet);
  const { pick } = createChoices({ ...activityCatalog(), skills: [] });
  const drafts = parseActivityJSON(text, pick);
  await store.save([...store.library, ...drafts]);
  return drafts.length;
}

export function bindActivityImport(sheet, button) {
  if (!button || !sheet.isEditable || sheet.item.isOwner === false) return;
  const path = sheet._actPath;
  bindClipboardImport(
    button,
    async (text) => {
      if (path !== sheet._actPath) throw new Error('物品形态已变更，请重新导入');
      const count = await appendActivityJSON(sheet, text);
      ui.notifications.info(`已追加 ${count} 条激活效果`);
    },
    (message) => ui.notifications.warn(message),
  );
}

function identity(sheet, frame) {
  const { name, img, type, system } = sheet.item;
  const skill = system.type;
  const label =
    type === 'skill'
      ? ({ basic: '基础技能', defense: '守备技能', ego: 'E.G.O' }[skill] ?? '技能')
      : ({ equipment: '装备', consumable: '消耗品', panic: '恐慌卡' }[type] ?? '物品');
  let level = '';
  if (type === 'skill') {
    if (skill === 'ego') level = sheet._editCorrode ? '侵蚀' : '觉醒';
    else if (sheet._variantPrefix) level = '训练 ' + (system.trainLevel ?? 2);
    else if (system.level) level = 'Lv.' + system.level;
  }
  return { name, img, label, level, frame };
}

// 在同源空文档内挂载表单，避免 Foundry 主题的全局 button/input 样式和游戏热键干扰。
// 物品数据仅交给视图函数，绝不拼进 srcdoc 或脚本。关闭时整个子文档一并销毁。
export async function openActivityEditor(sheet, frame) {
  if (active) return;
  active = true;
  const dialog = document.createElement('dialog');
  dialog.setAttribute('aria-label', '效果触发编辑器');
  dialog.style.cssText =
    'position:fixed;inset:0;margin:0;border:0;padding:0;max-width:none;max-height:none;width:100vw;height:100dvh;overflow:hidden;box-shadow:none;background:transparent';
  const close = () => {
    dialog.close();
    dialog.remove();
    active = false;
  };
  try {
    const url = (path) => new URL(path, import.meta.url).href;
    const response = await fetch(url('./index.html'));
    if (!response.ok) throw new Error('无法加载效果触发编辑器模板');
    const template = await response.text();
    const view = document.createElement('iframe');
    view.title = '效果触发编辑器';
    view.style.cssText = 'width:100%;height:100%;display:block;border:none';
    const ready = new Promise((resolve) => view.addEventListener('load', resolve, { once: true }));
    const styles = ['../../styles/item-sheet.css', './editor.css']
      .map((path) => '<link rel="stylesheet" href="' + url(path) + '">')
      .join('');
    view.srcdoc = template.replace('<!-- CSS -->', styles);
    dialog.append(view);
    dialog.addEventListener('cancel', (e) => e.preventDefault());
    document.body.append(dialog);
    await ready;
    const doc = view.contentDocument;
    doc.documentElement.classList.add('in-game');
    const skills = Array.from(sheet.item.parent?.items ?? [])
      .filter((it) => it.type === 'skill')
      .map((it) => ({
        key: it.name,
        label: it.name,
        icon: it.img,
        hint: it.system.level ? 'Lv.' + it.system.level : '',
      }));
    mountEditor(
      doc,
      { ...activityCatalog(), skills },
      { ...activityStore(sheet), identity: identity(sheet, frame), close },
    );
    dialog.showModal();
    view.focus();
  } catch (error) {
    close();
    console.error('limbusCompany_FVTT | 效果触发编辑器', error);
    ui.notifications.error(error.message);
  }
}
