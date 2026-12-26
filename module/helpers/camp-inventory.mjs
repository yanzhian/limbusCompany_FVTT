import { isRemains } from "./npc.mjs";
import { BAG_COLS, BAG_ROWS, getBagItems, packBagGrid } from "./bag-grid.mjs";
import { autoPlace, canPlace, makeLockedSet } from "./grid-layout.mjs";
import { containerPlacements, canContainerAccept, wouldNest, unequipStoredItem } from "./container-rules.mjs";

const SYSTEM = "limbusCompany_FVTT";
export const pinned = item => !!item?.getFlag(SYSTEM, "campPinned");

// 旧数据中单件材料的数量可能是 0。物品仍在格子里就有一份，叠放时也要算上它。
// 消耗品和可复用工具的 0 有实际含义，不在这里补数量。
export function campQuantity(item) {
  const qty = item.system?.quantity ?? 1;
  return item.type === "material" && !item.system?.reusable ? Math.max(1, qty) : qty;
}

const byUuid = (actor, uuid) => {
  const item = actor?.items.get(uuid?.split(".").pop());
  return item?.uuid === uuid ? item : null;
};

// 所有坐标都来自最新文档。客户端只提交物品 UUID、目标格与操作意图。
export function campGrid(camp, char, key) {
  if (key === "bag") {
    if (!char) throw Error("请先选择背包所属角色。");
    const { tiles, rows } = packBagGrid(getBagItems(char), BAG_COLS, BAG_ROWS, char.system.bagLayout);
    return { key, actor: char, cols: BAG_COLS, rows,
      list: tiles.map(({ uuid, x, y, w, h, rotated }) => ({ uuid, x, y, w, h, rotated })) };
  }
  if (key === "loot" && isRemains(camp)) {
    // 遗物直接投影实际背包。只记录已搜索的物品 ID，不复制物品、容器子项或眼。
    const { tiles, rows } = packBagGrid(getBagItems(camp), 12, 5);
    const revealed = new Set(camp.getFlag(SYSTEM, "npcSearched") ?? []);
    return { key, actor: camp, cols: 12, rows, remains: true,
      list: tiles.map(({ id, uuid, x, y, w, h, rotated }) => ({ uuid, x, y, w, h, rotated, revealed: revealed.has(id) })) };
  }
  if (key === "loot" && camp?.type === "loot") {
    const {gridSize, lootContents} = camp.system;
    return { key, actor: camp, cols: gridSize.width, rows: gridSize.height, list: lootContents };
  }
  if (key === "wh") {
    const { width, height } = camp.system.warehouseSize;
    return { key, actor: camp, cols: width, rows: height, list: camp.system.warehouseContents };
  }
  const box = byUuid(camp, key) ?? byUuid(char, key);
  if (box?.type !== "container") throw Error("容器已不在这里。");
  const { gridSize, lockedCells } = box.system;
  return { key, actor: box.parent, box, cols: gridSize.width, rows: gridSize.height,
    list: containerPlacements(box).filter(Boolean), lockedSet: makeLockedSet(lockedCells) };
}

function write(grid, list) {
  if (grid.box) return grid.box.update({ "system.contents": list });
  if (grid.remains) return; // 由删除源文档完成转移，复活后仍沿用原背包布局。
  if (grid.key === "loot") return grid.actor.update({ "system.lootContents": list });
  if (grid.key === "wh") return grid.actor.update({ "system.warehouseContents": list });
  return grid.actor.update({ "system.bagLayout": list.map(({ uuid, x, y, rotated }) =>
    ({ itemId: uuid.split(".").pop(), x, y, rotated: !!rotated })) });
}

function fit(grid, list, w, h, rotated, target) {
  const { cols, rows, lockedSet } = grid;
  if (target) {
    const { x, y } = target;
    if (!Number.isInteger(x) || !Number.isInteger(y) ||
        !canPlace(list, x, y, w, h, cols, rows, { lockedSet })) return null;
    return { x, y, w, h, rotated };
  }
  const spot = autoPlace(list, w, h, cols, grid.key === "bag" ? 200 : rows, { lockedSet });
  if (spot) spot.rotated = spot.rotated !== rotated;
  return spot;
}

// 预览和 GM 落库使用相同的占格、旋转及锁格规则。只返回新位置，不修改文档。
export function campMoveSpot(grid, entry, rotated, target) {
  const turned = rotated !== !!entry.rotated;
  const w = turned ? entry.h : entry.w, h = turned ? entry.w : entry.h;
  return fit(grid, grid.list.filter(p => p !== entry), w, h, rotated, target);
}

// 先预留固定图块与不可用格。全部成功后才一次性写回，保持原数组顺序和 UUID。
export function sortedLayout(grid) {
  const placed = new Map(), rest = [];
  for (const p of grid.list) {
    const doc = byUuid(grid.actor, p.uuid);
    if (!doc || pinned(doc)) placed.set(p, p);
    else rest.push(p);
  }
  rest.sort((a, b) => b.w * b.h - a.w * a.h);
  for (const p of rest) {
    const spot = fit(grid, [...placed.values()], p.rotated ? p.h : p.w, p.rotated ? p.w : p.h, false);
    if (!spot) throw Error("没有足够的连续空格，已保留原摆放。");
    placed.set(p, { ...p, ...spot });
  }
  return grid.list.map(p => placed.get(p));
}

