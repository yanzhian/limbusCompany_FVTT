// 显示在滚动区之外，避免被队伍列表的 overflow 裁切。
export function memberActions(sheet, trade) {
  const menu = document.createElement("nav");
  menu.id = "member-actions";
  menu.hidden = true;
  menu.setAttribute("aria-label", "队员操作");
  menu.innerHTML = `
    <button type="button" data-act="sheet">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 4H21V20H3ZM14 9H19M14 13H18M5 17C5 12 12 12 12 17Z"/><circle cx="8.5" cy="9" r="2.5"/></svg>
      角色卡
    </button>
    <button type="button" data-act="trade" title="离线交易预览，仅操作示例物品与眼">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 8H21L15 2M22 16H3L9 22"/></svg>
      交易
    </button>`;
  menu.firstElementChild.onclick = sheet;
  menu.lastElementChild.onclick = trade;
  return menu;
}

export function positionActions(menu, row) {
  if (menu.hidden || !row?.isConnected) return;
  const r = row.getBoundingClientRect();
  const width = menu.offsetWidth, height = menu.offsetHeight;
  const right = r.right + 10;
  const fits = right + width + 6 <= innerWidth;
  const top = fits ? r.top + (r.height - height) / 2 :
    (r.top > height + 10 ? r.top - height - 4 : r.bottom + 4);
  menu.style.left = (fits ? right : Math.max(6, Math.min(innerWidth - width - 6, r.right - width))) + "px";
  menu.style.top = Math.max(6, Math.min(innerHeight - height - 6, top)) + "px";
}
