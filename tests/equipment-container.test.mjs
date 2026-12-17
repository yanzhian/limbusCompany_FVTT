import test from "node:test";
import assert from "node:assert/strict";
import { getBagItems } from "../module/helpers/bag-grid.mjs";

// 只替代 Foundry 的文档存取和界面服务；沿用真实的 Actor 穿戴、卸下、星芒和容器校验。
globalThis.Actor = globalThis.ActorSheet = globalThis.Application = globalThis.ItemSheet = class {};
globalThis.foundry = { abstract: { TypeDataModel: class {} }, utils: { deepClone: structuredClone } };
globalThis.ui = { notifications: { warn() {} } };
globalThis.game = { i18n: { format: key => key } };
globalThis.$ = () => ({ removeClass() {} });
globalThis.Item = class {
  static async fromDropData({ uuid }) { return this.docs.get(uuid); }
};
const { LimbusActor } = await import("../module/documents/actor.mjs");
const { LimbusItemSheet } = await import("../module/sheets/item-sheet.mjs");
const { LimbusFullscreenSheet } = await import("../module/sheets/fullscreen-character.mjs");

function fixture() {
  const actor = new LimbusActor();
  actor.id = "hero";
  actor.system = {
    level: 1, stellarMotes: { value: 27, max: 31 },
    equipment: { slot0: "blade", slot1: null },
  };
  actor.update = async patch => {
    for (const [path, value] of Object.entries(patch)) {
      const [, group, field] = path.split(".");
      actor.system[group][field] = value;
    }
    return actor;
  };
  const gear = {
    id: "blade", uuid: "Actor.hero.Item.blade", parent: actor, type: "equipment",
    system: { subtype: "weapon", capacity: { w: 1, h: 2 } }, getStellarCost: () => 4,
  };
  const box = {
    id: "box", uuid: "Actor.hero.Item.box", parent: actor, type: "container",
    system: { contents: [], gridSize: { width: 1, height: 2 } },
    canUserModify: () => true,
    async update(patch) { this.system.contents = patch["system.contents"]; return this; },
  };
  actor.items = [gear, box];
  actor.items.contents = actor.items;
  actor.items.get = id => actor.items.find(item => item.id === id);
  Item.docs = new Map(actor.items.map(item => [item.uuid, item]));

  const sheet = Object.assign(new LimbusFullscreenSheet(), { actor, isEditable: true });
  const containerSheet = Object.assign(new LimbusItemSheet(), { item: box });
  const payload = { type: "Item", uuid: gear.uuid };
  const store = () => containerSheet._onCgCellDrop({
    preventDefault() {},
    currentTarget: { dataset: { x: "0", y: "0" } },
    originalEvent: { dataTransfer: { getData: () => JSON.stringify({ ...payload, fromEquipSlot: 0 }) } },
  });
  const wear = (slot = 1) => sheet._onDropItem({
    target: { closest: selector => selector === ".equip-slot" ? { dataset: { slot: String(slot) } } : null },
  }, { ...payload, fromContainer: { actorId: actor.id, containerId: box.id, placementIdx: 0 } });
  return { actor, gear, box, sheet, store, wear };
}

test("装备栏 → 已打开的容器 → 另一装备槽，只移动同一件物品，退款和扣费各一次", async () => {
  const { actor, box, gear, store, wear } = fixture();
  await store();
  assert.equal(actor.system.equipment.slot0, null);
  assert.equal(actor.system.stellarMotes.value, 31);
  assert.deepEqual(box.system.contents.map(p => p.uuid), [gear.uuid]);
  assert.deepEqual(getBagItems(actor).map(i => i.id), ["box"]);
  await wear();
  assert.equal(actor.system.equipment.slot1, gear.id);
  assert.equal(actor.system.stellarMotes.value, 27);
  assert.deepEqual(box.system.contents, []);
  assert.equal(actor.items.length, 2);
});

test("直接放到背包里的容器图块也卸下装备，容器位置变动后按 UUID 取出", async () => {
  const { actor, box, gear, sheet, wear } = fixture();
  await sheet._storeBagItem(box, gear);
  assert.equal(actor.system.equipment.slot0, null);
  const other = { uuid: "Actor.hero.Item.other" };
  box.system.contents.unshift(other);
  await wear();
  assert.deepEqual(box.system.contents, [other]);
  await wear(0); // 旧拖拽数据不得再次取出
  assert.equal(actor.system.equipment.slot0, null);
  assert.equal(actor.system.equipment.slot1, gear.id);
});

test("空间、锁格、类型不允许存放或写入失败时，不卸下装备也不退星芒", async () => {
  for (const props of [
    { gridSize: { width: 1, height: 1 } },
    { lockedCells: [{ x: 0, y: 1 }] },
    { allowTypes: "消耗品" },
  ]) {
    const { actor, box, gear, sheet, store } = fixture();
    Object.assign(box.system, props);
    await store();
    await sheet._storeBagItem(box, gear);
    assert.equal(actor.system.equipment.slot0, gear.id);
    assert.equal(actor.system.stellarMotes.value, 27);
    assert.deepEqual(box.system.contents, []);
  }
  const { actor, box, gear, store } = fixture();
  box.update = async () => { throw new Error("写入失败"); };
  await assert.rejects(store(), /写入失败/);
  assert.equal(actor.system.equipment.slot0, gear.id);
});

test("星芒不足或同部位冲突时保留原容器占位，替换装备时计算退款", async () => {
  const { actor, box, gear, store, wear } = fixture();
  await store();
  gear.getStellarCost = () => 32;
  await wear();
  assert.equal(box.system.contents.length, 1);
  assert.equal(actor.system.equipment.slot1, null);
  gear.system.subtype = "upper";
  gear.getStellarCost = () => 30;
  actor.items.push({ id: "coat", system: { subtype: "upper" }, getStellarCost: () => 4 });
  actor.system.equipment.slot0 = "coat";
  actor.system.stellarMotes.value = 27;
  await wear();
  assert.equal(box.system.contents.length, 1);
  assert.equal(actor.system.equipment.slot0, "coat");
  await wear(0);
  assert.equal(actor.system.equipment.slot0, gear.id);
  assert.equal(actor.system.stellarMotes.value, 1);
  assert.deepEqual(box.system.contents, []);
});

test("旧数据中已同时穿戴和存放的物品，再拖动时消除重复占位且不重复计费", async () => {
  const { actor, box, gear, wear, store } = fixture();
  box.system.contents.push({ uuid: gear.uuid });
  await wear(0);
  assert.equal(actor.system.stellarMotes.value, 27);
  assert.deepEqual(box.system.contents, []);
  box.system.contents.push({ uuid: gear.uuid });
  await store();
  assert.equal(actor.system.equipment.slot0, null);
  assert.equal(actor.system.stellarMotes.value, 31);
  assert.equal(box.system.contents.length, 1);
});
