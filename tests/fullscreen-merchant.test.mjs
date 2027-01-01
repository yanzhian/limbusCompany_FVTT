import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { merchantGrid, restockItem, settleQuote } from "../module/helpers/merchant-inventory.mjs";
import { ensureMerchantStyles } from "../module/sheets/fullscreen-styles.mjs";
import { canPlace } from "../module/helpers/grid-layout.mjs";

globalThis.Application = globalThis.ItemSheet = globalThis.Item = class {};
globalThis.foundry = { abstract: { TypeDataModel: class {} } };
globalThis.ActorSheet = class {
  async close(options) {
    this.closed = options;
    this.rendered = false;
  }
};
const { LimbusMerchantSheet: prices } = await import("../module/sheets/merchant-sheet.mjs");
const { LimbusFullscreenMerchantSheet: Shop } = await import("../module/sheets/fullscreen-merchant.mjs");
const { LimbusFullscreenLootSheet: Loot } = await import("../module/sheets/fullscreen-loot.mjs");

class Docs extends Map {
  get contents() {
    return [...this.values()];
  }
  [Symbol.iterator]() {
    return this.values();
  }
}
function update(data) {
  for (const [path, value] of Object.entries(data)) {
    const keys = path.split(".");
    const key = keys.pop();
    keys.reduce((doc, k) => doc[k], this)[key] = value;
  }
}
function actor(type) {
  let serial = 0;
  const items = new Docs();
  const doc = {
    id: type,
    uuid: "Actor." + type,
    type,
    items,
    isOwner: true,
    getFlag() {},
    testUserPermission: () => true,
    update: async function (patch) {
      update.call(this, patch);
    },
    system: {
      sale: { enabled: true, rate: 8 },
      shelfSize: { width: 5, height: 8 },
      shelfContents: [],
      merchantCurrency: 300,
      currency: 200,
      bagLayout: [],
      equipment: {},
      stellarMotes: { value: 24 },
      hp: { value: 9, max: 18 },
      xp: { value: 0, next: 33 },
      sanity: { value: 10 },
    },
    checkStellarCost: (_, refund = 0) => ({ current: 24 + refund, max: 35 }),
    add(data = {}) {
      const id = data._id ?? "it" + ++serial;
      const item = {
        id,
        uuid: "Actor." + type + ".Item." + id,
        parent: doc,
        name: "绷带",
        type: "consumable",
        getFlag() {},
        ...data,
        system: { capacity: { w: 1, h: 1 }, quantity: 3, cost: 50, stackable: true, ...data.system },
        getStellarCost: () => 3,
        update: async function (values) {
          update.call(this, values);
        },
        toObject() {
          return structuredClone({ system: this.system, name: this.name, type: this.type });
        },
      };
      items.set(id, item);
      return item;
    },
    async createEmbeddedDocuments(_, entries) {
      return entries.map((i) => this.add(i));
    },
    async deleteEmbeddedDocuments(_, ids) {
      for (const id of ids) items.delete(id);
    },
  };
  return doc;
}
function market() {
  const shop = actor("merchant"),
    player = actor("character");
  const goods = shop.add();
  const row = { uuid: goods.uuid, price: 50, x: 0, y: 7, w: 1, h: 1, rotated: false };
  shop.system.shelfContents.push(row);
  const buy = {
    type: "merchantBuy",
    qty: 2,
    itemUuid: goods.uuid,
    unit: 40,
    merchantId: shop.id,
    charId: player.id,
    userId: "pl",
  };
  return { shop, player, goods, buy };
}

