import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { dragEventData, previewItem } from "../module/helpers/foundry-compat.mjs";
import { isWithinInteractRange } from "../module/helpers/proximity.mjs";

// 装载真实系统入口，只提供命名空间下的面板和模板 API。旧入口由 npc-type.test 覆盖。
const init = [], hooks = new Map(), actorSheets = [], itemSheets = [], templates = [];
const noop = () => {};
globalThis.Actor = class {};
globalThis.Item = class {};
globalThis.foundry = {
  abstract: { TypeDataModel: class {} },
  utils: { deepClone: structuredClone },
  appv1: { api: { Application: class {} }, sheets: { ActorSheet: class {}, ItemSheet: class {} } },
  documents: { collections: {
    Actors: { registerSheet: (...args) => actorSheets.push(args) },
    Items: { registerSheet: (...args) => itemSheets.push(args) },
  } },
  applications: {
    handlebars: { loadTemplates: async paths => templates.push(...paths) },
    ux: { TextEditor: { implementation: { getDragEventData: event => event.payload } } },
  },
};
globalThis.CONFIG = { Actor: {}, Item: {}, Combat: { initiative: {} }, Canvas: {} };
globalThis.Hooks = {
  once: (name, fn) => { if (name === "init") init.push(fn); },
  on: (name, fn) => hooks.set(name, [...(hooks.get(name) ?? []), fn]),
};
globalThis.window = { addEventListener: noop };
globalThis.Handlebars = { registerHelper: noop };
globalThis.game = { settings: { register: noop, get: noop }, socket: { on: noop }, keybindings: { register: noop }, user: {} };
await import("../module/limbusCompany_FVTT.mjs");
for (const fn of init) await fn();
const { ClashManager } = await import("../module/helpers/clash.mjs");
const { ClashVFX } = await import("../module/helpers/clash-vfx.mjs");
const { ClashKnockback } = await import("../module/helpers/knockback.mjs");
const { TokenActions } = await import("../module/helpers/token-actions.mjs");

test("命名空间下初始化全部角色卡与物品卡，预载所有现存模板", () => {
  assert.equal(actorSheets.length, 10);
  assert.ok(actorSheets.every(([, cls]) => cls.prototype instanceof foundry.appv1.sheets.ActorSheet));
  assert.equal(itemSheets.length, 1);
  assert.ok(itemSheets[0][1].prototype instanceof foundry.appv1.sheets.ItemSheet);
  const dir = new URL("../templates/", import.meta.url);
  const paths = templates.map(path => path.replace("systems/limbusCompany_FVTT/templates/", ""));
  assert.deepEqual(paths.sort(), readdirSync(dir, { recursive: true }).filter(p => p.endsWith(".hbs")).sort());
  assert.ok(paths.every(path => existsSync(new URL(path, dir))));
});

test("物品拖放优先使用配置实现，兼容原生与封装事件；预览不创建或修改世界物品", t => {
  const event = { payload: { type: "Item", uuid: "Item.1" } };
  assert.equal(dragEventData(event), event.payload);
  assert.equal(dragEventData({ originalEvent: event }), event.payload);
  const cls = CONFIG.Item.documentClass;
  const original = { _id: "source", system: { quantity: 4 } };
  t.after(() => { CONFIG.Item.documentClass = cls; });
  CONFIG.Item.documentClass = class {
    static create() { assert.fail("不能调用世界写入 API"); }
    constructor(data) {
      assert.equal(data._id, undefined);
      data.system.quantity++;
      this.sheet = { render: (open, options) => [open, options.editable] };
    }
  };
  assert.deepEqual(previewItem(original), [true, false]);
  assert.deepEqual(original, { _id: "source", system: { quantity: 4 } });
});

const render = (root, flags) => {
  const message = { id: "id", flags: { limbusCompany_FVTT: flags } };
  for (const fn of hooks.get("renderChatMessageHTML")) fn(message, root);
};
const dom = nodes => ({ querySelectorAll: selector => nodes[selector] ? [nodes[selector]] : [] });
const button = () => Object.assign(new EventTarget(), { dataset: {} });
const click = node => node.dispatchEvent(new Event("click"));
const settle = () => new Promise(resolve => setImmediate(resolve));

test("只注册 HTML 钩子，无 flags 的先攻折叠可展开，旧包装与原生重复渲染只响应一次", () => {
  assert.equal(hooks.get("renderChatMessageHTML").length, 1);
  assert.ok(!hooks.has("renderChatMessage"));
  const label = { textContent: "▼ 详情（2）" };
  const section = { style: { display: "none" }, classList: { contains: k => k === "limbus-detail-section" } };
  const row = Object.assign(button(), { querySelector: () => label, nextElementSibling: section });
  const root = dom({ ".limbus-detail-toggle-row": row });
  render([root]);
  render(root);
  click(row);
  assert.equal(label.textContent, "▲ 详情（2）");
  assert.equal(section.style.display, "");
  click(row);
  assert.equal(section.style.display, "none");
});

