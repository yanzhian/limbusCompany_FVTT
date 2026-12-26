/**
 * Foundry 运行期间切换分支时，服务端可能还在使用只列出主样式的旧 system.json。
 * 正常启动复用清单里的 CSS，缺失时从本模块所在系统目录加载，兼容路径前缀。
 */
export const ensureFullscreenStyles = loader("fullscreen-character.css");
export const ensureNPCStyles = loader("fullscreen-npc.css");
export const ensureMenuStyles = loader("fullscreen-menus.css");
export const ensureLootStyles = loader("fullscreen-loot.css");
export const ensureMerchantStyles = loader("fullscreen-merchant.css");
export const ensureItemStyles = loader("item-sheet.css");
export const ensureCampStyles = loader("fullscreen-camp.css");

// 容器必须与全屏样式同层加载，避免单独补载的角色卡重置规则覆盖主样式中的图片与按钮。
export const ensureInventoryBoxStyles = loader("inventory-box.css");

function loader(file) {
  const stylesheet = new URL("../../styles/" + file, import.meta.url);
  const pending = new WeakMap();
  return function ensure(doc = document) {
    if (pending.has(doc)) return pending.get(doc);
    const loaded = Array.from(doc.styleSheets).some(
      sheet => !sheet.disabled && sheet.href && new URL(sheet.href).pathname === stylesheet.pathname,
    );
    if (loaded) return Promise.resolve();

    const link = doc.createElement("link");
    link.rel = "stylesheet";
    link.href = stylesheet.href;
    const loading = new Promise((resolve, reject) => {
      link.onload = () => resolve();
      link.onerror = () => {
        link.remove();
        reject(new Error("无法加载 " + stylesheet.pathname));
      };
    }).finally(() => {
      pending.delete(doc);
    });
    pending.set(doc, loading);
    doc.head.append(link);
    return loading;
  };
}
