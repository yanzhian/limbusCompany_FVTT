import test from "node:test";
import assert from "node:assert/strict";

// 只模拟文档边界，核对 14.371 交给系统的参数是否原样回到核心。
// 不在测试中替角色补 name 或重写 BUFF 和拼点逻辑。
const get = (object, path) => path.split(".").reduce((obj, key) => obj?.[key], object);
function set(object, path, value) {
  const keys = path.split(".");
  const last = keys.pop();
  const parent = keys.reduce((obj, key) => obj[key] ??= {}, object);
  parent[last] = value;
}

globalThis.foundry = { abstract: { TypeDataModel: class {} },
  utils: { deepClone: structuredClone, randomID: () => crypto.randomUUID(), getProperty: get } };
globalThis.game = { user: {isGM: true}, settings: {get: () => undefined}, actors: new Map() };
globalThis.CONFIG = { LIMBUSCOMPANY: {} };
globalThis.Application = globalThis.ActorSheet = globalThis.ItemSheet = globalThis.Item = class {};
globalThis.Actor = class {
  static cleanData(source, options, state) {
    if (options?.partial) {
      assert.ok(state?.model, "V14 局部更新丢失了原角色的更新上下文");
      assert.equal(state.modelSource.name, state.model.name);
      assert.ok(!Object.hasOwn(source, "type"), "局部更新不能擅自补入角色类型");
    }
    return source;
  }
  static migrateData(source, options) {
    if (this.expectedOptions) assert.equal(options, this.expectedOptions);
    return source;
  }
  async _preUpdate() {}
  canUserModify() { return true; }
  getFlag(scope, key) { return this.flags[scope]?.[key]; }
  setFlag(scope, key, value) { return this.update({ ["flags." + scope + "." + key]: value }); }
  async update(data) {
    const changes = {};
    for (const [key, value] of Object.entries(data)) set(changes, key, value);
    await this._preUpdate(changes, {}, game.user);
    const state = { creation: false, model: this, modelSource: { name: this.name, type: this.type }, diff: {} };
    this.constructor.cleanData(changes, { partial: true }, state);
    for (const [key, value] of Object.entries(changes)) {
      if (typeof value === "object") Object.assign(this[key], value);
      else this[key] = value;
    }
  }
};
const { LimbusActor } = await import("../module/documents/actor.mjs");
const { ClashManager } = await import("../module/helpers/clash.mjs");
const { ClashTotalFX } = await import("../module/helpers/clash-total-fx.mjs");

function unit(type) {
  const actor = Object.assign(new LimbusActor(), {
    type, id: type, name: "原名", flags: {}, system: {
      hp: { value: 80 }, sanity: { value: 0, signed: true }, buffs: [],
      chaosThresholds: [{ percent: 50, triggered: false }],
    },
  });
  game.actors.set(actor.id, actor);
  return actor;
}

test("cleanData 原样传递更新状态和选项，V14 完整清洗标志也不能覆盖已有 Actor 的 type", t => {
  const data = { flags: { core: { sheetClass: "sheet" } } };
  const state = { creation: false, model: unit("npc"), diff: {}, modelSource: { type: "npc" } };
  const opts = { partial: false };
  const parent = t.mock.method(Actor, "cleanData");
  LimbusActor.cleanData(data, opts, state);
  const args = parent.mock.calls[0].arguments;
  assert.equal(args[1], opts);
  assert.equal(args[2], state);
  assert.deepEqual(data, { flags: { core: { sheetClass: "sheet" } } });
});

test("只给缺少类型的新建角色补 character，保留 Item Piles 和 V13 的两参数用法", () => {
  const raw = { name: "新物品堆" };
  const created = LimbusActor.cleanData(raw, { copy: true }, { creation: true });
  assert.equal(created.type, "character");
  assert.deepEqual(raw, { name: "新物品堆" });
  assert.equal(LimbusActor.cleanData({name: "旧物品堆"}, {}).type, "character");
  for (const type of ["loot", "npc", "camp", "merchant"]) {
    assert.equal(LimbusActor.cleanData({ type }, {}, { creation: true }).type, type);
  }
});

