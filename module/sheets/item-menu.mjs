// 全屏卡与离线版共用。按舞台的实际缩放和边界定位，避免靠边右键时菜单被裁切。
export function bindItemMenu(stage, signal) {
  const menu = document.createElement("div");
  menu.className = "lc-item-menu";
  menu.hidden = true;
  stage.append(menu);
  function close() {
    menu.hidden = true;
    menu.replaceChildren();
  }
  window.addEventListener(
    "pointerdown",
    (e) => {
      if (!menu.hidden && !menu.contains(e.target)) close();
    },
    { capture: true, signal },
  );
  window.addEventListener(
    "keydown",
    (e) => {
      if (!menu.hidden && e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        close();
      }
    },
    { capture: true, signal },
  );
  stage.addEventListener("scroll", close, { capture: true, signal });
  window.addEventListener("resize", close, { signal });
  return (event, name, actions) => {
    event.preventDefault();
    event.stopPropagation();
    const title = document.createElement("strong");
    title.textContent = name;
    menu.replaceChildren(title);
    for (const [label, run] of actions) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = label;
      button.onclick = (e) => {
        e.stopPropagation();
        close();
        run();
      };
      menu.append(button);
    }
    menu.hidden = false;
    const rect = stage.getBoundingClientRect();
    const scale = rect.width / stage.offsetWidth;
    menu.style.left =
      Math.max(0, Math.min((event.clientX - rect.left) / scale, stage.clientWidth - menu.offsetWidth)) + "px";
    menu.style.top =
      Math.max(0, Math.min((event.clientY - rect.top) / scale, stage.clientHeight - menu.offsetHeight)) + "px";
    menu.querySelector("button")?.focus({ preventScroll: true });
  };
}
