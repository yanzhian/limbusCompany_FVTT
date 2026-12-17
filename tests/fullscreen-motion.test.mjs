import test from "node:test";
import assert from "node:assert/strict";
import { captureSheetView, panSheetView, playSheetMotion, OPEN_MS, CLOSE_MS } from "../module/sheets/fullscreen-motion.mjs";

function stage() {
  const moves = [];
  const view = {
    ready: true, scene: { id: "street" }, app: { screen: { width: 1600, height: 900 } },
    stage: { pivot: { x: 1200, y: 780 }, scale: { x: .8 } },
    animatePan(p) {
      moves.push(p);
      this.stage.pivot.x = p.x;
      this.stage.pivot.y = p.y;
      this.stage.scale.x = p.scale;
    },
  };
  const selected = { visible: true, controlled: true, center: { x: 900, y: 400 }, w: 100, h: 100 };
  const actor = { getActiveTokens: () => [{ ...selected, controlled: false, center: { x: 0, y: 0 } }, selected] };
  return { actor, selected, view, moves };
}

test("双击优先聚焦指定 Token，按新缩放比例定位，关闭还原打开前的位置和倍率", () => {
  const { actor, view, moves } = stage();
  const token = { visible: true, center: { x: 700, y: 800 }, w: 110, h: 120 };
  const snapshot = captureSheetView(actor, token, view);
  panSheetView(snapshot, false, OPEN_MS, view);
  const { x, y, scale } = moves[0];
  assert.ok(scale > .8);
  assert.equal(Math.round(800 + (token.center.x - x) * scale), 400);
  assert.equal(Math.round(450 + (token.center.y - y) * scale), 288);
  view.stage.pivot.x = 555;
  panSheetView(snapshot, true, CLOSE_MS, view);
  assert.deepEqual(moves[1], { x: 1200, y: 780, scale: .8, duration: CLOSE_MS });
});

test("C 键优先选中的可见 Token；无目标、画布未就绪或切场景后不移动镜头", () => {
  const { actor, selected, view, moves } = stage();
  const snapshot = captureSheetView(actor, undefined, view);
  assert.deepEqual(snapshot, captureSheetView(actor, selected, view));
  assert.equal(captureSheetView({ getActiveTokens: () => [] }, null, view), null);
  assert.equal(captureSheetView(actor, { ...selected, visible: false }, view), null);
  view.scene = { id: "room" };
  panSheetView(snapshot, true, CLOSE_MS, view);
  assert.equal(moves.length, 0);
  view.ready = false;
  assert.equal(captureSheetView(actor, selected, view), null);
});

function motionHarness(t) {
  const left = { style: { removeProperty(name) { delete this[name]; } } };
  const right = { style: { ...left.style } };
  const root = { isConnected: true, dataset: {}, querySelector: selector => selector === ".lc-left" ? left : right };
  const sheet = { _fullscreenRoot: root };
  let next;
  t.after(() => {
    sheet._motion?.cancel();
    delete globalThis.requestAnimationFrame;
    delete globalThis.cancelAnimationFrame;
    delete globalThis.window;
    delete globalThis.canvas;
  });
  globalThis.requestAnimationFrame = fn => { next = fn; return 1; };
  globalThis.cancelAnimationFrame = () => {};
  globalThis.window = { innerWidth: 1600, matchMedia: () => ({ matches: false }) };
  return { sheet, left, right, next: time => next(time) };
}

test("角色卡展开时左栏只淡入，右栏滑入并回弹，关闭沿原路径返回", async t => {
  const { sheet, left, right, next } = motionHarness(t);
  const opening = playSheetMotion(sheet, true);
  next(0);
  assert.equal(left.style.opacity, 0);
  assert.match(right.style.transform, /100%/);
  next(OPEN_MS / 2);
  const middle = right.style.transform;
  assert.ok(left.style.opacity > 0 && left.style.opacity < 1);
  assert.equal(left.style.transform, undefined);
  next(OPEN_MS * .70);
  assert.match(right.style.transform, /\+ [1-9]/);
  next(OPEN_MS * .78);
  assert.match(right.style.transform, /\+ -/);
  next(OPEN_MS);
  await opening;
  assert.equal(right.style.transform, undefined);
  const closing = playSheetMotion(sheet, false);
  next(1000);
  next(1000 + CLOSE_MS / 2);
  assert.equal(right.style.transform, middle);
  next(1000 + CLOSE_MS);
  await closing;
  assert.equal(left.style.opacity, 0);
  assert.equal(right.style.opacity, 0);
  assert.equal(sheet._motion, null);
});

test("打开到一半就关闭，面板和镜头一起缩短回程，恢复最初视野", async t => {
  const { sheet, right, next } = motionHarness(t);
  const { view, actor, moves } = stage();
  globalThis.canvas = view;
  sheet._sheetView = captureSheetView(actor);
  const opening = playSheetMotion(sheet, true);
  next(0);
  next(OPEN_MS / 2);
  const middle = right.style.transform;
  const closing = playSheetMotion(sheet, false);
  await opening;
  assert.equal(right.style.transform, middle);
  assert.deepEqual(moves[1], { x: 1200, y: 780, scale: .8, duration: CLOSE_MS / 2 });
  next(500);
  next(500 + CLOSE_MS / 2);
  await closing;
  assert.equal(right.style.opacity, 0);
  assert.equal(sheet._motion, null);
});
