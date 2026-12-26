import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { campGrid, inventoryAction, sortedLayout } from "../module/helpers/camp-inventory.mjs";
import { marks, tileFrame, tileArt } from "../module/sheets/camp-art.mjs";
import { ensureCampStyles, ensureFullscreenStyles } from "../module/sheets/fullscreen-styles.mjs";

const file = name => readFileSync(new URL("../" + name, import.meta.url), "utf8");
test("营地原版仍为默认，独立模板已注册、翻译、预载并列入样式清单", () => {
  const main = file("module/limbusCompany_FVTT.mjs");
  assert.match(main, /LimbusCampSheet, \{\s*types:\s*\["camp"\],\s*makeDefault: true,\s*label:\s*"LIMBUSCOMPANY.Sheet.Camp"/);
  assert.match(main, /LimbusFullscreenCampSheet, \{\s*types:\s*\["camp"\],\s*makeDefault: false,\s*label:\s*"LIMBUSCOMPANY.Sheet.CampFullscreen"/);
  assert.ok(main.includes("templates/actor/fullscreen-camp.hbs"));
  assert.match(JSON.parse(file("lang/zh-CN.json")).LIMBUSCOMPANY.Sheet.CampFullscreen, /全屏营地/);
  assert.ok(JSON.parse(file("system.json")).styles.includes("styles/fullscreen-camp.css"));
  assert.match(file("styles/fullscreen-camp.css"), /lc-camp-window > .window-content\{[^}]*height:100%/);
});

test("全屏营地与角色卡分别等待各自的 CSS，旧清单补载一次，失败后可重试", async () => {
  const links = [];
  const doc = { styleSheets: [], head: { append: l => links.push(l) }, createElement: () => ({ remove() {} }) };
  const first = ensureCampStyles(doc);
  const second = ensureCampStyles(doc);
  const other = ensureFullscreenStyles(doc);
  assert.equal(links.length, 2);
  assert.match(links[0].href, /styles\/fullscreen-camp.css$/);
  links[1].onload();
  await other;
  links[0].onerror();
  await assert.rejects(first, /fullscreen-camp/);
  await assert.rejects(second, /fullscreen-camp/);
  const retry = ensureCampStyles(doc);
  links[2].onload();
  await retry;
  doc.styleSheets.push({ href: links[2].href + "?v=123" });
  await ensureCampStyles(doc);
  assert.equal(links.length, 3);
});

test("稀有度罗马数字、直角框、横放和竖放图标使用相同的绘制规则", () => {
  for (const [i, roman] of ["I", "II", "III", "IV", "V"].entries())
    assert.ok(marks(i + 1).includes(">" + roman + "<"));
  assert.equal(marks(0), "");
  assert.equal(tileFrame(1, 3).match(/<rect/g).length, 4);
  const path = encodeURI("systems/limbusCompany_FVTT/assets/equipment/箭矢-死箭袋.webp");
  const a = tileArt(path, 3, 1, false), b = tileArt(path, 1, 3, true);
  assert.equal(a.iw, b.ih);
  assert.equal(b.angle - a.angle, 90);
  assert.equal(tileArt("user/custom.png", 3, 1, false).angle, 0);
});

let nextId = 0;
const randomID = () => "copy" + ++nextId;
globalThis.foundry = { utils: { randomID } };

function fixture() {
  let seq = 0;
  class Items extends Map {
    get contents() { return [...this.values()]; }
    find(fn) { return this.contents.find(fn); }
    [Symbol.iterator]() { return this.values(); }
  }
  const actor = type => ({
    type, id: type, uuid: "Actor." + type, items: new Items(),
    system: { warehouseSize: { width: 5, height: 4 }, warehouseContents: [], bagLayout: [] },
    async update(data) { for (const [k, v] of Object.entries(data)) this.system[k.split(".")[1]] = v; },
    async createEmbeddedDocuments(_, docs, opts) { return docs.map(d => add(this, d.name, d.type, d.system, opts?.keepId ? d._id : undefined)); },
    async updateEmbeddedDocuments(_, docs) {
      for (const { _id, ...data } of docs) await this.items.get(_id).update(data);
    },
    async deleteEmbeddedDocuments(_, ids) { for (const id of ids) this.items.delete(id); },
  });
  const add = (parent, name, type = "material", system = {}, id = String(++seq)) => {
    const uuid = "Actor." + parent.id + ".Item." + id;
    const doc = { parent, name, id, type, uuid, system: { capacity: { w: 1, h: 1 }, stackable: type === "material",
      quantity: 1, contents: [], gridSize: { width: 3, height: 2 }, ...system },
      getFlag() { return this.pin; }, async setFlag(s, k, v) { this.pin = v; },
      toObject() { return structuredClone({ name, type, system: this.system }); },
      update: parent.update };
    parent.items.set(id, doc);
    return doc;
  };
  const camp = actor("camp"), char = actor("character");
  const act = msg => inventoryAction(camp, char, { action: "move", userId: "pl", from: "wh", ...msg });
  const at = (item, x, y) => ({ uuid: item.uuid, x, y, w: 1, h: 1, rotated: false });
  return { camp, char, act, add, at };
}

test("锁定完整占格及旋转方向，整理不改原数组，过期布局不可撤销", async () => {
  const { camp, char, act, add, at } = fixture();
  const a = add(camp, "长剑"), b = add(camp, "材料");
  const anchor = { ...at(a, 0, 0), rotated: true, h: 3 };
  const was = camp.system.warehouseContents = [anchor, at(b, 4, 3)];
  await act({ action: "pin", uuid: a.uuid });
  const sorted = sortedLayout(campGrid(camp, char, "wh"));
  assert.deepEqual(sorted, [anchor, at(b, 1, 0)]);
  assert.equal(was[1].x, 4);
  await act({ action: "sort" });
  await act({ action: "undo" });
  assert.deepEqual(camp.system.warehouseContents, was);
  await act({ action: "sort" });
  camp.system.warehouseContents.pop();
  await assert.rejects(act({ action: "undo" }), /布局/);
});

test("装备区整理只改当前容器，避开禁用格及锁定物品", async () => {
  const { char, add, at } = fixture();
  const locked = add(char, "止痛片");
  locked.pin = true;
  const loose = add(char, "绷带");
  const box = add(char, "小型背包", "container", {
    lockedCells: [{ x: 0, y: 0 }],
    contents: [at(locked, 1, 0), at(loose, 2, 1)],
  });
  const bag = char.system.bagLayout = [{ itemId: box.id, x: 1, y: 3, rotated: false }];
  await inventoryAction(char, char, { action: "sort", from: box.uuid });
  assert.deepEqual(box.system.contents, [at(locked, 1, 0), at(loose, 2, 0)]);
  assert.equal(char.system.bagLayout, bag);
});

test("物品栏与装备区容器双向拖放保留坐标和旋转，不能拖入自身、内部容器或锁格", async () => {
  const { char, add, at } = fixture();
  const parent = add(char, "背包", "container", { allowTypes: "材料 / 容器", lockedCells: [{ x: 2, y: 1 }] });
  const child = add(char, "小袋", "container", { allowTypes: "容器" });
  const cloth = add(char, "布卷", "material", { capacity: { w: 2, h: 1 } });
  parent.system.contents = [at(child, 0, 0)];
  const move = (item, from, to, x, y, rotated = false) =>
    inventoryAction(char, char, { action: "move", uuid: item.uuid, from, to, target: { x, y }, rotated });
  for (const dest of [parent, child])
    await assert.rejects(move(parent, "bag", dest.uuid, 0, 1), /自身/);
  await assert.rejects(move(cloth, "bag", parent.uuid, 1, 1), /空间不足/);
  await move(cloth, "bag", parent.uuid, 1, 0, true);
  assert.deepEqual(parent.system.contents[1], { ...at(cloth, 1, 0), h: 2, rotated: true });
  assert.deepEqual(campGrid(char, char, "bag").list.map(p => p.uuid), [parent.uuid]);
  await assert.rejects(move(cloth, parent.uuid, "bag", 0, 0), /空间不足/);
  await move(cloth, parent.uuid, "bag", 3, 6);
  assert.deepEqual(parent.system.contents, [at(child, 0, 0)]);
  assert.deepEqual(char.system.bagLayout.find(p => p.itemId === cloth.id),
    { itemId: cloth.id, x: 3, y: 6, rotated: false });
  assert.equal(char.items.size, 3);
});

test("存取使用真实 UUID 与旋转落点，拒绝过期操作和重叠", async () => {
  const { camp, char, act, add, at } = fixture();
  const item = add(char, "长剑", "equipment", { capacity: { w: 2, h: 1 } });
  camp.system.warehouseContents = [at(add(camp, "石材"), 3, 1)];
  const msg = { from: "bag", to: "wh", uuid: item.uuid, target: { x: 3, y: 1 }, rotated: true };
  await assert.rejects(act(msg), /空间不足/);
  assert.equal(char.items.size, 1);
  msg.target.x = 2;
  await act(msg);
  const entry = camp.system.warehouseContents[1];
  assert.deepEqual([entry.x, entry.y, entry.w, entry.h, entry.rotated], [2, 1, 1, 2, true]);
  assert.equal(char.items.size, 0);
  await assert.rejects(act(msg), /物品已移动/);
  await act({ to: "bag", uuid: entry.uuid, target: { x: 3, y: 5 } });
  assert.deepEqual(char.system.bagLayout, [{ itemId: char.items.contents[0].id, x: 3, y: 5, rotated: true }]);
  assert.equal(camp.items.size, 1);
});

test("容器整体转移会迁移内容物和 UUID，遵守容器锁格与物品限制", async () => {
  const { camp, char, act, add, at } = fixture();
  const box = add(camp, "材料箱", "container", { lockedCells: [{ x: 0, y: 0 }], allowTypes: "材料" });
  const wood = add(camp, "木材"), sword = add(camp, "长剑", "equipment");
  camp.system.warehouseContents = [at(box, 0, 0), at(wood, 1, 0), at(sword, 2, 0)];
  await assert.rejects(act({ uuid: sword.uuid, to: box.uuid }), /只能/);
  await act({ uuid: wood.uuid, to: box.uuid });
  assert.deepEqual(box.system.contents, [at(wood, 1, 0)]);
  await act({ uuid: box.uuid, to: "bag" });
  const received = char.items.contents.find(i => i.type === "container");
  assert.equal(camp.items.size, 1);
  assert.equal(char.items.size, 2);
  assert.equal(campGrid(camp, char, "bag").list.length, 1);
  assert.notEqual(received.system.contents[0].uuid, wood.uuid);
  await act({ uuid: received.system.contents[0].uuid, from: received.uuid, to: "wh" });
  assert.equal(received.system.contents.length, 0);
  assert.equal(camp.items.size, 2);
});

test("按数量拆分和合并不丢失数量，写入失败时保留来源", async () => {
  const { camp, char, act, add, at } = fixture();
  const a = add(camp, "弹药", "material", { quantity: 9 });
  const b = add(char, "弹药", "material", { quantity: 2 });
  camp.system.warehouseContents = [at(a, 0, 0)];
  await act({ to: "bag", uuid: a.uuid, quantity: 3 });
  assert.deepEqual([a.system.quantity, b.system.quantity], [6, 5]);
  char.update = async () => { throw Error("写入失败"); };
  await assert.rejects(act({ to: "bag", uuid: a.uuid, target: { x: 3, y: 3 } }), /写入失败/);
  assert.equal(char.items.size, 1);
  assert.equal(camp.items.size, 1);
  assert.equal(a.system.quantity, 6);
});

async function connectedCamp() {
  globalThis.ActorSheet = globalThis.Application = globalThis.ItemSheet = globalThis.Item = class {};
  globalThis.foundry = { abstract: { TypeDataModel: class {} }, utils: { randomID, deepClone: structuredClone } };
  globalThis.ChatMessage = { create: async () => {} };
  const { LimbusFullscreenCampSheet: Sheet, recipeView } = await import("../module/sheets/fullscreen-camp.mjs");
  const stock = fixture();
  const { camp, char } = stock;
  const gm = { id: "gm", active: true, isGM: true };
  const pl = { id: "pl", active: true, isGM: false };
  const users = new Map([[gm.id, gm], [pl.id, pl], ["pl2", { ...pl, id: "pl2" }]]);
  users.activeGM = gm;
  const notices = [];
  globalThis.game = {
    user: gm, users,
    actors: new Map([[camp.id, camp], [char.id, char]]),
    socket: { emit: (channel, payload) => notices.push(payload.message) },
  };
  const recipe = { id: "rope", ingredients: [{ name: "布料", quantity: 3 }], outputQuantity: 1,
    outputItemData: { type: "material", name: "绳索", system: { quantity: 1, stackable: true } } };
  camp.system.recipes = [recipe];
  const craft = (amount = 1, userId = pl.id) => Sheet.handleGridMessage({ type: "campGrid", action: "craft",
    campActorId: camp.id, recipeId: recipe.id, amount, userId, dest: "camp" });
  const view = () => {
    const ingDetails = Sheet._getIngredientDetails(recipe, Sheet._collectWarehouseStock(camp).items);
    return recipeView({ ...recipe, ingDetails, canCraft: ingDetails.every(i => i.sufficient) });
  };
  return { ...stock, Sheet, gm, pl, notices, recipe, craft, view };
}

test("全屏营地只委托在线主 GM，验证目标角色权限，按营地串行处理重复请求", async () => {
  const { Sheet, camp, char, add, at, gm, pl, notices } = await connectedCamp();
  const mat = add(camp, "木材");
  camp.system.warehouseContents = [at(mat, 2, 0)];
  const msg = { type: "campGrid", action: "move", from: "wh", to: "bag", uuid: mat.uuid,
    charId: char.id, campActorId: camp.id, userId: pl.id };
  char.testUserPermission = () => false;
  await Sheet.handleGridMessage(msg);
  assert.match(notices.pop(), /有权操作/);
  assert.equal(char.items.size, 0);
  char.testUserPermission = (user, level) => user === pl && level === "OWNER";
  game.users.activeGM = { id: "anotherGM" };
  await Sheet.handleGridMessage(msg);
  assert.equal(char.items.size, 0);
  game.users.activeGM = gm;
  await Promise.all([Sheet.handleGridMessage(msg), Sheet.handleGridMessage(msg)]);
  assert.equal(char.items.size, 1);
  assert.equal(camp.items.size, 0);
  assert.match(notices.pop(), /已移动/);
  assert.equal(Sheet._opQueues.size, 0);
});

test("建材箱有五件数量为零的单件布料时显示 5/3，两名玩家同时制作仅消耗三件", async () => {
  const { camp, char, add, at, notices, recipe, craft, view } = await connectedCamp();
  const box = add(camp, "建材箱", "container");
  const bench = add(camp, "工作台Lv.1", "material", { infinite: true, quantity: 0 });
  const knife = add(camp, "小刀", "equipment", { infinite: true });
  camp.system.warehouseContents = [at(box, 0, 0), at(bench, 1, 0), at(knife, 2, 0)];
  recipe.ingredients.push({ name: bench.name, quantity: 1 }, { name: knife.name, quantity: 1 });
  const cloth = Array.from({ length: 5 }, () => add(camp, "布料", "material", { stackable: false, quantity: 0 }));
  box.system.contents = cloth.map((item, i) => at(item, i % 3, Math.floor(i / 3)));
  add(camp, "布料"); // 没有放置记录的孤立物品
  add(char, "布料"); // 玩家背包
  assert.deepEqual(view().ingDetails.map(i => i.stock), [5, "∞", "∞"]);
  assert.equal(view().limit, 1);
  await Promise.all([craft(), craft(1, "pl2")]);
  assert.deepEqual(notices, ["仓库材料不足。"]);
  assert.deepEqual(box.system.contents, [at(cloth[3], 0, 1), at(cloth[4], 1, 1)]);
  assert.deepEqual(cloth.map(i => camp.items.has(i.id)), [false, false, false, true, true]);
  assert.equal(camp.items.find(i => i.name === "绳索").system.quantity, 1);
  assert.deepEqual(view().ingDetails.map(i => i.stock), [2, "∞", "∞"]);
  assert.equal(view().canCraft, false);
  assert.equal(view().limit, 0);
});

test("仓库和嵌套箱内的单件与堆叠混用，分行的相同原料按总量校验和批量扣除", async () => {
  const { camp, add, at, notices, recipe, craft, view } = await connectedCamp();
  const outer = add(camp, "箱", "container"), inner = add(camp, "袋", "container");
  const zero = add(camp, "布料", "material", { quantity: 0 });
  const stack = add(camp, "布料", "material", { quantity: 6 });
  camp.system.warehouseContents = [at(zero, 0, 0), at(outer, 1, 0)];
  outer.system.contents = [at(inner, 0, 0)];
  inner.system.contents = [at(stack, 1, 1)];
  recipe.ingredients = [{ name: "布料", quantity: 1 }, { name: "布料", quantity: 2 }];
  assert.equal(view().limit, 2);
  await craft(2);
  assert.deepEqual(notices, []);
  assert.equal(camp.items.has(zero.id), false);
  assert.equal(stack.system.quantity, 1);
  assert.deepEqual(inner.system.contents, [at(stack, 1, 1)]);
  assert.equal(camp.items.find(i => i.name === "绳索").system.quantity, 2);
  assert.equal(view().canCraft, false);
});

test("两件旧材料堆叠后保留两份，空消耗品仍为零，可复用工具保留在场规则", async () => {
  const { camp, add, at, act, recipe, view } = await connectedCamp();
  const a = add(camp, "布料", "material", { quantity: 0 }), b = add(camp, "布料", "material", { quantity: 0 });
  const empty = add(camp, "药剂", "consumable", { quantity: 0 });
  const tool = add(camp, "工具", "material", { quantity: 0, reusable: true });
  camp.system.warehouseContents = [a, b, empty, tool].map((item, i) => at(item, i, 0));
  recipe.ingredients.push({ name: empty.name, quantity: 1 }, { name: tool.name, quantity: 1 });
  assert.deepEqual(view().ingDetails.map(i => i.available), [2, 0, 1]);
  await act({ uuid: a.uuid, to: "wh", stack: b.uuid });
  assert.equal(b.system.quantity, 2);
  assert.deepEqual(view().ingDetails.map(i => i.available), [2, 0, 1]);
});

test("不同物品不会因拖放堆叠而覆盖，合并同类堆保留目标的锁定标记", async () => {
  const { camp, add, act, at } = fixture();
  const a = add(camp, "木材"), b = add(camp, "木材"), c = add(camp, "石头");
  camp.system.warehouseContents = [at(a, 0, 0), at(b, 0, 1), at(c, 1, 1)];
  await act({ action: "pin", uuid: b.uuid });
  await assert.rejects(act({ uuid: a.uuid, to: "wh", stack: c.uuid }), /目标堆叠/);
  assert.equal(camp.items.size, 3);
  await act({ uuid: a.uuid, to: "wh", stack: b.uuid });
  assert.equal(b.system.quantity, 2);
  assert.equal(b.pin, true);
  assert.equal(camp.items.size, 2);
  assert.equal(camp.system.warehouseContents.length, 2);
});

test("原位拆分避开原堆、锁格及其他物品，保留总量", async () => {
  const { camp, char, act, add, at } = fixture();
  const box = add(char, "背包", "container", { lockedCells: [{ x: 1, y: 0 }] });
  const item = add(char, "布料", "material", { quantity: 7 });
  const msg = { action: "split", from: box.uuid, uuid: item.uuid, quantity: 3 };
  box.system.contents = [at(item, 0, 0)];
  await act(msg);
  const [, next] = box.system.contents;
  assert.notEqual(next.uuid, item.uuid);
  assert.deepEqual([next.x, next.y], [2, 0]);
  assert.equal(item.system.quantity, 4);
  assert.equal(char.items.get(next.uuid.split(".").pop()).system.quantity, 3);
  assert.equal(campGrid(camp, char, "bag").list.length, 1);
  for (const quantity of [0, 1.5, 4, 5]) await assert.rejects(act({ ...msg, quantity }), /拆分/);
  assert.equal(box.system.contents.length, 2);
});

test("仓库满格和原堆写入失败均不丢失或复制物品", async () => {
  const { camp, act, add, at } = fixture();
  const item = add(camp, "木板", "material", { quantity: 5 });
  camp.system.warehouseContents = [at(item, 0, 0)];
  camp.system.warehouseSize = { width: 1, height: 1 };
  const msg = { action: "split", uuid: item.uuid, quantity: 2 };
  await assert.rejects(act(msg), /空位/);
  camp.system.warehouseSize.width = 2;
  item.update = async () => { throw Error("拒绝写入"); };
  await assert.rejects(act(msg), /拒绝写入/);
  assert.equal(item.system.quantity, 5);
  assert.equal(camp.items.size, 1);
  assert.deepEqual(camp.system.warehouseContents, [at(item, 0, 0)]);
});

test("满箱含嵌套容器往返仓库与背包，每次只创建一批，返回顺序不影响内容物", async () => {
  const { camp, char, act, add, at } = fixture();
  const box = add(camp, "建材箱", "container", { gridSize: { width: 8, height: 10 } });
  const bag = add(camp, "袋", "container");
  bag.system.contents = [at(add(camp, "布料", "material", { quantity: 12 }), 1, 1)];
  box.system.contents = Array.from({ length: 80 }, (_, i) =>
    at(i ? add(camp, "木材" + i) : bag, i % 8, Math.floor(i / 8)));
  camp.system.warehouseContents = [at(box, 0, 0)];
  const calls = [];
  for (const actor of [camp, char]) {
    const create = actor.createEmbeddedDocuments;
    actor.createEmbeddedDocuments = async function (type, docs, opts) {
      calls.push(docs.length);
      return (await create.call(this, type, docs, opts)).reverse();
    };
  }
  const child = (parent, i) => parent.parent.items.get(parent.system.contents[i].uuid.split(".").pop());
  for (const [from, to, src, dst] of [["wh", "bag", camp, char], ["bag", "wh", char, camp]]) {
    const uuid = campGrid(camp, char, from).list[0].uuid;
    await act({ from, to, uuid });
    assert.equal(src.items.size, 0);
    assert.equal(dst.items.size, 82);
    const list = campGrid(camp, char, to).list;
    assert.equal(list.length, 1);
    const received = dst.items.get(list[0].uuid.split(".").pop());
    assert.equal(child(child(received, 0), 0).system.quantity, 12);
    assert.deepEqual(received.system.contents[79], at(child(received, 79), 7, 9));
    assert.equal(child(received, 79).name, "木材79");
  }
  assert.deepEqual(calls, [82, 82]);
});

test("重复引用在写入前拒绝，部分创建或中途抛错时清除副本并保留原箱", async () => {
  const { camp, char, act, add, at } = fixture();
  const box = add(camp, "箱", "container");
  const item = add(camp, "木材");
  const move = () => act({ uuid: box.uuid, to: "bag" });
  camp.system.warehouseContents = [at(box, 0, 0)];
  box.system.contents = [at(item, 0, 0), at(item, 1, 0)];
  const create = char.createEmbeddedDocuments;
  let calls = 0;
  char.createEmbeddedDocuments = async function (type, docs, opts) {
    const partial = await create.call(this, type, docs.slice(0, 1), opts);
    if (++calls === 2) throw Error("写入中断");
    return partial;
  };
  await assert.rejects(move(), /重复/);
  assert.equal(calls, 0);
  box.system.contents.pop();
  await assert.rejects(move(), /完整接收/);
  assert.equal(char.items.size, 0);
  await assert.rejects(move(), /写入中断/);
  assert.equal(char.items.size, 0);
  assert.equal(camp.items.size, 2);
  assert.deepEqual(box.system.contents, [at(item, 0, 0)]);
  assert.deepEqual(camp.system.warehouseContents, [at(box, 0, 0)]);
});

test("4×6 小型背包的失效引用不占格，预览与实际放入一致，锁格及旧物品快照仍占格", async () => {
  const { char, add, at } = fixture();
  const box = add(char, "小型背包", "container", {
    gridSize: { width: 4, height: 6 }, lockedCells: [{ x: 0, y: 0 }],
  });
  const arrow = () => add(char, "箭矢-死", "material", { capacity: { w: 1, h: 2 } });
  const a = arrow(), b = arrow(), c = arrow();
  const old = { ...at({uuid: ""}, 0, 4), itemData: { name: "口粮", type: "consumable" } };
  const gone = { ...at({uuid: char.uuid + ".Item.deleted"}, 1, 1), h: 2 };
  box.system.contents = [gone, { ...at(a, 2, 3), h: 2 }, { ...at(b, 3, 3), h: 2 }, old];
  const grid = campGrid(char, char, box.uuid);
  assert.deepEqual(grid.list.map(p => p.uuid), [a.uuid, b.uuid, ""]);
  assert.equal(box.system.contents.length, 4);
  const move = (x, y) => inventoryAction(char, char, {
    action: "move", from: "bag", to: box.uuid, uuid: c.uuid, target: { x, y },
  });
  for (const [x, y] of [[0, 0], [0, 4], [2, 2], [3, 3], [1, 5]])
    await assert.rejects(move(x, y), /空间不足/);
  await move(1, 1);
  assert.deepEqual(box.system.contents, [...grid.list, { ...at(c, 1, 1), h: 2 }]);
  assert.equal(char.items.size, 4);
});

test("消耗品合并按实际转移量检查上限，越限不改原堆，旧物品仍不限量", async () => {
  const { camp, add, at, act } = fixture();
  const potion = (quantity, stackLimit) => add(camp, "药剂", "consumable", { stackable: true, quantity, stackLimit });
  const a = potion(4, 5), b = potion(3, 5), old = potion(80), second = potion(40);
  camp.system.warehouseContents = [a, b, old, second].map((item, i) => at(item, i, 0));
  const move = { uuid: a.uuid, to: "wh", stack: b.uuid };
  await assert.rejects(act(move), /上限/);
  await assert.rejects(act({ ...move, stack: old.uuid }), /不匹配/);
  assert.equal(a.system.quantity, 4);
  assert.equal(b.system.quantity, 3);
  await act({ ...move, quantity: 2 });
  assert.equal(a.system.quantity, 2);
  assert.equal(b.system.quantity, 5);
  await act({ uuid: old.uuid, to: "wh", stack: second.uuid });
  assert.equal(second.system.quantity, 120);
});

test("制作补满同上限的堆，余量按上限分成新堆，仓库与角色背包都保留全部产出", async () => {
  const { camp, char, add, at, recipe, craft, notices, Sheet, pl } = await connectedCamp();
  const system = { quantity: 1, stackable: true, stackLimit: 3 };
  recipe.outputItemData = { type: "consumable", name: "绷带", system };
  recipe.outputQuantity = 8;
  const cloth = add(camp, "布料", "material", { quantity: 6 });
  const existing = add(camp, "绷带", "consumable", { ...system, quantity: 2 });
  camp.system.warehouseContents = [at(cloth, 0, 0), at(existing, 1, 0)];
  await craft();
  assert.deepEqual(notices, []);
  const amounts = actor => actor.items.contents.filter(i => i.name === "绷带").map(i => i.system.quantity);
  assert.deepEqual(amounts(camp), [3, 3, 3, 1]);
  const slots = camp.system.warehouseContents;
  assert.equal(slots.length, 5);
  assert.equal(new Set(slots.map(p => [p.x, p.y].join())).size, 5);
  await Sheet._gmExecuteCraft({ campActorId: camp.id, recipeId: recipe.id, userId: pl.id, dest: "bag", charId: char.id });
  assert.deepEqual(amounts(char), [3, 3, 2]);
  assert.equal(camp.items.has(cloth.id), false);
  assert.equal(camp.system.warehouseContents.length, 4);
});

test("制作会占多个格子且没有接收角色时，空间不足不扣原料", async () => {
  const { camp, add, at, recipe, craft, notices } = await connectedCamp();
  const cloth = add(camp, "布料", "material", { quantity: 3 });
  camp.system.warehouseSize = { width: 2, height: 1 };
  camp.system.warehouseContents = [at(cloth, 0, 0)];
  recipe.outputItemData = { type: "consumable", name: "绷带", system: { quantity: 1, stackable: true, stackLimit: 3 } };
  recipe.outputQuantity = 7;
  await craft();
  assert.match(notices[0], /仓库空间不足/);
  assert.deepEqual(camp.items.contents, [cloth]);
  assert.equal(cloth.system.quantity, 3);
});

test("仓库只能容纳一堆时，其余产出按上限进入接收角色的背包", async () => {
  const { camp, char, add, at, recipe, Sheet, pl } = await connectedCamp();
  const cloth = add(camp, "布料", "material", { quantity: 3 });
  camp.system.warehouseSize = { width: 1, height: 1 };
  camp.system.warehouseContents = [at(cloth, 0, 0)];
  recipe.outputItemData = { type: "consumable", name: "绷带", system: { quantity: 1, stackable: true, stackLimit: 3 } };
  recipe.outputQuantity = 8;
  const previous = globalThis.ui;
  try {
    globalThis.ui = { notifications: { info() {} } };
    await Sheet._gmExecuteCraft({ campActorId: camp.id, recipeId: recipe.id, userId: pl.id, charId: char.id });
  } finally {
    globalThis.ui = previous;
  }
  assert.deepEqual(camp.items.contents.map(item => item.system.quantity), [3]);
  assert.deepEqual(char.items.contents.map(item => item.system.quantity), [3, 2]);
  assert.equal(camp.system.warehouseContents[0].uuid, camp.items.contents[0].uuid);
});
