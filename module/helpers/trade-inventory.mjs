// 只接受角色自身的背包根物品 ID。所有写入和递归容器副本均由主 GM 根据当前文档构造。
import { getBagItems, packBagGrid } from "./bag-grid.mjs";
import { autoPlace } from "./grid-layout.mjs";
import { campQuantity } from "./camp-inventory.mjs";
import { tradeSlot } from "./trade-position.mjs";
import { tradeAllowed } from "./trade-preview.mjs";

const SYSTEM = "limbusCompany_FVTT";
const amount = n => Number.isSafeInteger(n) && n >= 0;
const countOf = item => item.type !== "container" && item.system.stackable && !item.system.infinite && !item.system.reusable ? campQuantity(item) : 1;
const itemsOf = actor => getBagItems(actor).filter(tradeAllowed);
const plain = v => JSON.parse(JSON.stringify(v));

function ensure(ok, text) {
  if (!ok) throw Error(text);
}

export function tradeItem(item) {
  const {capacity, rarity} = item.system;
  return {
    id:item.id, name:item.name, type:item.type, img:item.img || "icons/svg/item-bag.svg",
    w:Math.max(1, capacity?.w ?? 1), h:Math.max(1, capacity?.h ?? 1),
    tier:Math.max(1,["","common","fine","epic","artistic","mythic"].indexOf(rarity)),
  };
}

// 将装备栏和背包投影给本机，不把整个背包发给另一位玩家。
export function tradeInventory(actor, state, side) {
  const stock = Object.create(null), goods = Object.create(null);
  const reserved = new Map(state.stage === "draft" ? state.layout[side].map(p => [p.id,p.count]) : []);
  const roots = itemsOf(actor);
  for (const item of roots) {
    goods[item.id] = tradeItem(item);
    stock[item.id] = countOf(item);
  }
  const available = id => (stock[id] ?? 0) - (reserved.get(id) ?? 0);
  const worn = Array.from({length:9}, (_,i) => {
    const id = actor.system.equipment?.["slot"+i];
    return available(id) > 0 ? id : null;
  });
  const bag = roots.filter(item => available(item.id) > 0 && !worn.includes(item.id));
  const { tiles } = packBagGrid(bag,5,8,actor.system.bagLayout);
  const layout = tiles.map(({id,x,y,w,h,rotated}) => ({id,x,y,w,h,rotated,count:available(id)}));
  return {goods, stock, worn, layout, eyes:actor.system.currency};
}

function snapshot(actor, root, count) {
  const docs = [], seen = new Set();
  const checkInline = raw => {
    ensure(tradeAllowed(raw), "容器含有不能交易的物品。");
    if (raw.type === "container") for (const child of raw.system.contents ?? []) {
      ensure(!child.uuid && child.itemData, "容器内有失效的引用。");
      checkInline(child.itemData);
    }
  };
  const visit = item => {
    ensure(item && tradeAllowed(item) && !seen.has(item.id), "容器中有失效、重复或不可交易的物品。");
    seen.add(item.id);
    const data = item.toObject();
    if (item.type === "container") for (const entry of data.system.contents ?? []) {
      if (!entry.uuid && entry.itemData) { checkInline(entry.itemData); continue; }
      const child = actor.items.get(entry.uuid?.split(".").pop());
      ensure(child && child.uuid === entry.uuid && !entry.itemData, "容器内有失效的物品。");
      visit(child);
    }
    docs.push(data);
  };
  ensure(itemsOf(actor).some(item => item.id === root?.id), "物品已不在背包，请移出后重新放入。");
  const stock = countOf(root);
  ensure(amount(stock) && amount(count) && count > 0 && count <= stock, "物品数量已变化，请重新放入。");
  visit(root);
  for (const box of actor.items) {
    if (box.type !== "container" || seen.has(box.id)) continue;
    for (const p of box.system.contents ?? [])
      ensure(!seen.has(p.uuid?.split(".").pop()), "多个容器引用了同一物品，无法交易。");
  }
  return {docs, stock};
}

// 保留格子位置。草稿中的完整快照仅存在 GM 内存中，确认时重新比对属性、数量和容器内容。
export function editOffer(draft, actor, side, id, count, target) {
  const state = draft.state;
  ensure(amount(count), "数量或金额必须为非负整数。");
  if (id === null) {
    ensure(count <= actor.system.currency, "持有的眼不足。");
    state.eyes[side] = count;
  } else {
    const tiles = state.layout[side], previous = tiles.find(tile => tile.id === id);
    const others = tiles.filter(tile => tile.id !== id);
    if (!count) {
      ensure(previous, "交易栏内没有这件物品。");
      state.layout[side] = others;
      draft.snapshots[side].delete(id);
    } else {
      const item = actor.items.get(id);
      const snapshotData = snapshot(actor,item,count);
      const meta = tradeItem(item);
      // 仅缩放超出交易栏边界的展示格，接收时仍按真实容量检查背包。
      let pos;
      if (target != null) pos = tradeSlot(others,meta,target);
      else if (previous && previous.meta.w === meta.w && previous.meta.h === meta.h) pos = previous;
      else pos = autoPlace(others,Math.min(5,meta.w),Math.min(6,meta.h),5,6);
      ensure(pos, "物品放不下，请腾出交易栏空间。");
      state.layout[side] = [...others, {...pos, id, count, meta}];
      draft.snapshots[side].set(id, JSON.stringify(snapshotData));
    }
  }
  state.version++;
  state.accepted = [false,false];
}