test("V14 迁移参数原样传递，带 ID、体力和理智的局部提交也不会再次减 50", t => {
  const options = { partial: true, migrate: true };
  LimbusActor.expectedOptions = options;
  t.after(() => delete LimbusActor.expectedOptions);
  const change = { _id: "a", type: "character", system: { hp: {value: 90}, sanity: {value: 15} } };
  const before = structuredClone(change);
  LimbusActor.migrateData(change, options);
  assert.deepEqual(change, before);
});

test("角色卡提交、切换模板和正常改名均保留原来的角色类型", async () => {
  for (const type of ["character", "npc", "loot", "merchant", "camp"]) {
    const actor = unit(type);
    await actor.update({ "flags.core.sheetClass": "fullscreen" });
    assert.equal(actor.flags.core.sheetClass, "fullscreen");
    assert.equal(actor.name, "原名");
    await actor.update({ name: "新名" });
    assert.equal(actor.name, "新名");
    assert.equal(actor.type, type);
  }
});

test("走实际的 BUFF 增减和撞墙震颤引爆分支，不回写角色名或类型", async t => {
  t.mock.method(ClashTotalFX, "tremorBurst", () => {});
  const actor = unit("character");
  await ClashManager._addBuff(actor, "tremor", 3, 2);
  const bucket = [];
  assert.equal(await ClashManager._wallSeismicBlast(actor, { bucket }), 1);
  assert.equal(actor.system.chaosThresholds[0].percent, 53);
  assert.equal(actor.system.buffs[0].stacks, 1);
  await ClashManager._reduceBuffStacks(actor, "tremor", 1);
  assert.equal(actor.system.buffs.length, 0);
  assert.equal(actor.name, "原名");
  assert.equal(actor.type, "character");
});

test("拼点双方的胜利计数和理智分开更新，姓名保持不变", async () => {
  const a = unit("character"), b = unit("npc");
  await ClashManager._applySanityFromClash(a, b);
  assert.equal(a.getFlag("limbusCompany_FVTT", "clashWinsThisRound"), 1);
  assert.equal(a.system.sanity.value, 10);
  assert.equal(b.system.sanity.value, -10);
  assert.equal(b.type, "npc");
  assert.equal(a.name, "原名");
  assert.equal(b.name, "原名");
});

test("命中时黎明之火写入目标烧伤，连续叠加不影响双方名称和类型", async () => {
  const { CustomBuffRegistry } = await import("../module/helpers/custom-buffs.mjs");
  const user = unit("character"), target = unit("npc");
  const buff = CustomBuffRegistry.get("dawnFire");
  await buff.onHit(user, { stacks: 10 }, { target });
  await buff.onHit(user, { stacks: 20 }, { target });
  assert.deepEqual(user.system.buffs, []);
  const burn = target.system.buffs[0];
  assert.equal(burn.type, "burn");
  assert.equal(burn.name, "烧伤");
  assert.equal(burn.stacks, 2);
  assert.equal(burn.intensity, 4);
  assert.equal(target.type, "npc");
  assert.equal(target.name, "原名");
});

test("更新时保留显式的无效名称交给核心校验，未提供名称则不生成名称或类型", t => {
  const parent = t.mock.method(Actor, "cleanData", data => {
    if (Object.hasOwn(data, "name") && data.name === undefined) throw new Error("name: may not be undefined");
    return data;
  });
  const state = { creation: false, model: unit("character"), diff: {} };
  const patch = { system: { sanity: { value: 12 } } };
  assert.deepEqual(LimbusActor.cleanData(structuredClone(patch), {partial: true}, state), patch);
  assert.deepEqual(LimbusActor.cleanData(structuredClone(patch)), patch);
  assert.throws(() => LimbusActor.cleanData({ name: undefined }, {partial: true}, state), /name: may not be undefined/);
  assert.equal(parent.mock.callCount(), 3);
});

test("添加无图状态时保留名字和层数，图标字段不再保存推测路径", async () => {
  const actor = unit("character");
  await ClashManager._addBuff(actor, "丹田", 2, 3);
  const buff = actor.system.buffs[0];
  assert.equal(buff.name, "丹田");
  assert.equal(buff.intensity, 2);
  assert.equal(buff.stacks, 3);
  assert.equal(buff.icon, "");
});
