import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { addLoot, takeLoot } from "../module/helpers/loot-inventory.mjs";
import { ensureLootStyles } from "../module/sheets/fullscreen-styles.mjs";
import { campGrid } from "../module/helpers/camp-inventory.mjs";

function actor(type) {
  let count = 0;
  const items = new (class extends Map {
    [Symbol.iterator]() {
      return this.values();
    }
    get contents() {
      return [...this.values()];
    }
  })();
  const update = function (data) {
    for (const [path, value] of Object.entries(data)) this.system[path.split(".")[1]] = value;
  };
  return {
    type,
    items,
    system: { bagLayout: [], lootContents: [], gridSize: { width: 12, height: 5 } },
    update,
    testUserPermission: () => true,
    add(name = "布料", quantity = 4, box = false) {
      const id = String(++count);
      const doc = {
        id,
        name,
        parent: this,
        uuid: "Actor." + type + ".Item." + id,
        type: box ? "container" : "material",
        update,
        system: {
          quantity,
          capacity: { w: 1, h: 1 },
          stackable: !box,
          contents: [],
          gridSize: { width: 1, height: 1 },
        },
        toObject() {
          return structuredClone({ name, type: this.type, system: this.system });
        },
      };
      items.set(id, doc);
      return doc;
    },
    async createEmbeddedDocuments(_, docs) {
      return docs.map((d) => Object.assign(this.add(), d));
    },
    async deleteEmbeddedDocuments(_, ids) {
      ids.forEach((i) => items.delete(i));
    },
  };
}
const user = { active: true, isGM: false };
const at = (item, x = 0) => ({ uuid: item.uuid, x, y: 0, w: 1, h: 1, revealed: true });
test("全屏战利品独立注册，模板与样式可通过系统清单加载", async () => {
  const file = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");
  const main = file("module/limbusCompany_FVTT.mjs");
  assert.match(main, /LimbusFullscreenLootSheet, \{\s*types: \["loot"\], makeDefault: false/);
  assert.ok(main.includes("templates/actor/fullscreen-loot.hbs"));
  assert.ok(JSON.parse(file("system.json")).styles.includes("styles/fullscreen-loot.css"));
  const doc = {
    styleSheets: [],
    createElement: () => ({}),
    head: {
      append(link) {
        assert.match(link.href, /fullscreen-loot.css$/);
        link.onload();
      },
    },
  };
  await ensureLootStyles(doc);
});
test("多人拾取按 UUID 定位，旧下标不会误删下一件，拒绝重复领取", async () => {
  const loot = actor("loot"),
    pc = actor("character"),
    a = loot.add(),
    b = loot.add("石材");
  loot.system.lootContents = [at(a), at(b, 1)];
  const req = { itemUuid: a.uuid, placementIdx: 1, quantity: 4 };
  await takeLoot(loot, pc, user, req);
  assert.deepEqual(loot.system.lootContents, [at(b, 1)]);
  await assert.rejects(takeLoot(loot, pc, user, req));
  assert.equal(pc.items.size, 1);
});
test("先入打开的背包，满格回退物品栏，部分拾取保持原堆", async () => {
  const loot = actor("loot"),
    pc = actor("character"),
    a = loot.add(),
    b = loot.add("石材"),
    box = pc.add("背包", 1, true);
  loot.system.lootContents = [at(a), at(b, 1)];
  await takeLoot(loot, pc, user, { itemUuid: a.uuid, boxUuid: box.uuid, quantity: 2 });
  assert.equal(a.system.quantity, 2);
  assert.equal(box.system.contents.length, 1);
  await takeLoot(loot, pc, user, { itemUuid: b.uuid, boxUuid: box.uuid, quantity: 4 });
  assert.equal(box.system.contents.length, 1);
  assert.equal(campGrid(loot, pc, "bag").list.length, 2);
  assert.equal(loot.system.lootContents.length, 1);
});
test("未揭晓、越权、过量请求均被拒绝，写入失败回滚副本", async () => {
  const loot = actor("loot"),
    pc = actor("character"),
    a = loot.add(),
    req = { itemUuid: a.uuid, quantity: 4 };
  loot.system.lootContents = [{ ...at(a), revealed: false }];
  await assert.rejects(takeLoot(loot, pc, user, req), /搜索/);
  loot.system.lootContents[0].revealed = true;
  pc.testUserPermission = () => false;
  await assert.rejects(takeLoot(loot, pc, user, req), /角色/);
  pc.testUserPermission = () => true;
  await assert.rejects(takeLoot(loot, pc, user, { ...req, quantity: 5 }), /库存/);
  loot.update = () => {
    throw Error("写入失败");
  };
  await assert.rejects(takeLoot(loot, pc, user, req), /写入失败/);
  assert.equal(pc.items.size, 0);
  assert.equal(loot.items.size, 1);
});
test("拖入补货复制物品并保留原件，新物品从剪影开始", async () => {
  const loot = actor("loot"),
    pc = actor("character"),
    a = pc.add();
  await addLoot(loot, a, { x: 9, y: 4 });
  assert.equal(pc.items.size, 1);
  const [p] = loot.system.lootContents;
  assert.notEqual(p.uuid, a.uuid);
  assert.deepEqual([p.x, p.y, p.revealed], [9, 4, false]);
});

test("拖放整堆直接拾取，按落点区分主物品栏和容器，右键仍能选数量", async (t) => {
  globalThis.ActorSheet = globalThis.ItemSheet = globalThis.Application = globalThis.Item = class {};
  globalThis.foundry = { abstract: { TypeDataModel: class {} }, utils: { escapeHTML: String } };
  const { LimbusFullscreenLootSheet } = await import("../module/sheets/fullscreen-loot.mjs");
  const { GridDnD } = await import("../module/helpers/grid-dnd.mjs");
  const loot = actor("loot"), item = loot.add(), pc = actor("character");
  pc.isOwner = true;
  const requests = [];
  globalThis.game = {
    user: { id: "player" }, users: [{ isGM: true, active: true }],
    socket: { emit: (_, msg) => requests.push(msg) },
  };
  let drop, area, choose;
  t.mock.method(GridDnD, "register", (_, adapter) => { drop = adapter.onRelease; });
  globalThis.document = {
    elementFromPoint: () => ({ closest: selector => selector === area || selector === '[data-ui="customer"]' }),
  };
  const sheet = Object.assign(Object.create(LimbusFullscreenLootSheet.prototype), {
    actor: loot, _grids: { loot: {}, bag: { actor: pc } }, _inventoryBox: "box",
    _root: { contains: () => true }, _dialog: (_, __, callback) => { choose = callback; },
  });
  sheet._bindGrid({ dataset: { grid: "loot" } });
  for (area of ['[data-ui="vitals"]', '[data-grid="bag"]', ".lc-inline-box .lc-box-grid"])
    drop(at(item), { ok: true, x: 2, y: 3 }, true, {});
  assert.equal(choose, undefined);
  assert.deepEqual(requests.map(m => [m.boxUuid, m.quantity]), [[null, 4], ["box", 4]]);
  assert.deepEqual(requests[0].target, { x: 2, y: 3, rotated: true });
  sheet._pickup(item.uuid, { chooseQuantity: true });
  assert.equal(requests.length, 2);
  choose({ get: () => "2" });
  assert.equal(requests[2].quantity, 2);
});

test("死亡 NPC 搜索和拾取使用真实库存，装备只出现一次，容器内容不单列，复活后拒绝旧请求", async () => {
  const npc = actor("character");
  const pc = actor("character");
  npc.id = "npc";
  npc.flags = { core: { sheetClass: "limbusCompany_FVTT.LimbusFullscreenNPCSheet" } };
  npc.system.hp = { value: 0 };
  const known = [];
  npc.getFlag = (ns, key) => (key === "npcSearched" ? known : undefined);
  const sword = npc.add("剑", 1);
  sword.type = "equipment";
  npc.system.equipment = { slot1: sword.id };
  npc.unequipFromGrid = async (slot) => {
    npc.system.equipment["slot" + slot] = null;
  };
  const box = npc.add("工具箱", 1, true);
  const cloth = npc.add();
  box.system.contents = [at(cloth)];
  const grid = () => campGrid(npc, null, "loot");
  assert.deepEqual(
    grid().list.map((t) => t.uuid),
    [sword.uuid, box.uuid],
  );
  const req = { itemUuid: sword.uuid, quantity: 1 };
  await assert.rejects(takeLoot(npc, pc, user, req), /搜索/);
  known.push(sword.id, box.id);
  await assert.rejects(takeLoot(npc, npc, user, req), /角色/);
  await takeLoot(npc, pc, user, req);
  assert.equal(npc.system.equipment.slot1, null);
  assert.deepEqual(
    grid().list.map((t) => t.uuid),
    [box.uuid],
  );
  assert.equal(grid().list[0].revealed, true);
  assert.equal(pc.items.size, 1);
  await assert.rejects(takeLoot(npc, pc, user, req), /取走/);
  npc.system.hp.value = 5;
  await assert.rejects(takeLoot(npc, pc, user, { itemUuid: box.uuid, quantity: 1 }), /角色/);
  assert.equal(npc.items.size, 2);
});
