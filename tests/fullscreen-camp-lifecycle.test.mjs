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

function mount(sheet, placement) {
  const actions = [];
  const uuid = "Actor.camp.Item.a";
  const item = { sheet: { render: () => actions.push("open") } };
  const actor = sheet.actor = { id: "camp", uuid: "Actor.camp", items: new Map([["a", item]]) };
  const tile = new EventTarget();
  tile.dataset = { placementIdx: "0", itemUuid: uuid };
  tile.setAttribute = key => { if (key === "aria-pressed") actions.push("select"); };
  const node = new EventTarget();
  node.dataset = { grid: "wh" };
  node.querySelectorAll = () => [tile];
  node.querySelector = () => tile;
  const host = { classList: { remove() {} }, style: {}, remove() { root.isConnected = false; } };
  const root = sheet._root = {
    isConnected: true, closest: () => host, querySelectorAll: () => [node], querySelector: () => null,
  };
  sheet._el = { popup: { hidden: true } };
  sheet._events = new AbortController();
  sheet._grids = new Map([["wh", { key: "wh", actor, cols: 12, rows: 12, list: [placement ?? { uuid }] }]]);
  if (placement) {
    tile.style = { gridRow: `${placement.y + 1} / span ${placement.h}` };
  } else sheet._send = msg => actions.push(msg.action);
  sheet._bindGrid(node);
  function drop(x, y) {
    node.closest = selector => selector === ".cg-cell" ? { dataset: { x, y } } : null;
    const dataTransfer = { getData: () => JSON.stringify({ type: "Item", uuid }) };
    node.dispatchEvent(Object.assign(new Event("drop"), { dataTransfer }));
  }
  function interact() {
    for (const keys of [{}, { altKey: true }, { ctrlKey: true }]) {
      tile.dispatchEvent(Object.assign(new Event("pointerdown"), { button: 0, ...keys }));
    }
    tile.dispatchEvent(new Event("dblclick"));
  }
  return { root, interact, actions, drop, tile };
}

function playerCamp(t) {
  const sheet = new LimbusFullscreenCampSheet();
  const requests = [];
  globalThis.game = { user: { id: "pl" }, users: { activeGM: { id: "gm" } },
    socket: { emit: (_, msg) => requests.push(msg) } };
  globalThis.ui = { notifications: { warn() {} } };
  globalThis.Handlebars = { escapeExpression: s => s };
  foundry.utils = { randomID: () => String(requests.length + 1) };
  const placement = { uuid: "Actor.camp.Item.a", x: 0, y: 4, w: 3, h: 2, rotated: false };
  sheet.rendered = true;
  let view = mount(sheet, placement);
  sheet.render = () => {
    sheet._releaseCamp();
    view = mount(sheet, placement);
  };
  t.after(() => sheet.close());
  return { sheet, placement, requests, drop: y => view.drop(0, y), row: () => view.tile.style.gridRow };
}

test("松手当帧显示新格，不改文档，重绘和上一笔确认不会打断连续挪位", t => {
  const { sheet, placement, requests, drop, row } = playerCamp(t);
  drop(1);
  assert.equal(row(), "2 / span 2");
  assert.equal(placement.y, 4);
  sheet.render();
  assert.equal(row(), "2 / span 2");
  drop(6);
  assert.equal(row(), "7 / span 2");
  assert.equal(requests.length, 2);
  placement.y = 1;
  sheet.render();
  assert.equal(row(), "7 / span 2");
  placement.y = 6;
  sheet.render();
  assert.equal(row(), "7 / span 2");
  placement.y = 4;
  sheet.render();
  assert.equal(row(), "5 / span 2");
});

test("其他玩家挪动同一物品、GM 拒绝或关闭营地时撤销本地预览", async t => {
  const { sheet, placement, requests, drop, row } = playerCamp(t);
  drop(1);
  placement.y = 8;
  sheet.render();
  assert.equal(row(), "9 / span 2");
  drop(2);
  assert.equal(row(), "3 / span 2");
  await LimbusFullscreenCampSheet.handleGridMessage({ ...requests.at(-1), action: "notice", message: "落点已占用" });
  assert.equal(row(), "9 / span 2");
  drop(0);
  assert.equal(row(), "1 / span 2");
  await sheet.close();
  sheet.render();
  assert.equal(row(), "9 / span 2");
});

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

test("旧模板没有开场节点时仍在每次打开营地播放一次，刷新不重播", async t => {
  const sheet = new LimbusFullscreenCampSheet();
  const previous = globalThis.document;
  globalThis.document = { styleSheets: [{ href: new URL("../styles/fullscreen-camp.css", import.meta.url).href }] };
  t.after(() => { globalThis.document = previous; });
  t.mock.method(Object.getPrototypeOf(LimbusFullscreenCampSheet.prototype), "_render", async function () {
    const { root } = mount(this);
    root.contains = () => false;
    this.element = [{ classList: { add() {} } }];
    this.rendered = true;
  });
  sheet.bringToTop = () => {};
  let finish;
  const pending = new Promise(resolve => { finish = resolve; });
  const play = t.mock.method(sheet, "_playCampOpening", () => pending);
  // 窗口等待 _render 返回才显示，开场不能占住这个 Promise。
  const shown = sheet._render(true);
  const first = await Promise.race([shown.then(() => "shown"), new Promise(resolve => setImmediate(() => resolve("blocked")))]);
  finish();
  assert.equal(first, "shown");
  assert.equal(play.mock.callCount(), 1);
  await sheet._render(false);
  await sheet._render(true);
  assert.equal(play.mock.callCount(), 1);
  await sheet.close();
  await sheet._render(true);
  assert.equal(play.mock.callCount(), 2);
  await sheet.close();
});

