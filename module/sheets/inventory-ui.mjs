import { showSystemDialog } from "../helpers/system-dialog.mjs";
import { renderContextMenu } from "./item-menu.mjs";
export { renderContextMenu };
import { campGrid, canSplit, splitStack, inventoryAction } from "../helpers/camp-inventory.mjs";
import { icon, tileArt } from "./camp-art.mjs";
import { merchantGrid, shelfUpdate } from "../helpers/merchant-inventory.mjs";
import { GridDnD } from "../helpers/grid-dnd.mjs";
import { canContainerAccept } from "../helpers/container-rules.mjs";

const warn = (error) => ui.notifications.warn(error.message);
function promptSplit(item, run) {
  const max = item.system.quantity - 1;
  showSystemDialog({
    title: "拆分物品",
    content: `<label>拆出数量（1–${max}）<input type="number" name="split" min="1" max="${max}" step="1" value="1" required></label>`,
    buttons: {
      ok: {
        label: "拆分",
        callback: async (html) => {
          const n = Number(html.find('[name="split"]').val());
          if (!Number.isInteger(n) || n < 1 || n > max) return ui.notifications.warn("拆分数量无效。");
          try {
            await run(n);
          } catch (error) {
            warn(error);
          }
        },
      },
      cancel: { label: "取消" },
    },
    default: "ok",
  });
}

function splitOwned(item, key, n) {
  const actor = item.parent;
  if (!actor?.isOwner) throw Error("无权拆分此物品。");
  if (key === "shop") {
    if (!game.user.isGM) throw Error("仅 GM 可拆分货架库存。");
    const grid = merchantGrid(actor);
    return splitStack(grid, item.uuid, n, (list) => actor.update(shelfUpdate({ ...grid, list })));
  }
  if (key === "loot") {
    if (!game.user.isGM) throw Error("仅 GM 可拆分战利品。");
    const { gridSize, lootContents } = actor.system;
    return splitStack(
      { actor, key, cols: gridSize.width, rows: gridSize.height, list: lootContents },
      item.uuid,
      n,
      (list) => actor.update({ "system.lootContents": list }),
    );
  }
  return splitStack(campGrid(actor, actor, key), item.uuid, n);
}
export function inventoryMenu(event, item, { key = "bag", split, remove, extra = [] } = {}) {
  const entries = [];
  const add = (name, icon, callback) => entries.push({ name, icon: `<i class="fas fa-${icon}"></i>`, callback });
  add("查看/编辑", "edit", () => item.sheet.render(true));
  add("发送聊天框", "comment", () => item.sendToChat?.());
  if (canSplit(item) && split !== false && (split || item.parent?.isOwner))
    add("拆分", "scissors", () => promptSplit(item, split || ((n) => splitOwned(item, key, n))));
  for (const row of extra) add(...row);
  if (remove) add("删除", "trash", remove);
  renderContextMenu(event, entries);
}

