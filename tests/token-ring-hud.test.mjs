import test from "node:test";
import assert from "node:assert/strict";
import { TokenRingHUD as HUD } from "../module/helpers/token-ring-hud.mjs";

test("生命环跟随参战 Token，移动复用纹理，混乱状态变化时重绘", t => {
  const system = {
    hp: { value: 180, max: 269 }, sanity: { value: 0 },
    chaosThresholds: [20, 80, 50].map(percent => ({ percent })),
    buffs: [{ type: "ammo", stacks: 16, icon: "ammo.webp" }],
  };
  const token = {
    actor: { type: "character", system }, document: { id: "pc" },
    center: { x: 30, y: 50 }, mesh: { sort: 7, sortLayer: 700 },
  };
  const primary = {
    addChild(box) { box.parent = this; },
    removeChild(box) { box.parent = null; },
  };
  class Container {
    scale = { set: n => this.size = n };
    position = { set: (x, y) => this.center = [x, y] };
    removeChildren() { return []; }
    destroy() { this.destroyed = true; }
  }
  globalThis.PIXI = { Container };
  globalThis.canvas = { primary, grid: { size: 150 } };
  globalThis.game = { combat: { started: true, combatants: [] } };
  t.after(() => {
    delete globalThis.PIXI;
    delete globalThis.canvas;
    delete globalThis.game;
  });
  const paint = t.mock.method(HUD, "_paint", () => {});
  HUD.draw(token);
  assert.equal(token._limbusRing, undefined);
  game.combat.combatants.push({ tokenId: "pc" });
  HUD.draw(token);
  const box = token._limbusRing;
  assert.ok(box.sort > token.mesh.sort);
  assert.equal(box.size, 1.5);
  const [, state, thresholds, buffs] = paint.mock.calls[0].arguments;
  assert.deepEqual(state, { hp: 180, max: 269, san: 0 });
  assert.deepEqual(thresholds.map(v => v.percent), [80, 50, 20]);
  assert.equal(buffs[0].stacks, 16);
  assert.equal(buffs[0].path, "ammo.webp");
  token.center.x = 100;
  HUD.draw(token);
  assert.deepEqual(box.center, [100, 50]);
  assert.equal(paint.mock.callCount(), 1);
  system.chaosThresholds[0].triggered = true;
  HUD.draw(token);
  assert.equal(paint.mock.calls[1].arguments[2][2].triggered, true);
  // 同图标、同层数，仅切换生效回合也必须刷新。
  assert.equal(buffs[0].pending, false);
  for (const turn of ["下回合", "本回合"]) {
    system.buffs[0].whenAdded = turn;
    HUD.draw(token);
    assert.equal(paint.mock.calls.at(-1).arguments[3][0].pending, turn === "下回合");
  }
  assert.equal(paint.mock.callCount(), 4);
  token.actor.type = "npc";
  token.actor.hasSanity = false;
  HUD.draw(token);
  assert.deepEqual(paint.mock.calls.at(-1).arguments[1], { hp: 180, max: 269, san: null });
  token.actor.hasSanity = true;
  HUD.draw(token);
  assert.equal(paint.mock.calls.at(-1).arguments[1].san, 0);
  system.buffs.push({ type: "custom", name: "丹田", stacks: 3, icon: "systems/limbusCompany_FVTT/assets/icons/Buff_icon/Custom_buffs/丹田.webp" });
  HUD.draw(token);
  const custom = paint.mock.calls.at(-1).arguments[3][1];
  assert.equal(custom.path, "");
  assert.equal(custom.stacks, 3);
  game.combat.started = false;
  HUD.draw(token);
  assert.ok(box.destroyed);
  assert.equal(token._limbusRing, undefined);
});

test("血条沿折角循环流动，低血量变红，空血停止绘制流动层", t => {
  const noop = () => {};
  const ctx = {
    scale: noop, translate: noop, save: noop, restore: noop,
    beginPath: noop, moveTo: noop, lineTo: noop, closePath: noop,
    fill: noop, stroke: noop, clip: noop, clearRect: noop,
    createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    putImageData: noop, rotate: noop, arc: noop,
    createLinearGradient: () => ({ addColorStop: noop }),
    createRadialGradient: () => ({ addColorStop: noop }),
  };
  globalThis.document = { createElement: () => ({ getContext: () => ctx }) };
  const ticks = new Set();
  globalThis.canvas = { app: { ticker: { add: fn => ticks.add(fn), remove: fn => ticks.delete(fn) } } };
  class Mesh {
    position = { set: noop };
    constructor(texture, vertices, uv) {
      this.vertices = vertices;
      this.uvBuffer = { data: uv, update: noop };
    }
    once(name, fn) { this.destroy = fn; }
  }
  class Sprite {
    position = { set: noop };
    scale = { set: noop };
    once() {}
  }
  globalThis.Path2D = class {};
  globalThis.PIXI = { Texture: { from: image => image }, SimpleMesh: Mesh, Sprite };
  t.after(() => {
    delete globalThis.Path2D;
    delete globalThis.document;
    delete globalThis.canvas;
    delete globalThis.PIXI;
  });
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const meshes = [];
  const box = { visible: true, addChild(child) { if (child instanceof Mesh) meshes.push(child); } };
  const draw = hp => HUD._paint(box, { hp, max: 100, san: 0 }, [], []);
  draw(0);
  // 无图状态仍画层数，不能让 PIXI.Sprite.from 加载空地址。
  HUD._paint(box, { hp: 0, max: 100, san: 0 }, [], [{ path: "", stacks: 3, intensity: 2 }]);
  assert.equal(ticks.size, 0);
  draw(30);
  assert.equal(meshes.length, 2);
  assert.equal(ticks.size, 1);
  for (const mesh of meshes) {
    assert.equal(mesh.tint, 0xff7474);
    assert.equal(mesh.vertices.length, 20);
  }
  const [tick] = ticks;
  const offsets = () => meshes.map(mesh => mesh.uvBuffer.data[0]);
  const start = offsets();
  now = 250;
  tick();
  assert.notDeepEqual(offsets(), start);
  for (const mesh of meshes) {
    const uv = mesh.uvBuffer.data;
    assert.ok(Math.abs(uv.at(-2) - uv[0] - 0.5) < 1e-6);
  }
  meshes[0].destroy();
  assert.equal(ticks.size, 0);
});
