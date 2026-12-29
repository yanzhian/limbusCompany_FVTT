// V14 使用 Scene Level ID。V13 无此字段，保留单层行为。高度 elevation 不是楼层。
function levelId(value) {
  return typeof value === "string" ? value : value?.id;
}

export function viewedLevelId() {
  return levelId(globalThis.canvas?.level);
}

function tokenLevelId(token) {
  return levelId((token?.document ?? token)?.level);
}

export function sameLevel(a, b) {
  const left = tokenLevelId(a), right = tokenLevelId(b);
  return !left || !right || left === right;
}

export function onViewedLevel(token) {
  const level = viewedLevelId(), id = tokenLevelId(token);
  return !level || !id || id === level;
}