// 只覆盖装备区。文档更新重绘后按 UUID 重新解析，切换角色或移走容器时自动返回。
export function bindInventoryBox(sheet, root, panel, actor, selector, shop = null) {
  if (!panel || (!actor && !shop)) {
    sheet._inventoryBox = null;
    return;
  }
  const find = (owner, uuid) => owner?.items.get(uuid?.split(".").pop());
  const removePane = () => {
    const pane = panel.querySelector(".lc-inline-box");
    if (!pane) return;
    GridDnD.unregister(pane.querySelector(".lc-box-grid"));
    pane.remove();
  };
  const close = () => {
    sheet._inventoryBox = null;
    sheet._boxScroll = null;
    panel.classList.remove("lc-box-open");
    removePane();
  };
  const current = () => {
    const uuid = sheet._inventoryBox;
    if (!uuid) return;
    const box = [find(actor, uuid), find(shop, uuid)].find((i) => i?.uuid === uuid);
    return box?.type === "container" ? box : null;
  };
  const update = async (owner, msg) => {
    if (!owner?.isOwner || sheet._boxBusy) return;
    sheet._boxBusy = true;
    try {
      await inventoryAction(owner, owner, msg);
    } catch (error) {
      warn(error);
    } finally {
      sheet._boxBusy = false;
      if (root.isConnected) paint();
    }
  };
  const transfer = (item, from, to, target, rotated) => {
    if (item?.parent !== actor || !actor?.isOwner || item.uuid === to) return;
    return update(actor, { action: "move", from, to, uuid: item.uuid, target, rotated });
  };

  function bindDrag(pane, cells, grid) {
    const { box, cols, rows, list, lockedSet } = grid;
    const bag = root.querySelector('.bag-cg,[data-ui="bag-grid"],[data-grid="bag"]');
    const ready = () => actor.isOwner && !sheet._boxBusy && current() === box && cells.isConnected;
    const move = (payload, from, to, hover, turn) => {
      if (!ready()) return;
      const item = find(actor, payload.uuid);
      if (item?.uuid !== payload.uuid) return;
      void transfer(item, from, to, { x: hover.x, y: hover.y }, !!payload.rotated !== turn);
    };
    const rejection = ({ uuid }, source) => {
      if (source === cells) return;
      if (uuid === box.uuid) return "不能将容器放进自身。";
      const item = find(actor, uuid);
      if (!item || item.uuid !== uuid) return "物品已移动，请重新拖动。";
      return canContainerAccept(box, item).reason;
    };
    cells.classList.add("cg-wrap");
    GridDnD.register(cells, {
      key: "container:" + box.uuid, cols, rows, scaledGrid: !!shop,
      placements: () => list, lockedSet: () => lockedSet, editable: ready,
      // 只接同一界面的玩家背包。货架、战利品仍由来源窗口询价或发起拾取。
      droppable: (_, source) => ready() && (source === cells || source === bag),
      canDropOn: target => target === cells || target === bag,
      allowTileDrop: false,
      accepts: (payload, source) => !rejection(payload, source),
      onReject: (payload, source) => {
        const reason = rejection(payload, source);
        if (reason) ui.notifications.warn(reason);
      },
      payloadFor: tile => {
        const placementIdx = Number(tile.dataset.placementIdx);
        const p = list[placementIdx];
        return p && { ...p, type: "Item", placementIdx };
      },
      onReceive: (payload, hover, turn, source) => {
        move(payload, source === cells ? box.uuid : "bag", box.uuid, hover, turn);
        return true;
      },
      onRelease: (payload, hover, turn, event) => {
        if (hover?.ok && hover.root === bag && !hover.tileEl) {
          move(payload, box.uuid, "bag", hover, turn);
        } else if (!hover && ready() && !bag?.getClientRects().length) {
          const target = document.elementFromPoint(event.clientX, event.clientY);
          if (root.contains(target) && target?.closest(".item-list-panel"))
            void transfer(find(actor, payload.uuid), box.uuid, "bag");
        }
        return true;
      },
    });

    // 列表模式使用浏览器原生拖放，落在格子上时仍按该格校验位置。
    pane.addEventListener("dragover", e => e.preventDefault());
    pane.addEventListener("drop", e => {
      e.preventDefault();
      e.stopPropagation();
      if (!ready()) return;
      let data;
      try { data = JSON.parse(e.dataTransfer.getData("text/plain")); } catch { return; }
      if (data?.type !== "Item" || typeof data.uuid !== "string") return;
      const item = find(actor, data.uuid);
      if (!item || item.uuid !== data.uuid || item.uuid === box.uuid) return;
      const cell = e.target.closest(".lc-box-grid > span");
      if (!cell && cells.contains(e.target)) return;
      const target = cell ? { x: Number(cell.dataset.x), y: Number(cell.dataset.y) } : undefined;
      void transfer(item, "bag", box.uuid, target);
    });
  }

  function paint() {
    const box = current();
    if (!box) return close();
    const grid = campGrid(shop, actor, box.uuid);
    const own = box.parent === actor && actor?.isOwner;
    const pane = document.createElement("section");
    pane.className = "lc-inline-box";
    pane.innerHTML = `
      <button type="button" class="lc-box-back">返回装备栏</button>
      <div class="lc-box-info">
        <img alt="" draggable="false">
        <strong></strong>
        <span></span>
        <button type="button" class="lc-box-sort">${icon("sort")}整理</button>
      </div>
      <div class="lc-box-scroll"><div class="lc-box-grid"></div></div>`;
    const info = pane.querySelector(".lc-box-info");
    info.querySelector("img").src = box.img;
    info.querySelector("strong").textContent = box.name;
    info.querySelector("span").textContent = grid.cols + " × " + grid.rows;
    info.title = box.name + (own ? " · 拖动存取，R 旋转，Ctrl + 单击快速存取" : "");
    pane.querySelector(".lc-box-back").onclick = close;
    const sort = pane.querySelector(".lc-box-sort");
    if (own || (box.parent === shop && game.user.isGM && shop.isOwner)) {
      sort.title = "整理容器，保留锁定位置";
      sort.onclick = () => update(box.parent, { action: "sort", from: box.uuid });
    } else {
      sort.remove();
      info.querySelector("span").textContent += " · 仅查看";
    }
    const cells = pane.querySelector(".lc-box-grid");
    cells.style.setProperty("--cols", grid.cols);
    cells.style.setProperty("--rows", grid.rows);
    for (let n = 0; n < grid.rows * grid.cols; n++) {
      const cell = document.createElement("span");
      const x = n % grid.cols,
        y = Math.floor(n / grid.cols);
      Object.assign(cell.dataset, { x, y });
      cell.style.gridArea = y + 1 + " / " + (x + 1);
      if (grid.lockedSet.has(x + "," + y)) cell.className = "locked";
      cells.append(cell);
    }
    for (const [idx, p] of grid.list.entries()) {
      const doc = find(grid.actor, p.uuid);
      const live = doc && doc.uuid === p.uuid;
      const item = live ? doc : p.itemData;
      if (!item) continue;
      const tile = document.createElement("button");
      tile.type = "button";
      if (own && live) {
        tile.className = "cg-item-tile lc-box-item";
        tile.dataset.placementIdx = idx;
      }
      tile.title = item.name;
      tile.style.gridArea = [p.y + 1, p.x + 1, "span " + p.h, "span " + p.w].join(" / ");
      const img = document.createElement("img");
      img.src = item.img || "icons/svg/item-bag.svg";
      img.alt = item.name;
      img.draggable = false;
      const { iw, ih, angle } = tileArt(item.img, p.w, p.h, p.rotated);
      img.style.width = iw + "%";
      img.style.height = ih + "%";
      img.style.transform = `translate(-50%, -50%) rotate(${angle}deg)`;
      tile.append(img);
      const tier = ["common", "fine", "epic", "artistic", "mythic"].indexOf(item.system?.rarity);
      if (tier >= 0) {
        const grade = document.createElement("i");
        grade.textContent = ["I", "II", "III", "IV", "V"][tier];
        grade.style.color = ["#8dbb7c", "#76a8ce", "#ba8cce", "#fac351", "#e4644e"][tier];
        tile.append(grade);
      }
      if (item.system?.quantity > 1) {
        const qty = document.createElement("b");
        qty.textContent = item.system.quantity;
        tile.append(qty);
      }
      if (!live) {
        tile.title = item.name + " · 旧版物品，请在原容器窗口操作";
        tile.onclick = () => box.sheet.render(true);
        cells.append(tile);
        continue;
      }
      tile.onclick = (e) => {
        if (own && (e.ctrlKey || e.metaKey)) return transfer(item, box.uuid, "bag");
        cells.querySelector("[aria-pressed=true]")?.removeAttribute("aria-pressed");
        tile.setAttribute("aria-pressed", "true");
      };
      tile.ondblclick = (e) => {
        if (!e.ctrlKey && !e.metaKey) return item.type === "container" ? open(item) : item.sheet.render(true);
      };
      tile.oncontextmenu = (e) =>
        inventoryMenu(e, item, {
          key: box.uuid,
          split: own ? undefined : false,
          extra: own ? [["取出", "box-open", () => transfer(item, box.uuid, "bag")]] : [],
        });
      cells.append(tile);
    }
    removePane();
    panel.classList.add("lc-box-open");
    panel.append(pane);
    if (own) bindDrag(pane, cells, grid);
    const scroll = pane.querySelector(".lc-box-scroll");
    if (sheet._boxScroll?.uuid === box.uuid) scroll.scrollTo(sheet._boxScroll.x, sheet._boxScroll.y);
    scroll.onscroll = () => {
      if (scroll.isConnected) sheet._boxScroll = { uuid: box.uuid, x: scroll.scrollLeft, y: scroll.scrollTop };
    };
  }
  function open(item) {
    sheet._onItemHoverEnd?.(true);
    sheet._closeTitleCard?.();
    sheet._inventoryBox = item.uuid;
    paint();
  }
  for (const type of ["dblclick", "click", "pointerdown"]) {
    root.addEventListener(
      type,
      (e) => {
        const tile = e.target.closest(selector);
        if (!tile || tile.classList.contains("muted") || e.button !== 0) return;
        const owner = ["shop", "loot"].includes(tile.dataset.side) ? shop : actor;
        const item = owner?.items.get(tile.dataset.itemId ?? tile.dataset.itemUuid?.split(".").pop());
        if (!item) return;
        const box = current();
        if (box?.parent === actor && owner === actor && (e.ctrlKey || e.metaKey) && item !== box) {
          e.stopImmediatePropagation();
          if (type === "click") transfer(item, "bag", box.uuid);
        } else if (type === "dblclick" && item.type === "container") {
          e.stopImmediatePropagation();
          open(item);
        }
      },
      true,
    );
  }
  root.addEventListener(
    "keydown",
    (e) => {
      if (e.key === "Escape" && current() && panel.getClientRects().length) {
        e.stopImmediatePropagation();
        close();
      }
    },
    true,
  );
  paint();
}
