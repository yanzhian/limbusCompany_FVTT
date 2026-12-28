import test from "node:test";
import assert from "node:assert/strict";
import { ClashTotalFX as FX } from "../module/helpers/clash-total-fx.mjs";
import { badgeSlot, skillPanel } from "../module/helpers/clash-overlay.mjs";
import { bandFrame, gapMs } from "../module/helpers/clash-painter.mjs";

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
  assert.equal(view.cutAt - view.flatOut, gapMs);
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
  assert.equal(FX._settledEarly.size, 0);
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
