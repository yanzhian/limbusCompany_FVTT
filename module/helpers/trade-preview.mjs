import { tradeSlot } from "./trade-position.mjs";
import { autoPlace } from "./grid-layout.mjs";

// 离线交易只操作这里创建的样例账户，不接收 Actor、Item 或 Socket。
export const TRADE_TYPES = Object.freeze({
  equipment: "装备", consumable: "消耗品", material: "材料", container: "容器",
  skillbook: "技能书", recipebook: "配方表",
});

export function tradeAllowed(item) {
  return Object.hasOwn(TRADE_TYPES, item?.type);
}

// 所有背包、装备和余额均为示例。
export const TRADE_GOODS = Object.fromEntries([
  ["dawn", "黎明风衣", "equipment", "equipment/黎明事务所-风衣", 4, 2, 3],
  ["pistol", "庄严哀悼", "equipment", "equipment/庄严哀悼·生", 4, 2, 2],
  ["blade", "次元刀", "equipment", "equipment/W公司-次元刀", 3, 4, 1],
  ["fire", "晨炎", "equipment", "equipment/烙印工坊-晨炎", 4, 4, 1],
  ["coat", "四协会长袍", "equipment", "equipment/四协会-长袍", 3, 2, 3],
  ["gun", "食指火铳", "equipment", "equipment/食指-火铳", 2, 2, 2],
  ["knife", "四协会匕首", "equipment", "equipment/四协会-匕首", 3, 2, 1],
  ["ear", "金苹果耳环", "equipment", "equipment/金苹果耳环", 4],
  ["watch", "名牌腕表", "equipment", "material/名牌腕表", 2],
  ["bag", "六协会背包", "container", "equipment/六协会-背包", 3, 2, 2],
  ["case", "二协会背包", "container", "equipment/二协会-背包", 2, 2, 2],
  ["guide", "剑术入门", "skillbook", "equipment/复仇账簿", 3],
  ["recipe", "野战急救", "recipebook", "equipment/指令-纸条", 2],
  ["med", "止血包", "consumable", "material/止血包", 2],
  ["band", "绷带", "consumable", "material/绷带", 1],
  ["heal", "紧急恢复针剂", "consumable", "material/紧急恢复针剂", 3],
  ["pills", "止痛片", "consumable", "material/止痛片", 2],
  ["water", "净水", "consumable", "material/净水", 1],
  ["wire", "电线", "material", "material/电线", 1],
  ["gear", "零件", "material", "material/零件", 2],
  ["ammo", "弹药壳", "material", "material/弹药壳", 1],
  ["battery", "电池", "material", "material/电池", 2],
  ["powder", "火药", "material", "material/火药", 1],
].map(([id, name, type, image, tier, w = 1, h = 1]) =>
  [id, {id, name, type, image: image + ".webp", tier, w, h}]));

export function sampleWallet(index) {
  return index % 2 ? {
    eyes: 3260, equipped: ["gun"],
    stock: {coat:1,gun:1,guide:1,watch:1,knife:1,med:3,fire:1,band:6,bag:1,heal:2,wire:4,recipe:1,water:3,gear:2,pills:5,powder:7,ammo:18},
  } : {
    eyes: 26565, equipped: ["fire"],
    stock: {fire:1,dawn:1,pistol:1,recipe:1,ear:1,knife:1,heal:3,blade:1,guide:1,case:1,med:2,band:5,pills:3,ammo:12,wire:6,gear:4,water:3,battery:2,powder:4},
  };
}

function check(ok, reason) {
  if (!ok) throw new Error(reason);
}

const amount = n => Number.isSafeInteger(n) && n >= 0;
const isGear = id => TRADE_GOODS[id]?.type === "equipment";

// 交易栏限定 5 列 6 行。离线背包允许向下延伸，取走物品时不会因格子不够而丢失。
export function tradeGrid(items, rows = Infinity, previous = []) {
  // 重排会让原本能放下的长件在移出小件后无处可放。保留已有占位，只为新增项找空格。
  const placed = previous.filter(tile => items.has(tile.id))
    .map(tile => ({...tile, count:items.get(tile.id)}));
  for (const [id, count] of items) {
    const item = TRADE_GOODS[id];
    check(tradeAllowed(item) && amount(count) && count > 0, "物品或数量无效");
    if (placed.some(tile => tile.id === id)) continue;
    const pos = autoPlace(placed, item.w, item.h, 5, rows, {allowRotate:false});
    check(pos, "交易栏已满，请先移出一些物品");
    placed.push({...pos, id, count});
  }
  return placed;
}

export class TradeTable {
  constructor(left, right) {
    check(left !== right, "请选择另一位交易对象");
    this.wallets = [left, right];
    this.trays = [new Map(), new Map()];
    this.layout = [[], []];
    this.eyes = [0, 0];
    this.accepted = [false, false];
    this.stage = "draft";
  }

  checkSide(side, stage) {
    check(side === 0 || side === 1, "无效的操作方");
    check(this.stage === stage, "交易状态已改变");
  }

