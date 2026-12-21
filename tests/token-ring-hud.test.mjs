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
  game.combat.started = false;
  HUD.draw(token);
  assert.ok(box.destroyed);
  assert.equal(token._limbusRing, undefined);
});