// 旧消耗品、材料、禁用堆叠的物品没有额外数量限制。不同上限的物品不互相覆盖。
export function stackLimit(item) {
  const limit = item?.system?.stackLimit;
  return item?.type === "consumable" && (item.system?.stackable ?? true) && Number.isSafeInteger(limit) && limit > 0
    ? limit : Infinity;
}

export function sameStack(a, b, amount) {
  return a?.system.stackable && b?.system.stackable && a.uuid !== b.uuid && a.type === b.type && a.name === b.name &&
    a.system.rarity === b.system.rarity && !b.system.infinite && !a.system.infinite && b.type !== "container" &&
    stackLimit(a) === stackLimit(b) && campQuantity(a) + (amount ?? campQuantity(b)) <= stackLimit(a);
}

// 在本地校验整个容器树，预分配目标 ID。一次写入所有物品，避免逐件等待服务器回传。
export async function copyTree(item, target, quantity, copies, originals) {
  const batch = item?.type === "container" && item.system.contents.length > 0;
  const seen = new Set(), ids = new Set(), docs = [], sourceIds = [];
  function collect(doc) {
    if (!doc || seen.has(doc.uuid)) throw Error("容器内有失效或重复的物品，已取消转移。");
    seen.add(doc.uuid);
    const data = doc.toObject();
    delete data._id;
    if (batch) {
      const id = foundry.utils.randomID();
      if (target.items.has(id) || ids.has(id)) throw Error("物品编号冲突，请重试。");
      ids.add(id);
      data._id = id;
    }
    if (doc.type === "container") {
      const placements = containerPlacements(doc);
      data.system.contents = data.system.contents.filter((_, i) => placements[i]);
      for (const p of data.system.contents) {
        if (!p.uuid && p.itemData) continue;
        const child = collect(byUuid(doc.parent, p.uuid));
        p.uuid = target.uuid + ".Item." + child._id;
      }
    }
    docs.push(data);
    sourceIds.push(doc.id);
    return data;
  }
  const root = collect(item);
  if (quantity != null) {
    root.system.quantity = quantity;
    if (root.flags?.[SYSTEM]) delete root.flags[SYSTEM].campPinned;
  }

  let created;
  try {
    created = await target.createEmbeddedDocuments("Item", docs, { keepId: batch });
  } catch (error) {
    // 部分写入后抛错时，将已经落地的副本交给调用方统一回滚。
    for (const id of ids) if (target.items.has(id)) copies.push(id);
    throw error;
  }
  const received = new Map(created.map(doc => [doc.id, doc]));
  copies.push(...received.keys());
  if (received.size !== docs.length || (batch && [...ids].some(id => !received.has(id))))
    throw Error("目标角色未能完整接收物品。");
  originals.push(...sourceIds);
  return batch ? received.get(root._id) : created[0];
}

const previous = new Map();
const fingerprint = list => JSON.stringify(list.map(p =>
  [p.uuid, p.x, p.y, p.w, p.h, !!p.rotated]).sort(([a], [b]) => a.localeCompare(b)));

async function arrange(grid, next, key) {
  const before = grid.list.map(p => ({ ...p }));
  await write(grid, next);
  previous.set(key, { before, after: fingerprint(next) });
}

