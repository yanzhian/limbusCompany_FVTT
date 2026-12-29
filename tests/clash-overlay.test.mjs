import test from "node:test";
import assert from "node:assert/strict";
import { ClashTotalFX as FX } from "../module/helpers/clash-total-fx.mjs";
import { badgeSlot, skillPanel } from "../module/helpers/clash-overlay.mjs";
import { bandFrame, gapMs, dieLabel } from "../module/helpers/clash-painter.mjs";

function setup(t) {
  const sent = [];
  const env = {
    game: {
      userId: "gm",
      settings: { get: () => true },
      socket: { emit: (_, msg) => sent.push(structuredClone(msg)) },
    },
    Image: class {},
    document: {
      body: { append: (el) => (el.isConnected = true) },
      createElement: () => ({
        setAttribute() {},
        getContext() {
          return {};
        },
        remove() {
          this.isConnected = false;
        },
      }),
    },
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
  };
  Object.assign(globalThis, env);
  t.mock.method(FX, "_sleep", async () => {});
  t.after(() => {
    FX.clear();
    for (const key of Object.keys(env)) delete globalThis[key];
  });
  return sent;
}

const play = {
  atkParts: [{ value: 12 }, { value: 8 }],
  defParts: [{ value: 22 }, { value: -1 }],
  atkCoins: 2,
  defCoins: 2,
  atkDiceType: "unbreakable",
  startDice: () => [Promise.resolve(), Promise.resolve()],
};

test("实际交锋保留滚骰修正、累计破币和固定角度的独立进退场", async (t) => {
  setup(t);
  await FX.play(play);
  const view = FX._overlay;
  assert.equal(view.flatOut, Infinity);
  assert.equal(view.rows.atk.value, 20);
  assert.equal(view.rows.def.value, 21);
  assert.ok(Number.isFinite(view.rows.atk.breakAt));
  await FX.play({ ...play, startDice: null, lost: { atk: 1 } });
  assert.equal(view.rows.atk.broken, 1);
  await FX.play({ ...play, startDice: null, lost: { atk: 2 }, decisive: true });
  assert.equal(FX._overlay, view);
  assert.equal(view.rows.atk.broken, 2);
  assert.equal(view.rows.atk.breakAt, Infinity);
  assert.equal(view.winner, "def");
  assert.equal(view.cutAt, view.flatOut + gapMs);
  const sample = (time) => bandFrame(time, view.flatOut, view.cutAt, view.end);
  assert.equal(sample(view.flatOut - 50).band, "clash");
  assert.equal(sample(view.flatOut + 20).band, null);
  assert.equal(sample(view.cutAt + 50).band, "damage");
  assert.equal(view.totals, undefined);
  const id = await FX.playSolo({ side: "def", label: FX.LABEL_DAMAGE, parts: play.defParts });
  assert.equal(FX._overlay, view);
  await FX.damage({ def: 36 }, id);
  assert.deepEqual(view.totals, { def: 36 });
  assert.equal(view.rows.def.value, 21);
});

test("闪避成功和单方公式重投不切斜，过期的伤害广播不会覆盖新演出", async (t) => {
  setup(t);
  const old = await FX.play({ ...play, noBreak: true, decisive: true });
  const view = FX._overlay;
  assert.ok(Number.isFinite(view.flatOut));
  assert.equal(view.cutAt, Infinity);
  const id = await FX.playSolo({ reroll: true, parts: play.atkParts });
  assert.equal(view.el.isConnected, false);
  assert.equal(FX._overlay.cutAt, Infinity);
  await FX.handleSocketMsg({ type: "clashFxDamage", fxId: old, totals: { atk: 999 } });
  await FX._queue;
  assert.equal(FX._overlay.totals, undefined);
  await FX.damage({ atk: 0 }, id);
  assert.equal(FX._overlay.totals.atk, 0);
});

