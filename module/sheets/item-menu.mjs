let dismissInventoryMenu;
export function renderContextMenu(event, entries) {
  event.preventDefault();
  event.stopPropagation();
  dismissInventoryMenu?.();
  const menu = document.createElement("nav");
  menu.className = "limbus-context-menu context-menu";
  const ctrl = new AbortController();
  const close = (dismissInventoryMenu = () => {
    ctrl.abort();
    menu.remove();
    dismissInventoryMenu = null;
  });
  for (const { name, icon, callback } of entries) {
    const row = document.createElement("li");
    row.className = "context-item";
    row.innerHTML = icon;
    row.append(" " + name);
    row.onclick = (e) => {
      e.stopPropagation();
      close();
      Promise.resolve()
        .then(callback)
        .catch((error) => (globalThis.ui ? ui.notifications.warn(error.message) : console.warn(error)));
    };
    menu.append(row);
  }
  document.body.append(menu);
  Object.assign(menu.style, {
    position: "fixed",
    zIndex: 99999,
    display: "block",
    pointerEvents: "auto",
    maxHeight: "95vh",
    overflowY: "auto",
    left: "0",
    top: "0",
  });
  menu.style.left = Math.max(0, Math.min(event.clientX, innerWidth - menu.offsetWidth)) + "px";
  menu.style.top = Math.max(0, Math.min(event.clientY, innerHeight - menu.offsetHeight)) + "px";
  const opts = { signal: ctrl.signal, capture: true };
  window.addEventListener(
    "pointerdown",
    (e) => {
      if (!menu.contains(e.target)) close();
    },
    opts,
  );
  window.addEventListener(
    "keydown",
    (e) => {
      if (e.key === "Escape") {
        e.stopImmediatePropagation();
        close();
      }
    },
    opts,
  );
  window.addEventListener("resize", close, opts);
}