export async function inventoryAction(camp, char, msg) {
  const { action, from, to, uuid, target, quantity } = msg;
  const src = campGrid(camp, char, from);
  if (action === "split") return splitStack(src, uuid, quantity);
  const historyKey = [camp.id, char?.id, msg.userId, from].join(":");
  if (action === "sort") return arrange(src, sortedLayout(src), historyKey);
  if (action === "undo") {
    const last = previous.get(historyKey);
    if (!last || last.after !== fingerprint(src.list) || last.before.some((p, i) =>
      !canPlace(last.before, p.x, p.y, p.w, p.h, src.cols, src.key === "bag" ? 200 : src.rows,
        { excludeIdx: i, lockedSet: src.lockedSet }))) throw Error("布局已改变或没有可撤销的整理。");
    await write(src, last.before);
    previous.delete(historyKey);
    return;
  }
  if (action === "deposit" || action === "empty") {
    if (action === "deposit" ? from !== "bag" : !src.box) return;
    for (const p of src.list.slice()) {
      if (action === "deposit" && byUuid(char, p.uuid)?.type !== "material") continue;
      await inventoryAction(camp, char, { action: "move", userId: msg.userId, from,
        to: action === "deposit" ? "wh" : "bag", uuid: p.uuid });
    }
    return;
  }
  const entry = src.list.find(p => p.uuid === uuid);
  const item = byUuid(src.actor, uuid);
  if (!item || !entry) throw Error("物品已移动，请重试。");
  if (action === "pin") {
    if (from === "bag" && !pinned(item)) await write(src, src.list);
    return item.setFlag(SYSTEM, "campPinned", !pinned(item));
  }
  if (action !== "move") return;
  const dst = campGrid(camp, char, to);
  if (msg.rotated != null && typeof msg.rotated !== "boolean") throw Error("旋转方向无效。");
  const rot = msg.rotated ?? !!entry.rotated;
  if (from === to && !msg.stack) {
    const spot = campMoveSpot(src, entry, rot, target);
    if (!spot) throw Error("此处放不下该物品。");
    return arrange(src, src.list.map(p => p === entry ? { ...p, ...spot } : p), historyKey);
  }
  const rest = src.list.filter(p => p.uuid !== uuid);
  if (dst.box) {
    const verdict = canContainerAccept(dst.box, item);
    if (!verdict.ok) throw Error(verdict.reason);
    if (await wouldNest(dst.box, item)) throw Error("不能将容器放进自身或其内部。");
  }
  const available = campQuantity(item);
  if (quantity != null && (!Number.isInteger(quantity) || !item.system.stackable ||
      item.type === "container" || quantity < 1 || quantity > available)) throw Error("转移数量无效。");
  const partial = quantity != null && quantity < available;
  const split = partial ? quantity : null;
  const merge = target ? null : dst.list
    .filter(p => !msg.stack || p.uuid === msg.stack)
    .map(p => byUuid(dst.actor, p.uuid)).find(other => sameStack(other, item, split ?? available));
  if (msg.stack && !merge) throw Error("目标堆叠不匹配或超过堆叠上限。");
  const spot = !merge && campMoveSpot(dst, entry, rot, target);
  if (!merge && !spot) throw Error("目标空间不足。");

  const copies = [], originals = [];
  const cross = src.actor !== dst.actor;
  let placed = false, merged = false, removed = false;
  const oldQty = merge?.system.quantity;
  try {
    if (merge) {
      await merge.update({ "system.quantity": campQuantity(merge) + (split ?? available) });
      merged = true;
    } else {
      const stored = cross || partial ? await copyTree(item, dst.actor, split, copies, originals) : item;
      await write(dst, [...dst.list, { uuid: stored.uuid, ...spot }]);
      placed = true;
    }
    if (src.remains && !isRemains(src.actor)) throw Error("该 NPC 已恢复体力。");
    if (partial) {
      await item.update({ "system.quantity": available - split });
      return;
    }
    if ((from === "bag" || src.remains) && item.type === "equipment") {
      if (dst.box && !cross) await unequipStoredItem(dst.box, item);
      else {
        const slot = Object.keys(src.actor.system.equipment ?? {}).find(k => src.actor.system.equipment[k] === item.id);
        if (slot) await src.actor.unequipFromGrid(Number(slot.slice(4)));
      }
    }
    await write(src, rest);
    removed = true;
    if (cross || merge) await src.actor.deleteEmbeddedDocuments("Item", merge ? [item.id] : originals);
  } catch (err) {
    if (removed && byUuid(src.actor, uuid)) await write(src, src.list);
    if (placed) await write(dst, dst.list);
    if (merged) await merge.update({ "system.quantity": oldQty });
    if (copies.length) await dst.actor.deleteEmbeddedDocuments("Item", copies);
    throw err;
  }
}

// 拆分与转移不同：原位置仍被占用，且新堆不能自动并回同名物品。
export const canSplit = item => ["material", "consumable", "equipment"].includes(item?.type)
  && Number.isInteger(item.system.quantity) && item.system.quantity > 1;

const splitting = new Set();
export async function splitStack(grid, uuid, quantity, save = list => write(grid, list)) {
  const item = byUuid(grid.actor, uuid);
  const entry = grid.list.find(p => p.uuid === uuid);
  if (!entry || !canSplit(item) || !Number.isInteger(quantity) || quantity < 1 || quantity >= item.system.quantity)
    throw Error("物品或数量已改变，拆分后两堆都至少保留一件。");
  const spot = fit(grid, grid.list, entry.w, entry.h, !!entry.rotated);
  if (!spot) throw Error("没有空位可以拆分。");
  if (splitting.has(grid.actor.uuid)) throw Error("正在拆分，请稍候。");
  splitting.add(grid.actor.uuid);
  const copies = [], before = item.system.quantity;
  let placed = false;
  try {
    const copy = await copyTree(item, grid.actor, quantity, copies, []);
    await save([...grid.list, { ...entry, ...spot, uuid: copy.uuid }]);
    placed = true;
    if (byUuid(grid.actor, uuid)?.system.quantity !== before) throw Error("数量已变更，请重新拆分。");
    await item.update({ "system.quantity": before - quantity });
  } catch (error) {
    try {
      if (placed) await save(grid.list);
    } finally {
      if (copies.length) await grid.actor.deleteEmbeddedDocuments("Item", copies);
    }
    throw error;
  } finally {
    splitting.delete(grid.actor.uuid);
  }
}
