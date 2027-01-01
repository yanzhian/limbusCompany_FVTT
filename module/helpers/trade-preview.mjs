// 离线交易只操作这里创建的样例账户，不接收 Actor、Item 或 Socket。
export const TRADE_TYPES = Object.freeze({
  equipment: "装备", consumable: "消耗品", material: "材料", container: "容器",
  skillbook: "技能书", recipebook: "配方表",
});

export function tradeAllowed(item) {
  return Object.hasOwn(TRADE_TYPES, item?.type);
}

// 用系统已有的物品图片和商店示例价格。价格、数量和背包均与世界数据隔离。
export const TRADE_GOODS = Object.fromEntries([
  ["dawn", "黎明风衣", "equipment", "equipment/黎明事务所-风衣", 1520, 4, 2, 3],
  ["pistol", "庄严哀悼", "equipment", "equipment/庄严哀悼·生", 1320, 4, 2, 2],
  ["blade", "次元刀", "equipment", "equipment/W公司-次元刀", 1400, 3, 4, 1],
  ["fire", "晨炎", "equipment", "equipment/烙印工坊-晨炎", 1680, 4, 4, 1],
  ["coat", "四协会长袍", "equipment", "equipment/四协会-长袍", 1260, 3, 2, 3],
  ["gun", "食指火铳", "equipment", "equipment/食指-火铳", 920, 2, 2, 2],
  ["knife", "四协会匕首", "equipment", "equipment/四协会-匕首", 640, 3, 2, 1],
  ["ear", "金苹果耳环", "equipment", "equipment/金苹果耳环", 720, 4],
  ["watch", "名牌腕表", "equipment", "material/名牌腕表", 260, 2],
  ["bag", "六协会背包", "container", "equipment/六协会-背包", 560, 3, 2, 2],
  ["case", "二协会背包", "container", "equipment/二协会-背包", 520, 2, 2, 2],
  ["guide", "剑术入门", "skillbook", "equipment/复仇账簿", 750, 3],
  ["recipe", "野战急救", "recipebook", "equipment/指令-纸条", 230, 2],
  ["med", "止血包", "consumable", "material/止血包", 90, 2],
  ["band", "绷带", "consumable", "material/绷带", 35, 1],
  ["heal", "紧急恢复针剂", "consumable", "material/紧急恢复针剂", 180, 3],
  ["pills", "止痛片", "consumable", "material/止痛片", 65, 2],
  ["water", "净水", "consumable", "material/净水", 20, 1],
  ["wire", "电线", "material", "material/电线", 30, 1],
  ["gear", "零件", "material", "material/零件", 43, 2],
  ["ammo", "弹药壳", "material", "material/弹药壳", 12, 1],
  ["battery", "电池", "material", "material/电池", 50, 2],
  ["powder", "火药", "material", "material/火药", 48, 1],
].map(([id, name, type, image, cost, tier, w = 1, h = 1]) =>
  [id, {id, name, type, image: image + ".webp", cost, tier, w, h}]));

export function sampleWallet(index) {
  return index % 2 ? {
    eyes: 3260,
    stock: {coat:1,gun:1,guide:1,watch:1,knife:1,med:3,fire:1,band:6,bag:1,heal:2,wire:4,recipe:1,water:3,gear:2,pills:5,powder:7,ammo:18},
  } : {
    eyes: 6400,
    stock: {dawn:1,pistol:1,recipe:1,ear:1,knife:1,heal:3,blade:1,guide:1,case:1,med:2,band:5,pills:3,ammo:12,wire:6,gear:4,water:3,battery:2,powder:4},
  };
}

const amount = n => Number.isSafeInteger(n) && n >= 0;
function check(ok, reason) {
  if (!ok) throw new Error(reason);
}

export class TradeTable {
  constructor(left, right) {
    check(left !== right, "请选择另一位交易对象");
    this.wallets = [left, right];
    this.offers = [new Map(), new Map()];
    this.gifts = [0, 0];
    this.accepted = [false, false];
    this.closed = false;
  }

  edit(side) {
    check(!this.closed && (side === 0 || side === 1), "交易已结束或操作方无效");
    this.accepted.fill(false);
  }

  // 同一物品在每方只有一条。数量变化时旧的报价作废。
  put(side, id, quantity) {
    check(tradeAllowed(TRADE_GOODS[id]), "该物品不能交易");
    check(amount(quantity) && quantity <= (this.wallets[side]?.stock[id] ?? 0), "数量超出持有范围");
    if (!this.closed && this.offers[side]?.get(id)?.quantity === quantity) return;
    this.edit(side);
    if (quantity === 0) this.offers[side].delete(id);
    else this.offers[side].set(id, {quantity, price:null});
  }

  quote(buyer, id, price) {
    const line = this.offers[1 - buyer]?.get(id);
    check(line && tradeAllowed(TRADE_GOODS[id]), "只能为对方放入的物品报价");
    check(amount(price) && amount(price * line.quantity), "请填写有效的非负整数单价");
    this.edit(buyer);
    line.price = price;
  }

  give(side, eyes) {
    check(amount(eyes) && eyes <= this.wallets[side]?.eyes, "额外给付不能超过持有的眼");
    this.edit(side);
    this.gifts[side] = eyes;
  }

  balance() {
    const pending = [0, 0];
    const pay = [...this.gifts];
    let problem = "";
    for (const [owner, items] of this.offers.entries()) {
      for (const [id, line] of items) {
        if (!tradeAllowed(TRADE_GOODS[id]) || !amount(line.quantity) || !line.quantity ||
          !(line.quantity <= this.wallets[owner].stock[id])) problem = "背包物品或数量已变化";
        if (line.price === null) pending[1 - owner]++;
        else if (!amount(line.price)) problem = "报价无效";
        else pay[1 - owner] += line.price * line.quantity;
      }
    }
    const delta = pay[1] - pay[0];
    const after = this.wallets.map((w,i) => w.eyes + (i ? -delta : delta));
    const empty = !this.offers.some(o => o.size) && !this.gifts.some(Boolean);
    if (empty) problem = "请先放入物品或眼";
    if (!pay.every(amount) || this.gifts.some((g,i) => !amount(g) || g > this.wallets[i].eyes))
      problem = "金额超出可用范围";
    if (!problem && !pending.some(Boolean) && !after.every(amount)) problem = "余额不足或金额过大";
    return {pending, pay, after, delta, problem, ready: !problem && !pending.some(Boolean)};
  }

  // 双方同意同一份报价后才一次性结算。先计算两份新库存，再一起替换，避免交换同类物品时覆盖。
  agree(side) {
    check(!this.closed && (side === 0 || side === 1), "交易已结束或操作方无效");
    const result = this.balance();
    check(result.ready, result.problem || "尚有物品未报价");
    this.accepted[side] = true;
    if (!this.accepted[1 - side]) return false;
    const next = this.wallets.map(w => ({...w.stock}));
    for (const [owner, items] of this.offers.entries()) {
      for (const [id, {quantity}] of items) {
        next[owner][id] -= quantity;
        if (!next[owner][id]) delete next[owner][id];
        next[1 - owner][id] = (next[1 - owner][id] ?? 0) + quantity;
      }
    }
    this.wallets.forEach((w,i) => { w.stock = next[i]; w.eyes = result.after[i]; });
    this.closed = true;
    return true;
  }

  cancel() {
    this.accepted.fill(false);
    this.closed = true;
  }
}
