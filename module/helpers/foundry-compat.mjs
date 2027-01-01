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
const pendingClicks = new WeakSet();
export function chatClicks(element) {
  const root = element?.querySelectorAll ? element : element?.[0];
  if (!root) return null;
  chatListeners.get(root)?.abort();
  const controller = new AbortController();
  chatListeners.set(root, controller);
  return (selector, handler) => {
    for (const node of root.querySelectorAll(selector)) {
      node.addEventListener("click", async event => {
        // 同一按钮仍在等待 GM / 数据库时，双击不能开启第二次扣血或重掷。
        if (pendingClicks.has(node)) return;
        pendingClicks.add(node);
        try {
          const result = handler(event);
          if (result?.then) await result;
        } finally {
          pendingClicks.delete(node);
        }
      }, { signal: controller.signal });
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

// generation 在 V13 和 V14 均可用。仅在缺少 release 的环境才看版本字符串。
export function coreGeneration() {
  return Number(globalThis.game?.release?.generation) || parseInt(globalThis.game?.version, 10) || 0;
}

// 广播由每名在线用户收到，只有 Foundry 选定的主 GM 可以代写世界文档。
// 每次重新取值，GM 断线后由核心选择下一位，不缓存用户 ID。
export function isPrimaryGM() {
  const user = globalThis.game?.user;
  if (!user?.isGM) return false;
  if (typeof user.isActiveGM === "boolean") return user.isActiveGM;
  const gm = game.users?.activeGM ?? game.users?.find?.(u => u.isGM && u.active);
  return gm ? gm.id === user.id : !game.users;
}
