import test from "node:test";
import assert from "node:assert/strict";

// 使用实际拼点循环，替代 Foundry 文档、掷骰及画布操作。
globalThis.Application = class {};
globalThis.Item = class {};
globalThis.foundry = { abstract: { TypeDataModel: class {} } };
const { ClashManager } = await import("../module/helpers/clash.mjs");
const { ClashTotalFX } = await import("../module/helpers/clash-total-fx.mjs");
const { ClashVFX } = await import("../module/helpers/clash-vfx.mjs");
const { ClashKnockback } = await import("../module/helpers/knockback.mjs");

test("平局、续拼及决胜轮双方各抽一次，最后连挥每击重新抽取", async t => {
  const rolls = [8, 2, 8, 2];
  globalThis.Roll = class { async evaluate() { this.total = rolls.shift(); } };
  const draws = [0, 1, 1, 0, 0, 0, 1, 1, 0];
  t.mock.method(Math, "random", () => draws.shift() * 0.75);
  const noop = () => {};
  for (const name of ["_applyActivitiesAndEquip", "_processBleed", "applyDiceRollMods", "_safeDocUpdate"]) {
    t.mock.method(ClashManager, name, noop);
  }
  t.mock.method(ClashManager, "_buildTotalParts", ({rollTotal}) => [{value: rollTotal}]);
  t.mock.method(ClashTotalFX, "_log", noop);
  const exchanges = [];
  t.mock.method(ClashTotalFX, "play", opt => exchanges.push([opt.decisive, opt.lost.def]));
  t.mock.method(ClashTotalFX, "playSolo", opt => {
    assert.equal(opt.label, ClashTotalFX.LABEL_DAMAGE);
    assert.equal(opt.side, "atk");
    assert.equal(opt.opponentDice, 3);
    return "final-hit";
  });
  t.mock.method(ClashKnockback, "repel", noop);
  for (const name of ["centerOf", "midPoint", "broadcastPan", "broadcastBurst"]) t.mock.method(ClashVFX, name, noop);
  const rounds = [];
  t.mock.method(ClashVFX, "broadcastClash", (_, __, opt) => rounds.push([opt.fxA.id, opt.fxD.id, opt.coin]));
  let swings;
  t.mock.method(ClashVFX, "broadcastStrike", (_, __, opt) => { swings = opt.fx.map(f => f.id); });
  const actor = () => ({system: {ap: {value: 1}}});
  const skill = family => ({system: {
    diceFormula: "3D6", vfxProjects: [1, 2].map(i => ({presetId: family + "-" + i})),
  }});
  const result = await ClashManager._runComboClash({
    atkActor: actor(), defActor: actor(), atkItem: skill("slash"), defItem: skill("strike"),
    atkCtx: {}, defCtx: {}, atkTotal0: 4, defTotal0: 4, atkFormula: "3D6", defFormula: "3D6",
  });
  assert.equal(result.rounds, 3);
  assert.deepEqual(exchanges, [[false, 0], [false, 0], [true, 1]]);
  assert.equal(result.totalFxId, "final-hit");
  assert.deepEqual(rounds, [
    ["slash-1", "strike-2", false],
    ["slash-2", "strike-1", false],
    ["slash-1", "strike-1", true],
  ]);
  assert.deepEqual(swings, ["slash-2", "slash-2", "slash-1"]);
  assert.equal(draws.length, 0);
});

test("拼点分段只带有效骰面，手动加值、改写的总值与旧消息保持原有口径", () => {
  const roll = {dice: [{results: [
    {result: 2, active: false}, {result: 4, discarded: true}, {result: 3, rerolled: true},
    {result: 1}, {result: 3, active: true}, {result: 2},
  ]}]};
  const data = {rollTotal: 24, baseFormula: "3D4+12", bonus: 3};
  const parts = ClashManager._buildTotalParts({...data, roll});
  assert.deepEqual(parts, [{name: "3D4+12", value: 21, pips: [1,3,2]}, {name: "加值", value: 3}]);
  assert.deepEqual(ClashManager._buildTotalParts({...data, roll: {total: 24}})[0],
    {name: "3D4+12", value: 21});
});