  // 确认前交易栏只占用持有数量。取消时无需补发，放入已装备物品也可以原样撤回。
  available(side, id) {
    const held = this.stage === "draft" ? this.trays[side].get(id) ?? 0 : 0;
    return (this.wallets[side].stock[id] ?? 0) - held;
  }

  worn(side) {
    return (this.wallets[side].equipped ?? []).filter(id => this.available(side, id) > 0);
  }

  bag(side) {
    const worn = this.worn(side);
    return new Map(Object.keys(this.wallets[side].stock).filter(id => tradeAllowed(TRADE_GOODS[id]))
      .map(id => [id, this.available(side, id) - Number(worn.includes(id))]).filter(([, n]) => n > 0));
  }

  toggleGear(side, id) {
    this.checkSide(side, "draft");
    check(isGear(id) && this.available(side,id) > 0, "无法操作这件装备");
    const gear = [...(this.wallets[side].equipped ?? [])];
    if (gear.includes(id)) gear.splice(gear.indexOf(id), 1);
    else {
      check(gear.length < 9, "请先卸下一件装备");
      gear.push(id);
    }
    this.wallets[side].equipped = gear;
  }

  put(side, id, count, target) {
    this.checkSide(side, "draft");
    check(tradeAllowed(TRADE_GOODS[id]), "该物品不能交易");
    check(amount(count) && count <= (this.wallets[side].stock[id] ?? 0), "数量超出持有范围");
    if (!target && count === (this.trays[side].get(id) ?? 0)) return;
    const changed = new Map(this.trays[side]);
    if (count) changed.set(id, count);
    else changed.delete(id);
    if (target && count) {
      const others = this.layout[side].filter(tile => tile.id !== id);
      const slot = tradeSlot(others,TRADE_GOODS[id],target);
      this.layout[side] = [...others,{...slot,id,count}];
    } else this.layout[side] = tradeGrid(changed, 6, this.layout[side]);
    this.trays[side] = changed;
    this.accepted.fill(false);
  }

  give(side, value) {
    this.checkSide(side, "draft");
    check(amount(value) && value <= this.wallets[side].eyes, "放入的眼不能超过持有金额");
    if (value === this.eyes[side]) return;
    this.eyes[side] = value;
    this.accepted.fill(false);
  }

  has(side) {
    return this.eyes[side] > 0 || this.trays[side].size > 0;
  }

  // 两边都确认后先扣出两份，再互换交易栏。此处不把收到的物品或眼放进背包。
  agree(side) {
    this.checkSide(side, "draft");
    check(this.has(0) || this.has(1), "请先放入物品或眼");
    if (this.accepted[side]) return false;
    const next = this.wallets.map((wallet,i) => {
      const stock = {...wallet.stock};
      const eyes = wallet.eyes - this.eyes[i];
      check(amount(eyes), "持有的眼不足");
      for (const [id, n] of this.trays[i]) {
        check(tradeAllowed(TRADE_GOODS[id]) && amount(stock[id] - n), "背包数量已变化");
        stock[id] -= n;
        if (!stock[id]) delete stock[id];
      }
      return {stock, eyes, equipped:this.worn(i)};
    });
    this.accepted[side] = true;
    if (!this.accepted[1-side]) return false;
    this.wallets.forEach((wallet,i) => Object.assign(wallet, next[i]));
    this.trays.reverse();
    this.layout.reverse();
    this.eyes.reverse();
    this.stage = "claim";
    return true;
  }

  withdraw(side) {
    this.checkSide(side, "draft");
    this.accepted[side] = false;
  }

  // 操作方只能从自己的新交易栏领取，可单独领眼、整组物品或全部。
  take(side, key = "all") {
    this.checkSide(side, "claim");
    const tray = this.trays[side];
    const all = key === "all";
    const cash = all || key === "eyes";
    check(all ? this.has(side) : cash ? this.eyes[side] > 0 : tray.has(key), "没有可取走的内容");
    const wallet = this.wallets[side];
    const stock = {...wallet.stock};
    const eyes = wallet.eyes + (cash ? this.eyes[side] : 0);
    check(amount(eyes), "金额超出范围");
    const items = all ? [...tray] : cash ? [] : [[key, tray.get(key)]];
    for (const [id, n] of items) {
      stock[id] = (stock[id] ?? 0) + n;
      check(amount(stock[id]), "数量超出范围");
    }
    Object.assign(wallet, {stock, eyes});
    if (cash) this.eyes[side] = 0;
    for (const [id] of items) tray.delete(id);
    this.layout[side] = this.layout[side].filter(tile => tray.has(tile.id));
    if (!this.has(0) && !this.has(1)) this.stage = "done";
  }

  cancel() {
    check(this.stage === "draft", "已经交换，请取走交易栏内容");
    this.accepted.fill(false);
    this.trays.forEach(t => t.clear());
    this.layout = [[], []];
    this.eyes.fill(0);
    this.stage = "cancelled";
  }
}
