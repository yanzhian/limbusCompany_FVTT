/**
 * window-header.mjs —— 窗口标题栏整合（方案 B）
 *
 * Foundry 给每个 Sheet 的标题栏塞了标题 + 一排按钮，模块（卡模板 / 指示物 …）
 * 还会往里加自己的。这里把它收成：标题隐藏，除关闭外的按钮全部搬进右上角一个
 * 「⋮」下拉里。
 *
 * 关键点：**搬的是原来的 DOM 节点本身**，不是重新造一个同名按钮 —— 模块的点击
 * 监听绑在那个元素上，重建的话功能就没了。
 */

const MENU_CLASS = "lc-hd-menu";

/** 这个按钮该不该留在标题栏上（关闭永远留） */
function _isClose(el) {
  return el.classList.contains("close")
    || el.dataset?.action === "close"
    || !!el.querySelector?.(".fa-times, .fa-xmark");
}

/**
 * 把一个已渲染 Application 的标题栏收成「⋮ + 关闭」。
 * 幂等：重复调用不会重复搬运（已搬过的会带 data-lc-collapsed）。
 * @param {Application} app
 */
export function collapseWindowHeader(app) {
  const root = app?.element?.[0] ?? app?.element;
  if (!root?.querySelector) return;
  const header = root.querySelector(".window-header");
  if (!header) return;

  root.classList.add("lc-hd-collapsed");
  // V1 重绘只换 window-content。把已绑定监听的编辑锁、卡种和 E.G.O 切换
  // 移到原生拖动栏，保留右侧文档 ID、模块菜单和关闭按钮的原始节点。
  if (root.classList.contains("lc-item-ui")) {
    const bar = root.querySelector(".window-content .item-sheet-titlebar");
    if (bar) {
      header.querySelector(".item-sheet-titlebar")?.remove();
      header.prepend(bar);
      for (const type of ["pointerdown", "mousedown", "dblclick"]) {
        bar.addEventListener(type, event => {
          if (event.target.closest('[role="button"]')) event.stopPropagation();
        });
      }
    }
  }

  // 模块的按钮可能比我们晚一点才插进来：搬完之后再看一眼有没有新的
  const run = () => {
    // v13 把「复制文档 ID / UUID」那个小图标放在 .window-title 里面，
    // 标题一 display:none 它就跟着没了 —— 先把它捞出来放回标题栏。
    const idLink = header.querySelector(".window-title .document-id-link, .window-title a[data-action='copyUuid']");
    if (idLink) {
      // 顺序固定为 🖼 ⋮ ✕：插在 ⋮ 之前；⋮ 还没造出来时插在关闭之前
      const anchor = header.querySelector(".lc-hd-dots")
        ?? [...header.children].find(el => _isClose(el)) ?? null;
      header.insertBefore(idLink, anchor);
    }

    const buttons = [...header.querySelectorAll("a.header-button, .header-control")]
      .filter(el => !el.dataset.lcCollapsed && !_isClose(el) &&
        !el.matches(".lc-hd-dots, .document-id-link, [data-action='copyUuid']"));
    if (!buttons.length) return;

    let menu = root.querySelector(`.${MENU_CLASS}`);
    let dots = header.querySelector(".lc-hd-dots");
    if (!dots) {
      dots = document.createElement("a");
      dots.className = "lc-hd-dots";
      dots.innerHTML = `<i class="fas fa-ellipsis-vertical"></i>`;
      dots.title = "更多";
      // 放在关闭按钮之前
      const close = [...header.children].find(el => _isClose(el));
      header.insertBefore(dots, close ?? null);

      menu = document.createElement("ul");
      menu.className = MENU_CLASS;
      menu.hidden = true;
      root.appendChild(menu);

      dots.addEventListener("click", (ev) => {
        ev.preventDefault(); ev.stopPropagation();
        menu.hidden = !menu.hidden;
        if (!menu.hidden) {
          const close = (e) => {
            if (menu.contains(e.target) || e.target === dots) return;
            menu.hidden = true;
            document.removeEventListener("click", close);
          };
          setTimeout(() => document.addEventListener("click", close), 0);
        }
      });
      // 点菜单里的项之后自动收起
      menu.addEventListener("click", () => { menu.hidden = true; });
    }

    for (const btn of buttons) {
      btn.dataset.lcCollapsed = "1";
      const li = document.createElement("li");
      li.appendChild(btn);          // 搬原节点，保留模块自己的监听
      menu.appendChild(li);
    }
  };

  run();
  // 晚插进来的模块按钮（同一帧稍后 / 下一帧）
  setTimeout(run, 0);
  setTimeout(run, 200);
}

/**
 * 给一批 Sheet 类名注册 render 钩子。
 * v1 Application 只会触发与自身类名同名的 render 钩子，所以要按名字登记。
 * @param {string[]} classNames
 */
export function registerHeaderCollapse(classNames) {
  for (const name of classNames) {
    Hooks.on(`render${name}`, (app) => {
      try { collapseWindowHeader(app); }
      catch (err) { console.warn("[limbus] 标题栏整合失败:", name, err); }
    });
  }
}
