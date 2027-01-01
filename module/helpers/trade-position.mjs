import { canPlace } from "./grid-layout.mjs";

const COLUMNS = 5;
const ROWS = 6;

export function tradeSize(item, rotated) {
  const w = Math.min(COLUMNS, rotated ? item.h : item.w);
  const h = Math.min(ROWS, rotated ? item.w : item.h);
  return {w,h};
}

// 只信任客户端的格子坐标和朝向。实际占位由物品数据决定。
export function tradeSlot(others, item, target) {
  const {x,y,rotated = false} = target;
  const {w,h} = tradeSize(item,rotated);
  if (!Number.isInteger(x) || !Number.isInteger(y) || typeof rotated !== "boolean" ||
      !canPlace(others,x,y,w,h,COLUMNS,ROWS))
    throw Error("这里放不下，请换一个空位。");
  return {x,y,w,h,rotated};
}

// 使用可见矩形，兼容缩放和 Shadow DOM。多格物品保留鼠标抓住的那一格。
export function tradeDrop(rect, pointer, drag) {
  const x = (pointer.clientX - rect.left) / rect.width * COLUMNS;
  const y = (pointer.clientY - rect.top) / rect.height * ROWS;
  if (!(x >= 0 && x < COLUMNS && y >= 0 && y < ROWS)) return null;
  return {
    x:Math.max(0,Math.min(COLUMNS - drag.w,Math.floor(x) - drag.grabX)),
    y:Math.max(0,Math.min(ROWS - drag.h,Math.floor(y) - drag.grabY)),
    rotated:drag.rotated,
  };
}