export const hasTradeContent = (state,i) => state.eyes[i] > 0 || state.layout[i].length > 0;

export function prepareExchange(draft, actors) {
  const {state, snapshots} = draft;
  ensure(hasTradeContent(state,0) || hasTradeContent(state,1), "请先放入物品或眼。");
  const operations = [], patches = [], bundles = [[],[]];
  for (const [i,actor] of actors.entries()) {
    const cash = actor.system.currency - state.eyes[i];
    ensure(amount(cash), "有一方的眼不足，请调整后重试。");
    const patch = {_id:actor.id};
    if (state.eyes[i]) patch["system.currency"] = cash;
    const removed = new Set(), changes = [];
    for (const tile of state.layout[i]) {
      const {id,count} = tile;
      const src = snapshot(actor,actor.items.get(id),count);
      ensure(JSON.stringify(src) === snapshots[i].get(id), "交易物品已发生变化，请移出后重新放入。");
      if (count < src.stock) {
        changes.push({_id:id,"system.quantity":src.stock-count});
        src.docs.at(-1).system.quantity = count;
      } else {
        for (const data of src.docs) {
          ensure(!removed.has(data._id), "同一物品不能重复转交。");
          removed.add(data._id);
        }
      }
      bundles[1-i].push({id,docs:src.docs});
    }
    if (changes.length) operations.push({action:"update",documentName:"Item",parent:actor,updates:changes});
    if (removed.size) {
      const layout = actor.system.bagLayout ?? [];
      if (layout.some(p => removed.has(p.itemId)))
        patch["system.bagLayout"] = plain(layout.filter(p => !removed.has(p.itemId)));
      let refund = 0;
      for (const [slot,id] of Object.entries(actor.system.equipment ?? {})) {
        if (!removed.has(id)) continue;
        patch["system.equipment."+slot] = null;
        refund += actor.items.get(id).getStellarCost?.() ?? 0;
      }
      if (refund) patch["system.stellarMotes.value"] = actor.checkStellarCost(null, refund).current;
      operations.push({action:"delete",documentName:"Item",parent:actor,ids:[...removed]});
    }
    if (Object.keys(patch).length > 1) patches.push(patch);
  }
  if (patches.length) operations.unshift({action:"update",documentName:"Actor",updates:patches});
  const incoming = plain(state);
  incoming.stage = "claim";
  incoming.version++;
  incoming.layout.reverse();
  incoming.eyes.reverse();
  incoming.accepted = [true,true];
  return {operations, entry:{state:incoming,bundles}};
}

// 领取时重新分配嵌入 ID，容器里指向旧角色的 UUID 也一并替换。
export function prepareClaim(original, actor, side, key, randomID) {
  const entry = plain(original), {state,bundles} = entry;
  ensure(state.stage === "claim" && state.actors[side] === actor.id, "无法领取他人的物品。");
  const all = key === "all", cash = all || key === "eyes";
  const selected = bundles[side].filter(b => all || b.id === key);
  const operations = [], docs = [], ids = new Set();
  if (cash && state.eyes[side]) {
    const value = actor.system.currency + state.eyes[side];
    ensure(amount(value), "金额超出范围。");
    operations.push({action:"update",documentName:"Actor",updates:[{_id:actor.id,"system.currency":value}]});
    state.eyes[side] = 0;
  }
  for (const bundle of selected) {
    const map = new Map();
    for (const item of bundle.docs) {
      const id = randomID();
      ensure(!actor.items.has(id) && !ids.has(id) && tradeAllowed(item), "目标物品编号冲突或类型无效。");
      ids.add(id);
      map.set(item._id,id);
    }
    for (const item of bundle.docs) {
      item._id = map.get(item._id);
      if (item.flags?.[SYSTEM]) delete item.flags[SYSTEM].campPinned;
      if (item.type === "container") for (const link of item.system.contents ?? []) {
        if (!link.uuid && link.itemData) continue;
        const child = map.get(link.uuid?.split(".").pop());
        ensure(child, "容器记录损坏，请联系 GM。");
        link.uuid = actor.uuid + ".Item." + child;
      }
      docs.push(item);
    }
  }
  if (docs.length) {
    const roots = selected.map(b => b.docs.at(-1));
    const bag = getBagItems(actor);
    const allItems = [...bag, ...roots.map(doc => ({...doc,id:doc._id}))];
    ensure(packBagGrid(allItems,5,8,actor.system.bagLayout).tiles.length === allItems.length,
      "背包放不下，请先整理或分批取走。");
    operations.push({action:"create",documentName:"Item",parent:actor,data:docs,keepId:true});
    const left = item => !all && item.id !== key;
    bundles[side] = bundles[side].filter(left);
    state.layout[side] = state.layout[side].filter(left);
  }
  ensure(operations.length, "该物品或眼已经取走。");
  if (!hasTradeContent(state,0) && !hasTradeContent(state,1)) state.stage = "done";
  return {operations,entry};
}
