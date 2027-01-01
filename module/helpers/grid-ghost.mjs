// 角色卡和交易窗口共用拖影。格子只决定落点，拖影始终跟随按下时的像素位置。
export const GRID_DRAG_THRESHOLD = 4;

export function startGridGhost(drag, tile, host, ...classes) {
  const rect = tile.getBoundingClientRect();
  const ghost = tile.cloneNode(true);
  ghost.classList.add(...classes);
  // Foundry 的按钮过渡会让拖影落后于指针。
  ghost.style.setProperty("transition", "none", "important");
  ghost.style.setProperty("animation", "none", "important");
  ghost.style.left = ghost.style.top = "0";
  ghost.style.willChange = "transform";
  ghost.style.width = rect.width + "px";
  ghost.style.height = rect.height + "px";
  host.appendChild(ghost);
  drag.ghost = ghost;
  drag.ghostW = rect.width;
  drag.ghostH = rect.height;
  drag.anchorX = drag.startX - rect.left;
  drag.anchorY = drag.startY - rect.top;
}

export function moveGridGhost(drag, clientX, clientY) {
  drag.lastX = clientX;
  drag.lastY = clientY;
  drag.ghost.style.transform = `translate3d(${clientX - drag.anchorX}px,${clientY - drag.anchorY}px,0)`;
}

// 调用方先更新占格。旋转后与角色卡一样抓住左上格中心。
export function rotateGridGhost(drag) {
  [drag.ghostW, drag.ghostH] = [drag.ghostH, drag.ghostW];
  drag.ghost.style.width = drag.ghostW + "px";
  drag.ghost.style.height = drag.ghostH + "px";
  drag.anchorX = drag.ghostW / (drag.w * 2);
  drag.anchorY = drag.ghostH / (drag.h * 2);
  moveGridGhost(drag, drag.lastX, drag.lastY);
}