function animationClock(t) {
  const callbacks = new Map();
  let id = 0, now = 0;
  const previous = globalThis.document;
  Object.assign(globalThis, {
    document: { hidden: false },
    innerWidth: 1600, innerHeight: 900,
    matchMedia: () => ({ matches: true }),
    getComputedStyle: () => ({ color: "#905627" }),
    requestAnimationFrame: fn => { callbacks.set(++id, fn); return id; },
    cancelAnimationFrame: handle => callbacks.delete(handle),
  });
  t.after(() => {
    globalThis.document = previous;
    for (const key of ["innerWidth", "innerHeight", "matchMedia", "getComputedStyle",
      "requestAnimationFrame", "cancelAnimationFrame"]) delete globalThis[key];
  });
  return (frames = 1, step = 20) => {
    for (let i = 0; i < frames; i++) {
      now += step;
      const current = [...callbacks.values()];
      callbacks.clear();
      for (const callback of current) callback(now);
    }
    return callbacks.size;
  };
}

test("营地已挂载但窗口仍隐藏时不计入开场时间，画出底色后再播放，关闭可取消等待", async t => {
  const { waitForCampPaint } = await import("../module/sheets/fullscreen-camp.mjs");
  const tick = animationClock(t);
  const controller = new AbortController();
  let visible = false;
  const root = { isConnected: true, checkVisibility: () => visible };
  const wait = () => waitForCampPaint(root, { offsetWidth: 69 }, controller.signal);
  const ready = wait();
  assert.equal(tick(120), 1);
  visible = true;
  assert.equal(tick(), 1);
  assert.equal(tick(), 0);
  await ready;
  visible = false;
  const cancelled = wait();
  controller.abort();
  assert.equal(tick(), 0);
  await cancelled;
});

test("打开营地主动播放三倍篝火，缩放与裁切同步，窗口变化不重播，关闭立即解除裁切", async t => {
  const { campOpening } = await import("../module/sheets/camp-opening.mjs");
  const { OPEN_MS } = await import("../module/sheets/fullscreen-motion.mjs");
  const tick = animationClock(t);
  const svg = { cloneNode() {}, getBoundingClientRect: () => ({ left: 60, top: 5, width: 70, height: 70 }) };
  const mark = { append() {}, style: {}, querySelector: () => ({ style: {} }) };
  const seams = [{ style: {} }, { style: {} }];
  const layer = { querySelector: () => mark, querySelectorAll: () => seams };
  const stage = { isConnected: true, classList: new Set(),
    style: { setProperty(k, v) { this[k] = v; }, removeProperty(k) { delete this[k]; } } };
  stage.classList.remove = stage.classList.delete;
  const intro = campOpening(stage, { querySelector: () => svg }, layer, OPEN_MS);
  const playing = intro.play({ manual: true });
  tick(20);
  assert.ok(stage.inert && !layer.hidden);
  assert.equal(mark.style.transform, "translate3d(705px,410px,0) scale(3)");
  assert.equal(stage.style["clip-path"], "inset(50% 0)");
  globalThis.innerWidth = 1920;
  intro.align();
  tick();
  assert.equal(mark.style.transform, "translate3d(865px,410px,0) scale(3)");
  tick(20);
  const inset = parseFloat(stage.style["clip-path"].slice(6));
  assert.ok(inset > 0 && inset < 50);
  for (const [i, line] of seams.entries()) {
    const shift = parseFloat(line.style.transform.slice(11));
    assert.equal(shift, (i ? 1 : -1) * (50 - inset));
  }
  assert.equal(tick(19), 1);
  assert.equal(tick(), 0);
  await playing;
  assert.ok(!stage.inert && !stage.classList.has("entering") && layer.hidden);
  const replay = intro.play({ manual: true });
  tick(2, 1800);
  assert.ok(stage.inert);
  intro.finish();
  await replay;
  assert.ok(!stage.inert && !stage.style["clip-path"] && layer.hidden);
});

test("整箱转移的连续物品通知每帧只刷新一次，关闭时取消未执行的刷新", async t => {
  const tick = animationClock(t);
  const sheet = new LimbusFullscreenCampSheet();
  sheet.rendered = true;
  sheet.render = t.mock.fn();
  for (let i = 0; i < 82; i++) sheet._scheduleInventoryRefresh();
  assert.equal(sheet.render.mock.callCount(), 0);
  tick();
  assert.equal(sheet.render.mock.callCount(), 1);
  sheet._scheduleInventoryRefresh();
  await sheet.close();
  tick();
  assert.equal(sheet.render.mock.callCount(), 1);
});
