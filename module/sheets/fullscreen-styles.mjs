/**
 * Foundry 运行期间切换分支时，服务端可能还在使用只列出主样式的旧 system.json。
 * 正常启动复用清单里的 CSS，缺失时从本模块所在系统目录加载，兼容路径前缀。
 */
const stylesheet = new URL("../../styles/fullscreen-character.css", import.meta.url);
let pending;

export function ensureFullscreenStyles(doc = document) {
  if (pending) return pending;
  const loaded = Array.from(doc.styleSheets).some(
    sheet => !sheet.disabled && sheet.href && new URL(sheet.href).pathname === stylesheet.pathname,
  );
  if (loaded) return Promise.resolve();

  const link = doc.createElement("link");
  link.rel = "stylesheet";
  link.href = stylesheet.href;
  pending = new Promise((resolve, reject) => {
    link.onload = () => resolve();
    link.onerror = () => {
      link.remove();
      reject(new Error("无法加载 " + stylesheet.pathname));
    };
  }).finally(() => {
    pending = null;
  });
  doc.head.append(link);
  return pending;
}