test("重绘后只执行最新一组结算，流血、双方伤害、追加伤害、反应顺序不变", async t => {
  const calls = [];
  for (const method of ["_beginTakeAgg", "_beginPanicAgg", "_flushTakeAgg", "_flushPanicAgg"]) t.mock.method(ClashManager, method, noop);
  for (const method of ["settleBleed", "runExtraDamage", "runSkillLaunches", "runReactionCheck"]) {
    t.mock.method(ClashManager, method, () => calls.push(method));
  }
  t.mock.method(ClashManager, "handleApplyDamage", (actor, damage) => calls.push([actor, damage]));
  const btn = button();
  const root = dom({ ".clash-btn-settle": btn, ".clash-btn-apply-damage": btn });
  for (const type of ["clash-resolve", "clash-block", "clash-counter"]) {
    const flags = { type, targetActorId: "d", damage: 9, defActorId: "d", atkActorId: "a",
      damageToDefActor: 9, damageToAtkActor: 6, skillLaunches: [{}], reactionCheck: {} };
    render(root, { ...flags, damage: 99 });
    render(root, flags);
    click(btn);
    await settle();
    assert.deepEqual(calls.splice(0), [
      "settleBleed", ["d", 9], ...(type === "clash-counter" ? [["a", 6]] : []),
      "runExtraDamage", "runSkillLaunches", "runReactionCheck",
    ]);
  }
  render(root);
  click(btn);
  await settle();
  assert.deepEqual(calls, []);
});

test("对抗、承受和扩散只走各自的入口，玩家和取消确认的 GM 不会重掷", async t => {
  const calls = [];
  for (const name of ["showRespondDialog", "handleDirectTake", "handleWeightTake", "redoClash", "redoDirectTake"]) {
    t.mock.method(ClashManager, name, () => calls.push(name));
  }
  const duel = button(), take = button(), spread = button(), redo = button();
  const root = dom({ ".clash-btn-clash": duel, ".clash-btn-take": take,
    ".clash-btn-weight-take": spread, ".clash-btn-redo": redo });
  render(root, { type: "clash-initiate" });
  render(root, { type: "clash-initiate" });
  click(duel);
  click(take);
  render(root, { type: "clash-weight-spread" });
  click(take);
  click(spread);
  assert.deepEqual(calls.splice(0), ["showRespondDialog", "handleDirectTake", "handleWeightTake"]);

  let confirmed = false;
  globalThis.Dialog = { confirm: async () => { calls.push("confirm"); return confirmed; } };
  t.after(() => { delete globalThis.Dialog; delete game.user.isGM; });
  render(root, { type: "clash-resolve", directRedo: {} });
  game.user.isGM = false;
  click(redo);
  assert.deepEqual(calls, []);
  game.user.isGM = true;
  click(redo);
  await settle();
  assert.deepEqual(calls.splice(0), ["confirm"]);
  confirmed = true;
  click(redo);
  await settle();
  render(root, { type: "clash-counter", redoData: {} });
  click(redo);
  await settle();
  assert.deepEqual(calls, ["confirm", "redoDirectTake", "confirm", "redoClash"]);
});

test("角色鉴定将消息样式写到 style，文档 type 不写数字", async () => {
  const { AttributeCheckDialog } = await import("../module/helpers/dice.mjs");
  globalThis.CONST = { CHAT_MESSAGE_STYLES: { OTHER: 0 } };
  globalThis.Roll = class { async evaluate() { this.terms = [{ results: [{ result: 1 }, { result: 99 }] }]; } };
  let result;
  globalThis.ChatMessage = { getSpeaker: noop, create: data => { result = data; } };
  await AttributeCheckDialog._executeRoll({ name: "测试" }, "智力", 2, 0, 0);
  assert.equal(result.style, 0);
  assert.ok(!("type" in result));
});

test("不同楼层的重叠 Token 不阻挡、不误选、不参与范围效果，V13 继续按平面计算", async t => {
  const actor = { id: "actor", type: "character", isOwner: true };
  const make = (id, level, x) => ({ id, actor, center: { x, y: 50 }, document: { level, x, y: 0 } });
  const first = make("1", "A", 50), other = make("2", "B", 150);
  globalThis.canvas = {
    ready: true, scene: { id: "map" }, level: { id: "A" }, grid: { size: 100 },
    dimensions: { sceneX: 0, sceneY: 0, sceneWidth: 500, sceneHeight: 500 },
    tokens: { placeables: [other, first], controlled: [first] },
  };
  t.after(() => delete globalThis.canvas);
  assert.equal(TokenActions.tokenOf(actor), first);
  assert.equal(TokenActions.tokenOf({ ...actor, token: other.document }), null);
  assert.equal(ClashManager._cellDist(first, other), Infinity);
  assert.equal(ClashKnockback._blocked(first, first.center, other.center), false);
  assert.equal(await ClashKnockback.approach(first, other), false);
  assert.equal(isWithinInteractRange({}, { token: other }).ok, false);
  delete canvas.level;
  delete first.document.level;
  delete other.document.level;
  assert.equal(ClashKnockback._blocked(first, first.center, other.center), true);
  assert.equal(ClashManager._cellDist(first, other), 1);
  assert.equal(isWithinInteractRange({}, { token: other }).ok, true);
});

test("演出广播携带楼层，不在另一楼层移动镜头，旧消息仍可播放", t => {
  globalThis.canvas = { scene: { id: "map" }, level: { id: "A" } };
  t.after(() => delete globalThis.canvas);
  let sent;
  const seen = [];
  game.socket.emit = (_, payload) => { sent = payload; };
  t.mock.method(ClashVFX, "panTo", point => seen.push(point));
  ClashVFX._emit({ type: "clashVfx", kind: "pan", point: { x: 2, y: 3 } });
  assert.equal(sent.levelId, "A");
  canvas.level.id = "B";
  ClashVFX.handleSocketMsg(sent);
  assert.equal(seen.length, 0);
  canvas.level.id = "A";
  ClashVFX.handleSocketMsg(sent);
  ClashVFX.handleSocketMsg({ ...sent, levelId: undefined });
  assert.equal(seen.length, 2);
});