test("全屏商人为可选模板，预载与两条 CSS 加载路径可用", async () => {
  const file = (name) => readFileSync(new URL("../" + name, import.meta.url), "utf8");
  const main = file("module/limbusCompany_FVTT.mjs");
  assert.match(main, /LimbusMerchantSheet, \{\s*types:\s*\["merchant"\],\s*makeDefault: true/);
  assert.match(main, /LimbusFullscreenMerchantSheet, \{\s*types:\s*\["merchant"\],\s*makeDefault: false/);
  assert.match(main, /templates\/actor\/fullscreen-merchant.hbs/);
  assert.equal(JSON.parse(file("lang/zh-CN.json")).LIMBUSCOMPANY.Sheet.MerchantFullscreen, "边狱巴士 · 全屏商人");
  assert.ok(JSON.parse(file("system.json")).styles.includes("styles/fullscreen-merchant.css"));
  assert.match(file("templates/actor/fullscreen-merchant.hbs"), /data-ui="deal" disabled>成交</);
  const links = [],
    doc = { styleSheets: [], head: { append: (e) => links.push(e) }, createElement: () => ({}) };
  const load = ensureMerchantStyles(doc);
  assert.match(links[0].href, /fullscreen-merchant.css$/);
  links[0].onload();
  await load;
  doc.styleSheets.push({ href: links[0].href + "?version=2" });
  await ensureMerchantStyles(doc);
  assert.equal(links.length, 1);
});

test("旧货架预览为 12×5，不写原坐标；补货优先落点，撞格时自动放置", async () => {
  const { shop } = market();
  const before = structuredClone(shop.system);
  const grid = merchantGrid(shop);
  assert.deepEqual([grid.cols, grid.rows], [12, 5]);
  assert.deepEqual(shop.system, before);
  assert.equal(grid.list[0].y, 0);
  const source = actor("character").add();
  await restockItem(shop, source, { x: 11, y: 4 });
  await restockItem(shop, source, { x: 11, y: 4 });
  assert.deepEqual(shop.system.shelfSize, { width: 12, height: 5 });
  const list = shop.system.shelfContents;
  assert.equal(list[1].x, 11);
  assert.equal(list[1].y, 4);
  assert.equal(list[1].price, 50);
  assert.notEqual(list[1].uuid, source.uuid);
  for (const [i, p] of list.entries()) assert.ok(canPlace(list, p.x, p.y, p.w, p.h, 12, 5, { excludeIdx: i }));
});

test("分堆按折扣成交并落入指定格，重复请求和改价不扣款", async () => {
  const { shop, player, goods, buy } = market();
  buy.dropAt = { x: 4, y: 7 };
  await settleQuote(shop, player, buy, prices);
  assert.deepEqual([player.system.currency, shop.system.merchantCurrency, goods.system.quantity], [120, 380, 1]);
  assert.deepEqual(player.system.bagLayout, [{ itemId: "it1", x: 4, y: 7, rotated: false }]);
  await assert.rejects(settleQuote(shop, player, buy, prices), /库存/);
  shop.system.shelfContents[0].price = 90;
  await assert.rejects(settleQuote(shop, player, { ...buy, qty: 1 }, prices), /价格/);
  assert.equal(player.system.currency, 120);
  assert.equal(player.items.size, 1);
});

test("PL 交易按 UUID 结算，同一货架排队只发一件，拒绝越权请求", async () => {
  const { shop, player, buy } = market();
  const gm = { id: "gm", isGM: true },
    pl = { id: "pl", isGM: false };
  globalThis.game = {
    actors: new Map([
      [shop.id, shop],
      [player.id, player],
    ]),
    user: gm,
    users: { activeGM: gm, get: () => pl },
  };
  const fail = prices._fail,
    chat = prices._scheduleTradeMsg;
  const errors = [];
  prices._fail = (_, text) => errors.push(text);
  prices._scheduleTradeMsg = () => {};
  globalThis.foundry.utils = { escapeHTML: String };
  try {
    player.testUserPermission = () => false;
    await prices.handleSocketMsg(buy);
    assert.equal(player.items.size, 0);
    player.testUserPermission = () => true;
    const another = shop.add();
    shop.system.shelfContents.unshift({ uuid: another.uuid, x: 2, y: 0, w: 1, h: 1, price: 50 });
    const run = () => prices.handleSocketMsg({ ...buy, qty: 3 });
    await Promise.all([run(), run()]);
    assert.equal(player.items.size, 1);
    assert.equal(shop.items.size, 1);
    assert.equal(shop.system.shelfContents[0].uuid, another.uuid);
    assert.equal(player.system.currency, 80);
    assert.equal(errors.length, 1);
  } finally {
    prices._fail = fail;
    prices._scheduleTradeMsg = chat;
  }
});

test("出售装备清空装备位并退星光，购买容器重写内部物品 UUID", async () => {
  const { shop, player } = market();
  const coat = player.add({ type: "equipment", system: { stackable: false } });
  player.system.equipment.slot2 = coat.id;
  await settleQuote(shop, player, { type: "merchantSell", itemUuid: coat.uuid, qty: 1, unit: 50 }, prices);
  assert.equal(player.system.equipment.slot2, null);
  assert.equal(player.system.stellarMotes.value, 27);
  assert.equal(player.system.currency, 250);
  const child = shop.add();
  let copyId = 0;
  foundry.utils = { ...foundry.utils, randomID: () => "copy" + ++copyId };
  const box = shop.add({ type: "container", system: { stackable: false, contents: [{ uuid: child.uuid }] } });
  shop.system.shelfContents.push({ uuid: box.uuid, x: 3, y: 0, w: 1, h: 1, price: 50 });
  await settleQuote(shop, player, { type: "merchantBuy", itemUuid: box.uuid, qty: 1, unit: 40 }, prices);
  assert.equal(player.items.size, 2);
  const copy = player.items.contents.find((i) => i.type === "container");
  const inner = player.items.contents.find((i) => i.type !== "container");
  assert.equal(copy.system.contents[0].uuid, inner.uuid);
  assert.ok(!shop.items.has(child.id));
});

test("打烊或写入失败时不会扣钱或遗留复制品", async () => {
  const { shop, player, goods, buy } = market();
  shop.system.closed = true;
  await assert.rejects(settleQuote(shop, player, buy, prices), /打烊/);
  shop.system.closed = false;
  shop.update = async () => {
    throw Error("写入失败");
  };
  await assert.rejects(settleQuote(shop, player, buy, prices), /写入失败/);
  assert.equal(player.items.size, 0);
  assert.equal(player.system.currency, 200);
  assert.equal(player.system.bagLayout.length, 0);
  assert.equal(goods.system.quantity, 3);
});

for (const [label, Sheet, type] of [
  ["商人", Shop, "merchant"],
  ["战利品", Loot, "loot"],
]) {
  test(label + "玩家栏兼容空背景、失效引用和缺少系统数据的背景", async (t) => {
    const player = actor("character");
    const sheet = new Sheet();
    sheet.actor = actor(type);
    if (type === "loot") Object.assign(sheet.actor.system, { gridSize: { width: 12, height: 5 }, lootContents: [] });
    globalThis.game = { actors: [player], user: { isGM: false, character: player } };
    globalThis.CONFIG = { LIMBUSCOMPANY: { RARITY_LABELS: {} } };
    const lookups = [];
    globalThis.fromUuid = async (uuid) => {
      lookups.push(uuid);
      if (uuid === "Item.denied") throw Error("无法读取背景");
      if (uuid === "Item.partial") return { name: "背景名称" };
      if (uuid === "Item.blank") return { name: "背景名称", system: { subtitle: "  " } };
      if (uuid === "Item.valid") return { name: "背景名称", system: { subtitle: "  背景副标题  " } };
      return null;
    };
    t.after(() => { delete globalThis.fromUuid; });

    // 新建角色和移除背景后的默认值都是空字符串。
    player.system.background = { uuid: "" };
    const ctx = await sheet.getData();
    assert.equal(ctx.origin, "");
    assert.equal(ctx.bag.cells.length, 40);
    assert.equal(ctx.slots.length, 9);
    assert.deepEqual(lookups, []);
    for (const [uuid, expected] of [
      ["Item.valid", "背景副标题"],
      ["Item.blank", "背景名称"],
      ["Item.partial", "背景名称"],
      ["Item.missing", ""],
      ["Item.denied", ""],
    ]) {
      player.system.background.uuid = uuid;
      assert.equal((await sheet.getData()).origin, expected);
    }
    player.system.background.uuid = "Item.valid";
    player.hasSanity = false;
    lookups.length = 0;
    assert.equal((await sheet.getData()).origin, "");
    assert.deepEqual(lookups, []);
  });
}

test("商人模板独立维护 GM 补货状态，PL 看得到背包，关闭清理窗口与镜头", async () => {
  const { shop, player } = market();
  const gm = new Shop(),
    pl = new Shop();
  globalThis.game = { actors: { filter: () => [player] }, user: { isGM: true, character: player } };
  globalThis.CONFIG = { LIMBUSCOMPANY: { RARITY_LABELS: {} } };
  gm.actor = pl.actor = shop;
  gm._view.restocking = true;
  assert.equal((await gm.getData()).bag, undefined);
  game.user.isGM = false;
  const ctx = await pl.getData();
  assert.equal(ctx.bag.cells.length, 40);
  assert.equal(ctx.shop.cells.length, 60);
  assert.equal(ctx.restocking, false);
  assert.equal(gm._view.restocking, true);
  let pan;
  globalThis.canvas = {
    ready: true,
    scene: { id: "world" },
    animatePan: (opts) => {
      pan = opts;
    },
  };
  gm._camera = { sceneId: "world", before: { x: 22, y: 4, scale: 0.5 } };
  const host = {
    classList: { remove() {} },
    style: {},
    isConnected: true,
    remove() {
      this.isConnected = false;
    },
  };
  gm._root = { closest: () => host, querySelectorAll: () => [] };
  await gm.close();
  assert.equal(host.isConnected, false);
  assert.equal(gm._view.restocking, false);
  assert.equal(gm.closed.submit, false);
  assert.equal(pan.x, 22);
  assert.equal(pan.scale, 0.5);
});

test("同一件物品连续挪位立即移动图块，背包按顺序写入最终位置", async () => {
  const { shop, player } = market();
  const item = player.add();
  const sheet = new Shop();
  sheet.actor = shop;
  globalThis.game = { actors: { filter: () => [player] }, user: { isGM: false, character: player } };
  globalThis.CONFIG = { LIMBUSCOMPANY: { RARITY_LABELS: {} } };
  await sheet.getData();
  const tile = { dataset: { itemUuid: item.uuid }, style: {} };
  sheet._grids.bag.node = { querySelector: () => tile };
  sheet._move("bag", item.uuid, { x: 2, y: 6, rotated: false });
  assert.equal(tile.style.gridColumn, "3 / span 1");
  assert.equal(player.system.bagLayout.length, 0);
  sheet._move("bag", item.uuid, { x: 3, y: 7, rotated: false });
  assert.equal(tile.style.gridRow, "8 / span 1");
  await sheet._bagMoves;
  assert.deepEqual(player.system.bagLayout, [{ itemId: item.id, x: 3, y: 7, rotated: false }]);
});

test("鼠标移开后忽略迟到的商人物品预览", async () => {
  const sheet = new Shop();
  const { goods } = market();
  globalThis.fromUuid = async () => goods;
  const event = { currentTarget: { dataset: { itemUuid: goods.uuid }, isConnected: true } };
  const loading = sheet._onTileHover(event);
  event.currentTarget = null;
  sheet._closeTitleCard();
  await loading;
  assert.equal(sheet._titleCard, null);
});

test("双击商人 Token、立绘和布局留白都关闭，控件、商品与确认窗不会误关", () => {
  const sheet = new Shop();
  let closed = 0;
  const scene = { matches: () => false };
  sheet.close = () => closed++;
  sheet._el = { scene };
  sheet._root = {};
  sheet._shopToken = { visible: true, center: { x: 50, y: 50 }, w: 80, h: 80 };
  const dbl = (target) =>
    sheet._onDoubleClick({ button: 0, target, clientX: 50, clientY: 50, preventDefault() {}, stopPropagation() {} });
  dbl(scene);
  sheet._shopToken = null;
  dbl(scene);
  dbl(sheet._root);
  assert.equal(closed, 3);
  dbl({ matches: () => false });
  sheet._quote = {};
  dbl(scene);
  assert.equal(closed, 3);
});

test("商人更多菜单的打折开关仅 GM 可用，只修改购买价", async () => {
  const { shop, goods } = market();
  const sheet = new Shop();
  sheet.actor = shop;
  let dialog;
  sheet._dialog = (title, content, save) => {
    dialog = { title, content, save };
  };
  globalThis.game = { user: { isGM: false } };
  await sheet._action("sale");
  assert.equal(dialog, undefined);
  game.user.isGM = true;
  await sheet._action("sale");
  assert.equal(dialog.title, "打折");
  const data = new Map([
    ["sale", "on"],
    ["rate", "7.5"],
  ]);
  await dialog.save(data);
  assert.equal(prices.buyPriceOf(shop, { price: 100 }), 75);
  assert.equal(prices.sellPriceOf(goods), 50);
  data.delete("sale");
  await dialog.save(data);
  assert.equal(prices.buyPriceOf(shop, { price: 100 }), 100);
  assert.equal(shop.system.sale.rate, 7.5);
});

test("GM 解锁后可以改店名与商人姓名，立绘左键打开 Tokenizer，Shift 或模组关闭时改用选图", async () => {
  const sheet = new Shop();
  const { shop } = market();
  sheet.actor = shop;
  shop.name = "商人";
  sheet.isEditable = true;
  const button = {
    setAttribute(key, value) {
      this[key] = value;
    },
  };
  const input = () => ({ focus() {}, select() {} });
  const fields = (sheet._el = {
    editLock: button,
    rename: input(),
    renameMerchant: input(),
    merchantName: { textContent: shop.name },
    shopName: { textContent: "商店" },
    editPortrait: { querySelector: () => ({}) },
  });
  let map = false;
  sheet._root = { classList: { contains: () => map } };
  let selected;
  const calls = [];
  const api = { tokenizeActor: (actor) => calls.push(actor) };
  globalThis.game = { user: { isGM: true }, modules: new Map([["vtta-tokenizer", { active: true, api }]]) };
  globalThis.FilePicker = class {
    constructor(options) {
      selected = options.callback;
    }
    render() {}
  };
  sheet._bindEdit();
  assert.equal(button["aria-pressed"], "true");
  await fields.editPortrait.onclick({});
  assert.equal(calls.length, 0);
  await button.onclick();
  assert.equal(button["aria-pressed"], "false");
  fields.rename.value = "烙印工坊";
  fields.rename.oninput();
  fields.renameMerchant.value = "薇拉";
  fields.renameMerchant.oninput();
  await fields.editPortrait.onclick({});
  assert.deepEqual(calls, [shop]);
  map = true;
  sheet._syncEdit();
  assert.ok(fields.editPortrait.hidden);
  await fields.editPortrait.onclick({});
  assert.equal(calls.length, 1);
  map = false;
  sheet._bindEdit();
  assert.equal(fields.rename.value, "烙印工坊");
  assert.equal(fields.renameMerchant.value, "薇拉");
  await fields.editPortrait.onclick({ shiftKey: true });
  await selected("portrait.webp");
  assert.equal(shop.img, "portrait.webp");
  selected = null;
  game.modules.clear();
  await fields.editPortrait.onclick({});
  assert.equal(typeof selected, "function");
  shop.flags = { limbusCompany_FVTT: {} };
  await button.onclick();
  assert.equal(shop.flags.limbusCompany_FVTT.shopName, "烙印工坊");
  assert.equal(shop.name, "薇拉");
  assert.equal(button["aria-pressed"], "true");
  await selected("late.webp");
  assert.equal(shop.img, "portrait.webp");
});

test("买卖数量可跳到最少或最多，改动立即重算余额并继续拦截资金不足", () => {
  for (const buy of [true,false]) {
    const {shop,player,goods} = market();
    const quote = {buy,unit:40,qty:1,max:8};
    const el = Object.fromEntries(["minQty","maxQty","minus","plus","confirm","total","reason","after"].map(id => [id,{}]));
    el.qty = {value:1,get valueAsNumber() { return Number(this.value); }};
    Shop.prototype._bindQuote.call({
      actor:shop, _el:el, _quote:quote, _root:{querySelector:()=>({})},
      _grids:{bag:{actor:player,key:"bag",cols:5,list:[]},shop:merchantGrid(shop)},
      _resolve:()=>({item:goods}),
    });
    assert.equal(el.minQty.disabled,true);
    assert.equal(el.confirm.disabled,false);
    el.maxQty.onclick();
    assert.equal(quote.qty,8);
    assert.equal(el.maxQty.disabled,true);
    assert.equal(el.total.textContent,"320");
    assert.equal(el.confirm.disabled,true);
    assert.equal(el.reason.textContent,buy ? "持有的眼不足" : "商人资金不足");
    el.minQty.onclick();
    assert.equal(quote.qty,1);
    assert.equal(el.after.textContent,buy ? "160" : "240");
    assert.equal(el.confirm.disabled,false);
    assert.equal(player.system.currency,200);
    assert.equal(shop.system.merchantCurrency,300);
  }
});