test("远端排队消费双方落定及真实伤害，不二次广播，反击分两侧显示", async (t) => {
  const sent = setup(t);
  const id = await FX.playSequence({
    order: ["atk", "def"],
    parts: { atk: play.atkParts, def: play.defParts },
    startDice: () => [Promise.resolve()],
  });
  await FX.damage({ atk: 7, def: 18 }, id);
  const messages = sent.splice(0);
  FX.clear();
  for (const msg of messages) await FX.handleSocketMsg(msg);
  await FX._queue;
  assert.deepEqual(FX._overlay.totals, { atk: 7, def: 18 });
  assert.equal(sent.length, 0);
  assert.equal(FX._remoteSignals.size, 0);
  await FX.handleSocketMsg({ type: "clashFxSettle", fxId: id, side: "def" });
  assert.equal(FX._remoteSignals.size, 0);
});

test("容量扩散有实际命中后才进伤害条，按累计值更新", async (t) => {
  setup(t);
  await FX.spreadOpen({ total: 17 });
  assert.equal(FX._overlay.cutAt, Infinity);
  await FX.spreadTick({ from: 17, to: 32, ms: 0 });
  assert.equal(FX._overlay.totals.atk, 32);
  const cutAt = FX._overlay.cutAt;
  await FX.spreadTick({ from: 32, to: 55, ms: 0 });
  assert.equal(FX._overlay.cutAt, cutAt);
  assert.equal(FX._overlay.totals.atk, 55);
  FX.spreadClose();
});

test("技能面板由本地 Token 坐标决定横竖站位，识别负面骰", () => {
  const row = skillPanel(
    { id: "d", document: { parent: { id: "s" } } },
    { name: "格挡", system: { category: "block" } },
    "20-2D8",
  );
  assert.equal(row.negative, true);
  assert.equal(row.faces, 8);
  assert.equal(row.scene, "s");
  const a = { x: 600, y: 300, size: 100 },
    b = { ...a, y: 550 };
  const slot = (point, other) => badgeSlot(point, other, { ...row, ap: 1 }, "atk", 1280, 760);
  assert.ok(slot(a, b).badgeX < a.x);
  assert.ok(slot(b, a).badgeX > b.x);
  assert.equal(slot(a, { ...a, x: 300 }).dir, 1);
  assert.equal(slot(a, { ...a, x: 900 }).badgeX, a.x);
});

test("Dice So Nice 未结束也在 1 秒揭骰，迟到的完成事件不会再发信号", async (t) => {
  const sent = setup(t);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const slow = FX._deferred();
  const [waiting, fast] = FX._wrapSignals([slow.promise, Promise.resolve()], ["atk", "def"], true, "dice");
  await fast;
  t.mock.timers.tick(999);
  await Promise.resolve();
  assert.deepEqual(
    sent.map((m) => m.side),
    ["def"],
  );
  t.mock.timers.tick(1);
  await waiting;
  slow.resolve();
  await Promise.resolve();
  assert.deepEqual(
    sent.map((m) => m.side),
    ["def", "atk"],
  );
  assert.ok(sent.every((m) => m.type === "clashFxSettle" && m.fxId === "dice"));
});

test("双方逐骰计数独立，胜方重放同一组骰面，实际结算伤害覆盖威力", async (t) => {
  const sent = setup(t);
  const stages = [];
  t.mock.method(FX, "_sfx", (key) => {
    if (key !== "add") return;
    const row = FX._overlay.rows.def;
    stages.push([dieLabel(row, row.remaining), row.value, row.ap]);
  });
  const panels = { atk: skillPanel(null, null, "2D4+8"), def: skillPanel(null, null, "5D4+20") };
  const atkParts = [{ value: 12, pips: [1, 3] }];
  const defParts = [{ value: 33, pips: [3, 1, 4, 2, 3] }, { value: 2 }];
  const startDice = () => {
    const row = FX._overlay.rows.def;
    assert.equal(dieLabel(row, row.remaining), "+5D4");
    assert.equal(row.value, 20);
    return [Promise.resolve(), Promise.resolve()];
  };
  await FX.play({ panels, atkParts, defParts, defCoins: 1, decisive: true, startDice });
  const view = FX._overlay;
  assert.equal(view.rows.atk.remaining, 0);
  assert.equal(view.rows.atk.value, 12);
  assert.equal(view.totals, undefined);
  assert.deepEqual(sent[0].defParts, defParts);
  const expected = [
    ["+4D4", 23, 1],
    ["+3D4", 24, 1],
    ["+2D4", 28, 1],
    ["+1D4", 30, 1],
    ["+0D4", 33, 1],
    ["+0D4", 35, 1],
  ];
  assert.deepEqual(stages, expected);
  stages.length = 0;
  const id = await FX.playSolo({ side: "def", parts: defParts, label: FX.LABEL_DAMAGE, startDice });
  assert.equal(view.replaying, true);
  assert.deepEqual(stages, expected);
  await FX.damage({ def: 68 }, id);
  assert.deepEqual(view.totals, { def: 68 });
  assert.equal(view.rows.def.value, 35);
});

