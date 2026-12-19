import test from "node:test";
import assert from "node:assert/strict";

globalThis.Application = globalThis.ItemSheet = globalThis.Item = class {};
globalThis.foundry = { abstract: { TypeDataModel: class {} } };
globalThis.ActorSheet = class {
  closed = 0;
  async close(options) {
    assert.ok(options.force);
    assert.equal(options.submit, false);
    this.closed++;
    // 模拟 V1 延迟关闭，且未移除全屏表单。
    await this.waitForClose;
  }
};
const { LimbusFullscreenCampSheet } = await import("../module/sheets/fullscreen-camp.mjs");

function mount(sheet) {
  const actions = [];
  const uuid = "Actor.camp.Item.a";
  const item = { sheet: { render: () => actions.push("open") } };
  const actor = sheet.actor = { uuid: "Actor.camp", items: new Map([["a", item]]) };
  const tile = new EventTarget();
  tile.dataset = { placementIdx: "0", itemUuid: uuid };
  tile.setAttribute = key => { if (key === "aria-pressed") actions.push("select"); };
  const node = new EventTarget();
  node.dataset = { grid: "wh" };
  node.querySelectorAll = () => [tile];
  const host = { classList: { remove() {} }, style: {}, remove() { root.isConnected = false; } };
  const root = sheet._root = {
    isConnected: true, closest: () => host, querySelectorAll: () => [node], querySelector: () => null,
  };
  sheet._el = { popup: { hidden: true } };
  sheet._events = new AbortController();
  sheet._grids = new Map([["wh", { key: "wh", actor, cols: 1, rows: 1, list: [{ uuid }] }]]);
  sheet._send = msg => actions.push(msg.action);
  sheet._bindGrid(node);
  function interact() {
    for (const keys of [{}, { altKey: true }, { ctrlKey: true }]) {
      tile.dispatchEvent(Object.assign(new Event("pointerdown"), { button: 0, ...keys }));
    }
    tile.dispatchEvent(new Event("dblclick"));
  }
  return { root, interact, actions };
}

test("关闭营地立即停用旧格子，重复关闭只执行一次，重开后仅新格子响应", async () => {
  const sheet = new LimbusFullscreenCampSheet();
  const old = mount(sheet);
  const expected = ["select", "pin", "move", "open"];
  old.interact();
  assert.deepEqual(old.actions, expected);
  let finish;
  sheet.waitForClose = new Promise(resolve => { finish = resolve; });
  const closing = sheet.close();
  assert.equal(closing, sheet.close());
  assert.ok(old.root.inert);
  old.interact();
  await Promise.resolve();
  assert.equal(sheet.closed, 1);
  old.interact();
  finish();
  await closing;
  assert.equal(old.root.isConnected, false);
  assert.equal(sheet._root, null);
  assert.equal(sheet._el, null);
  old.interact();
  const current = mount(sheet);
  old.interact();
  assert.deepEqual(old.actions, expected);
  assert.deepEqual(current.actions, []);
  current.interact();
  assert.deepEqual(current.actions, expected);
  await sheet.close();
});

test("关闭时正在替换的营地表单不会重新绑定或残留", async () => {
  const sheet = new LimbusFullscreenCampSheet();
  const old = mount(sheet);
  const incoming = { matches: () => true, isConnected: true, closest: () => null,
    querySelectorAll: () => [], remove() { this.isConnected = false; } };
  sheet._nextCamp = { force: true };
  sheet._drawingCamp = Promise.resolve().then(() => {
    old.root.isConnected = false;
    sheet.activateListeners([incoming]);
  });
  await sheet.close();
  assert.equal(sheet._nextCamp, null);
  assert.ok(incoming.inert);
  assert.equal(incoming.isConnected, false);
  old.interact();
  assert.deepEqual(old.actions, []);
});
