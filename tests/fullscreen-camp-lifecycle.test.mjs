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

test("营地开场放大三倍，篝火归位与金线上下展开同步，中断后解除裁切", async t => {
  const { campOpening } = await import("../module/sheets/camp-opening.mjs");
  const { OPEN_MS } = await import("../module/sheets/fullscreen-motion.mjs");
  Object.assign(globalThis, {
    innerWidth: 1600, innerHeight: 900,
    matchMedia: () => ({ matches: false }),
    getComputedStyle: () => ({ color: "#905627" }),
  });
  t.after(() => {
    for (const key of ["innerWidth", "innerHeight", "matchMedia", "getComputedStyle"]) delete globalThis[key];
  });
  const runs = [];
  function animate(frames, options) {
    let cancel;
    const finished = new Promise((_, reject) => { cancel = () => reject(new Error("关闭窗口")); });
    const animation = { frames, options, finished, cancel,
      effect: { target: this, setKeyframes(next) { animation.frames = next; } } };
    runs.push(animation);
    return animation;
  }
  const svg = { cloneNode() {}, getBoundingClientRect: () => ({ left: 60, top: 5, width: 70, height: 70 }) };
  const mark = { animate, append() {}, style: {}, querySelector: () => ({ animate }) };
  const layer = { querySelector: () => mark, querySelectorAll: () => [{ animate }, { animate }] };
  const stage = { animate, classList: new Set() };
  stage.classList.remove = stage.classList.delete;
  const intro = campOpening(stage, { querySelector: () => svg }, layer, OPEN_MS);
  const playing = intro.play();
  assert.ok(stage.inert && stage.classList.has("entering"));
  assert.equal(runs.length, 5);
  assert.ok(runs.every(a => a.options.duration === 1200));
  const [logo, , clip, top, bottom] = runs.map(a => a.frames);
  assert.equal(logo[1].transform, "translate(705px,410px) scale(3)");
  assert.equal(logo.at(-1).transform, "translate(0,0) scale(1)");
  for (const start of [clip[1], top[2], bottom[2]]) {
    assert.equal(start.offset, logo[2].offset);
    assert.equal(start.easing, logo[2].easing);
  }
  // 尺寸通知只校准落点，不取消动画或另起时间轴。
  intro.align();
  assert.ok(stage.inert && !layer.hidden);
  globalThis.innerWidth = 1920;
  intro.align();
  assert.equal(runs.length, 5);
  assert.equal(runs[0].frames[1].transform, "translate(865px,410px) scale(3)");
  intro.finish();
  await playing;
  assert.ok(!stage.inert && !stage.classList.has("entering") && layer.hidden);
});