test("负面骰逐颗扣除，缺少骰面时直接使用总值", async (t) => {
  setup(t);
  const row = skillPanel(null, null, "20 - 2d8");
  const parts = [{ value: 9, pips: [6, 5] }];
  FX._prepareRoll(row, parts);
  assert.equal(row.value, 20);
  const values = [];
  t.mock.method(FX, "_sfx", () => values.push([dieLabel(row, row.remaining), row.value]));
  await FX._roll(row, parts);
  assert.deepEqual(values, [
    ["-1D8", 14],
    ["-0D8", 9],
  ]);
  const legacy = [{ value: 13 }];
  FX._prepareRoll(row, legacy);
  assert.equal(dieLabel(row, row.remaining), "-2D8");
  await FX._roll(row, legacy);
  assert.equal(row.value, 13);
  assert.equal(row.remaining, 0);
  assert.equal(values.length, 2);
  assert.equal(dieLabel(skillPanel(null, null, "d12")), "+1D12");
  assert.equal(dieLabel(skillPanel(null, null, "16")), "—");
});

test("双方拼点、顺序播放和单方重投统一使用 1.5 倍逐骰节奏", async (t) => {
  setup(t);
  const parts = (count) => [{ value: count, pips: Array(count).fill(1) }];
  const intervals = () =>
    FX._sleep.mock.calls.map((c) => c.arguments[0]).filter((ms) => ms === 480 || ms === 720);
  for (const [atk, def] of [
    [2, 3],
    [3, 2],
    [5, 1],
    [2, 2],
    [1, 2],
  ]) {
    FX._sleep.mock.resetCalls();
    await FX.play({
      panels: { atk: skillPanel(null, null, atk + "D6"), def: skillPanel(null, null, def + "D4") },
      atkParts: parts(atk),
      defParts: parts(def),
      atkCoins: 6,
      defCoins: 4,
    });
    assert.deepEqual(intervals(), Array(atk + def - 2).fill(480));
    assert.equal(FX._overlay.rows.atk.value, atk);
    assert.equal(FX._overlay.rows.def.value, def);
  }
  FX._sleep.mock.resetCalls();
  await FX.playSequence({ parts: { atk: parts(3), def: parts(2) } });
  assert.deepEqual(intervals(), [480, 480, 480]);
  FX._sleep.mock.resetCalls();
  await FX.playSolo({ parts: parts(2), reroll: true });
  await FX.playSolo({ parts: parts(3) });
  assert.deepEqual(intervals(), [480, 480, 480]);
});

test("两骰伤害重放在本地与远端均以 1.5 倍跳动", async (t) => {
  const sent = setup(t);
  await FX.playSolo({ parts: [{ value: 12, pips: [5, 6] }], label: FX.LABEL_DAMAGE });
  const [start] = sent;
  assert.ok(FX._sleep.mock.calls.some(c => c.arguments[0] === 480));
  FX.clear();
  FX._sleep.mock.resetCalls();
  await FX.handleSocketMsg(start);
  await FX._queue;
  assert.ok(FX._sleep.mock.calls.some(c => c.arguments[0] === 480));
  assert.equal(FX._overlay.rows.atk.value, 12);
});

test("本骰不造成伤害时本地与远端都正常破币收线，跳过斜向伤害条", async (t) => {
  const sent = setup(t);
  await FX.play({ ...play, decisive: true, noDamage: true, startDice: null });
  const check = () => {
    const view = FX._overlay;
    assert.ok(Number.isFinite(view.rows.atk.breakAt));
    assert.ok(Number.isFinite(view.flatOut));
    assert.equal(view.cutAt, Infinity);
  };
  check();
  FX.clear();
  for (const msg of sent.splice(0)) await FX.handleSocketMsg(msg);
  await FX._queue;
  check();
});
