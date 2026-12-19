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

function fixture() {
  let seq = 0;
  class Items extends Map {
    get contents() { return [...this.values()]; }
    [Symbol.iterator]() { return this.values(); }
  }
  const actor = type => ({
    type, id: type, items: new Items(),
    system: { warehouseSize: { width: 5, height: 4 }, warehouseContents: [], bagLayout: [] },
    async update(data) { for (const [k, v] of Object.entries(data)) this.system[k.split(".")[1]] = v; },
    async createEmbeddedDocuments(_, docs) { return docs.map(d => add(this, d.name, d.type, d.system)); },
    async deleteEmbeddedDocuments(_, ids) { for (const id of ids) this.items.delete(id); },
  });
  const add = (parent, name, type = "material", system = {}) => {
    const id = String(++seq), uuid = "Actor." + parent.id + ".Item." + id;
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

test("全屏营地只委托在线主 GM，验证目标角色权限，按营地串行处理重复请求", async () => {
  globalThis.ActorSheet = globalThis.Application = globalThis.ItemSheet = globalThis.Item = class {};
  globalThis.foundry = { abstract: { TypeDataModel: class {} } };
  const { LimbusFullscreenCampSheet: Sheet } = await import("../module/sheets/fullscreen-camp.mjs");
  const { camp, char, add, at } = fixture();
  const gm = { id: "gm", active: true, isGM: true };
  const pl = { id: "pl", active: true, isGM: false };
  const notices = [];
  globalThis.game = {
    user: gm, users: { activeGM: gm, get: id => id === pl.id ? pl : gm },
    actors: new Map([[camp.id, camp], [char.id, char]]),
    socket: { emit: (channel, payload) => notices.push(payload.message) },
  };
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
