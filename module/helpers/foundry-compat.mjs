// V13 / V14 共用入口。编辑器按运行时配置取实现，保留只提供旧全局的 V13 环境。
export function dragEventData(event) {
  const Editor = foundry.applications?.ux?.TextEditor?.implementation ?? globalThis.TextEditor;
  return Editor.getDragEventData(event.originalEvent ?? event) ?? {};
}

// V14 移除了 createDocuments 的 temporary 选项。只在内存中构造预览，
// 不能调用 Item.create，否则预览有可能向世界物品目录写入一份副本。
export function previewItem(data) {
  const source = foundry.utils.deepClone(data);
  delete source._id;
  const ItemClass = CONFIG.Item.documentClass;
  const item = new ItemClass(source);
  return item.sheet?.render(true, { editable: false });
}

// 聊天记录、弹出的聊天窗口和消息重绘均可能触发渲染。按 DOM 根节点
// 取消上一次绑定，无需给消息写入标志，也不移除第三方模组的监听器。
const chatListeners = new WeakMap();
export function chatClicks(element) {
  const root = element?.querySelectorAll ? element : element?.[0];
  if (!root) return null;
  chatListeners.get(root)?.abort();
  const controller = new AbortController();
  chatListeners.set(root, controller);
  return (selector, handler) => {
    for (const node of root.querySelectorAll(selector)) {
      node.addEventListener("click", handler, { signal: controller.signal });
    }
  };
}

export function toggleChatSection(row, kind) {
  const section = row.nextElementSibling;
  if (!section?.classList.contains("limbus-" + kind + "-section")) return;
  const open = section.style.display === "none";
  section.style.display = open ? "" : "none";
  const label = row.querySelector(".limbus-" + kind + "-toggle");
  if (label) label.textContent = (open ? "▲" : "▼") + label.textContent.slice(1);
}
