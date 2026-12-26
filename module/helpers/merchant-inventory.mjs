import { autoPlace, canPlace } from "./grid-layout.mjs";
import { BAG_ITEM_TYPES } from "./bag-grid.mjs";
import { campGrid, copyTree } from "./camp-inventory.mjs";

export const itemAt = (actor, uuid) => {
  const doc = actor?.items.get(uuid?.split(".").pop());
  return doc?.uuid === uuid ? doc : null;
};

// 切换旧的 5×8 卡时只计算预览。保留能沿用的坐标，余下的向右补位；不在渲染时写文档。
export function merchantGrid(actor, height) {
  const { shelfSize: size, shelfContents } = actor.system;
  const cols = Math.max(12, size.width);
  let rows = height ?? (size.width === 5 && size.height === 8 ? 5 : Math.max(5, size.height));
  if (!Number.isInteger(rows) || rows < 5 || rows > 20) throw Error("货架行数应在 5 到 20 之间。");
  const list = shelfContents.filter((p) => itemAt(actor, p.uuid)).map((p) => ({ ...p }));
  const placed = [],
    overflow = [];
  for (const p of list) {
    (canPlace(placed, p.x, p.y, p.w, p.h, cols, rows) ? placed : overflow).push(p);
  }
  for (const p of overflow) {
    const spot = autoPlace(placed, p.w, p.h, cols, height ?? 20);
    if (!spot) throw Error("现有物品放不下，请增加货架行数。");
    rows = Math.max(rows, spot.y + spot.h);
    Object.assign(p, spot, { rotated: !!p.rotated !== spot.rotated });
    placed.push(p);
  }
  return { actor, key: "shop", cols, rows, list };
}

export const shelfUpdate = (grid) => ({
  "system.shelfSize": { width: grid.cols, height: grid.rows },
  "system.shelfContents": grid.list,
});
export const bagLayout = (list) =>
  list.map(({ uuid, x, y, rotated }) => ({ itemId: uuid.split(".").pop(), x, y, rotated: !!rotated }));

export function destination(grid, item, target) {
  const { cols, list } = grid;
  const rows = grid.key === "bag" ? 200 : grid.rows;
  const cap = item.system.capacity;
  const w = Math.max(1, cap?.w ?? 1),
    h = Math.max(1, cap?.h ?? 1);
  if (target && Number.isInteger(target.x) && Number.isInteger(target.y)) {
    const { x, y } = target,
      rotated = !!target.rotated;
    const [a, b] = rotated ? [h, w] : [w, h];
    if (canPlace(list, x, y, a, b, cols, rows)) return { x, y, w: a, h: b, rotated };
  }
  const spot = autoPlace(list, w, h, cols, rows);
  if (!spot) throw Error(grid.key === "bag" ? "背包放不下。" : "货架放不下，请先增加货架行数。");
  return spot;
}

export async function restockItem(merchant, item, at) {
  if (!BAG_ITEM_TYPES.includes(item.type)) throw Error("请拖入可以放进背包的物品。");
  const grid = merchantGrid(merchant);
  const spot = destination(grid, item, at);
  const created = [];
  try {
    const copy = await copyTree(item, merchant, null, created, []);
    grid.list.push({ ...spot, uuid: copy.uuid, price: item.system.cost ?? 0 });
    await merchant.update(shelfUpdate(grid));
  } catch (error) {
    if (created.length) await merchant.deleteEmbeddedDocuments("Item", created);
    throw error;
  }
}

// 在原版商人的 GM 队列内执行。只接收物品标识、数量、落点和待复核的报价。
export async function settleQuote(merchant, char, msg, prices) {
  const buy = msg.type === "merchantBuy";
  const src = buy ? merchant : char,
    dest = buy ? char : merchant;
  const { itemUuid, qty } = msg;
  const item = itemAt(src, itemUuid);
  const shop = merchantGrid(merchant),
    bag = campGrid(merchant, char, "bag");
  const from = buy ? shop : bag,
    to = buy ? bag : shop;
  const entry = from.list.find((p) => p.uuid === itemUuid);
  if (merchant.system.closed) throw Error("商店已打烊。");
  if (!item || !entry || !BAG_ITEM_TYPES.includes(item.type)) throw Error("物品已不在原处。");
  const stock = item.system.stackable ? item.system.quantity : 1;
  if (!Number.isSafeInteger(qty) || qty < 1 || qty > stock) throw Error("库存已变化，请重新选择数量。");
  const unit = buy ? prices.buyPriceOf(merchant, entry) : prices.sellPriceOf(item);
  if (unit !== msg.unit || !Number.isFinite(unit) || unit < 0 || (!buy && !unit))
    throw Error("价格已变化或无法交易。");
  const total = unit * qty;
  const cash = char.system.currency ?? 0,
    funds = merchant.system.merchantCurrency ?? 0;
  if (total > (buy ? cash : funds)) throw Error(buy ? "持有的眼不足。" : "商人资金不足。");
  const spot = destination(to, item, msg.dropAt);
  const copies = [],
    originals = [];
  const charPatch = { "system.currency": cash + (buy ? -total : total) };
  const restoreChar = { "system.currency": cash, "system.bagLayout": char.system.bagLayout.map((p) => ({ ...p })) };
  const restoreShop = {
    "system.merchantCurrency": funds,
    "system.shelfSize": { ...merchant.system.shelfSize },
    "system.shelfContents": merchant.system.shelfContents.map((p) => ({ ...p })),
  };
  const full = stock === qty;
  if (full) from.list = from.list.filter((p) => p.uuid !== itemUuid);
  if (!buy && full && item.type === "equipment") {
    const slot = Object.keys(char.system.equipment).find((s) => char.system.equipment[s] === item.id);
    if (slot) {
      charPatch["system.equipment." + slot] = null;
      charPatch["system.stellarMotes.value"] = char.checkStellarCost(null, item.getStellarCost()).current;
      restoreChar["system.equipment." + slot] = item.id;
      restoreChar["system.stellarMotes.value"] = char.system.stellarMotes.value;
    }
  }
  // 容器递归复制并改写子物品 UUID。最后才删除卖方原件，写入失败时撤回已经完成的步骤。
  const undo = [];
  try {
    const made = await copyTree(item, dest, item.system.stackable ? qty : null, copies, originals);
    to.list.push({ ...spot, uuid: made.uuid, price: unit });
    charPatch["system.bagLayout"] = bagLayout(bag.list);
    await char.update(charPatch);
    undo.push(() => char.update(restoreChar));
    await merchant.update({ ...shelfUpdate(shop), "system.merchantCurrency": funds + (buy ? total : -total) });
    undo.push(() => merchant.update(restoreShop));
    if (full) await src.deleteEmbeddedDocuments("Item", originals);
    else await item.update({ "system.quantity": stock - qty });
  } catch (error) {
    for (const revert of undo.reverse()) await revert().catch(console.error);
    if (copies.length) await dest.deleteEmbeddedDocuments("Item", copies);
    throw error;
  }
  return { name: item.name, img: item.img, unit };
}
