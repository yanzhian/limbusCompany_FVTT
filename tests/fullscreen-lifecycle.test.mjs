import test from "node:test";
import assert from "node:assert/strict";

// 模拟 V1 外层窗口。重绘队列、钩子、快捷键与清理使用正式的全屏卡实现。
globalThis.Application = globalThis.ItemSheet = globalThis.Item = class {};
globalThis.foundry = { abstract: { TypeDataModel: class {} } };
globalThis.ActorSheet = class {
  actor = { uuid: "Actor.test" };
  rendered = true;
  closed = 0;
  async close(options) {
    assert.ok(options.force);
    assert.equal(options.submit, false);
    this.closed++;
    this.rendered = false;
  }
};
const { LimbusFullscreenSheet } = await import("../module/sheets/fullscreen-character.mjs");

function fixture() {
  const hooks = new Map();
  const frames = new Set();
  globalThis.Hooks = {
    on(name, fn) {
      assert.ok(!hooks.has(name));
      hooks.set(name, fn);
      return fn;
    },
    off(name, fn) {
      assert.equal(hooks.get(name), fn);
      hooks.delete(name);
    },
  };
  globalThis.requestAnimationFrame = (fn) => { frames.add(fn); return fn; };
  globalThis.cancelAnimationFrame = (fn) => frames.delete(fn);
  globalThis.window = new EventTarget();
  const sheet = new LimbusFullscreenSheet();
  const root = {
    isConnected: true,
    closest: () => null,
    querySelector: () => null,
    remove() { this.isConnected = false; },
  };
  sheet._fullscreenRoot = root;
  globalThis.document = { querySelectorAll: () => [root] };
  return { sheet, hooks, frames, root };
}

test("重绘时连续发生装备、卸下和状态修改，按顺序补绘最终值", async () => {
  const { sheet } = fixture();
  let value = 1;
  const seen = [];
  let finish;
  sheet._renderFullscreen = async () => {
    seen.push(value);
    if (seen.length === 1) await new Promise(resolve => { finish = resolve; });
  };
  const first = sheet._render(false);
  await Promise.resolve();
  value = 2;
  const second = sheet._render(false);
  value = 3;
  const last = sheet._render(false);
  finish();
  await Promise.all([first, second, last]);
  assert.deepEqual(seen, [1, 3]);
});

test("关闭中不插入新表单，重复关闭仅执行一次，重新打开可以刷新", async () => {
  const { sheet, root } = fixture();
  let finish;
  const seen = [];
  sheet._renderFullscreen = async (force) => {
    seen.push(force);
    if (seen.length === 1) await new Promise(resolve => { finish = resolve; });
  };
  const render = sheet._render(false);
  await Promise.resolve();
  const pending = sheet._render(false);
  const close = sheet.close();
  assert.equal(close, sheet.close());
  finish();
  await Promise.all([render, pending, close]);
  assert.equal(sheet.closed, 1);
  assert.equal(root.isConnected, false);
  await sheet._render(true);
  assert.deepEqual(seen, [false, true]);
});

test("绑定当前角色、Token 与物品，合并同帧更新，关闭时解除监听", async () => {
  const { sheet, frames, hooks } = fixture();
  const updates = [];
  sheet.render = (...args) => updates.push(args);
  sheet._watchFullscreen();
  sheet._watchFullscreen();
  hooks.get("updateActor")({ uuid: "Actor.other" });
  hooks.get("updateToken")({ actor: sheet.actor }, { x: 12 });
  assert.equal(frames.size, 0);
  hooks.get("updateToken")({ actor: sheet.actor }, { delta: { system: {} } });
  hooks.get("updateActor")(sheet.actor);
  hooks.get("deleteItem")({ parent: sheet.actor });
  assert.equal(frames.size, 1);
  for (const fn of frames) fn();
  frames.clear();
  assert.deepEqual(updates, [[false, { focus: false }]]);
  hooks.get("updateItem")({ parent: sheet.actor });
  assert.equal(frames.size, 1);
  await sheet.close();
  assert.equal(frames.size, 0);
  assert.equal(hooks.size, 0);
});

test("只在关联的外部背景卡修改或删除时刷新副标题", async () => {
  const background = { type: "background", uuid: "Compendium.world.backgrounds.Item.fix" };
  for (const name of ["updateItem", "deleteItem"]) {
    const { sheet, frames, hooks } = fixture();
    sheet.actor.system = { background: { uuid: background.uuid } };
    sheet._watchFullscreen();
    hooks.get(name)({ type: "background", uuid: "Item.other" });
    assert.equal(frames.size, 0);
    hooks.get(name)(background);
    assert.equal(frames.size, 1);
    await sheet.close();
  }
});

test("C 仅关闭最上面的全屏卡，不截取输入框或 Ctrl+C", async () => {
  const { sheet, root } = fixture();
  const event = {
    code: "KeyC", target: {}, preventDefault() {}, stopImmediatePropagation() {},
  };
  sheet._onSheetKey({ ...event, target: { isContentEditable: true } });
  sheet._onSheetKey({ ...event, target: { closest: () => ({}) } });
  sheet._onSheetKey({ ...event, ctrlKey: true });
  document.querySelectorAll = () => [root, {}];
  sheet._onSheetKey(event);
  assert.ok(!sheet._closingFullscreen);
  document.querySelectorAll = () => [root];
  sheet._onSheetKey(event);
  await sheet._closingFullscreen;
  assert.equal(sheet.closed, 1);
});
