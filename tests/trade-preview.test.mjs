import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { TradeTable, TRADE_GOODS, tradeAllowed, sampleWallet } from "../module/helpers/trade-preview.mjs";

const deal = () => new TradeTable(sampleWallet(0), sampleWallet(1));

test("可交易类型覆盖系统物品，排除技能、恐慌、背景", () => {
  const { documentTypes } = JSON.parse(readFileSync(new URL("../system.json", import.meta.url)));
  const types = Object.keys(documentTypes.Item);
  assert.deepEqual(types.filter(type => !tradeAllowed({type})).sort(), ["background", "panic", "skill"]);
  assert.deepEqual(new Set(Object.values(TRADE_GOODS).map(i => i.type)),
    new Set(types.filter(type => tradeAllowed({type}))));
  assert.equal(tradeAllowed({type:"constructor"}), false);
  assert.equal(tradeAllowed(null), false);
  assert.throws(() => deal().put(0, "unknown", 1));
});

test("收到物品的一方逐项报价，原价按件计，双方同意后一次性收付差额", () => {
  const t = deal(), before = structuredClone(t.wallets);
  t.put(0, "med", 2);
  t.put(1, "fire", 1);
  assert.deepEqual(t.balance().pending, [1, 1]);
  assert.throws(() => t.quote(0, "med", 1), /对方/);
  t.quote(1, "med", TRADE_GOODS.med.cost);
  assert.throws(() => t.agree(1), /未报价/);
  t.quote(0, "fire", TRADE_GOODS.fire.cost);
  assert.equal(t.agree(0), false);
  assert.equal(t.agree(0), false);
  assert.deepEqual(t.wallets, before);
  assert.equal(t.agree(1), true);
  assert.deepEqual(t.wallets.map(w => w.eyes), [4900, 4760]);
  assert.deepEqual(t.wallets.map(w => [w.stock.med,w.stock.fire]), [[undefined,1],[5,undefined]]);
  const after = structuredClone(t.wallets);
  assert.throws(() => t.agree(1), /结束/);
  assert.throws(() => t.give(0, 20), /结束/);
  assert.deepEqual(t.wallets, after);
});

test("改价、增减数量、移除、增减眼会撤销同意，数量变化需重新报价", () => {
  const t = deal();
  t.put(0, "med", 1);
  t.quote(1, "med", 60);
  t.agree(0);
  t.quote(1, "med", 70);
  assert.deepEqual(t.accepted, [false,false]);
  t.agree(1);
  t.put(0, "med", 2);
  assert.deepEqual(t.accepted, [false,false]);
  assert.deepEqual(t.balance().pending, [0,1]);
  t.quote(1, "med", 70);
  t.agree(0);
  t.give(1, 100);
  assert.deepEqual(t.accepted, [false,false]);
  assert.equal(t.balance().delta, 240);
  t.agree(1);
  t.put(0, "med", 0);
  assert.deepEqual(t.accepted, [false,false]);
  assert.equal(t.balance().delta, 100);
  t.give(1, 0);
  assert.equal(t.balance().ready, false);
});

test("0 眼视为已报价的赠送，可在下一笔交易单独给眼", () => {
  const t = deal();
  t.put(1, "bag", 1);
  t.quote(0, "bag", 0);
  assert.equal(t.balance().ready, true);
  t.agree(1);
  t.agree(0);
  assert.deepEqual(t.wallets.map(w => w.stock.bag), [1, undefined]);
  assert.deepEqual(t.wallets.map(w => w.eyes), [6400, 3260]);
  const cash = new TradeTable(...t.wallets);
  cash.give(0, 6400);
  cash.agree(1);
  cash.agree(0);
  assert.deepEqual(cash.wallets.map(w => w.eyes), [0, 9660]);
  assert.equal(sampleWallet(0).stock.bag, undefined);
});

test("余额不足和无效输入不成交，库存变化时重新检查双方，不部分结算", () => {
  const t = deal();
  assert.throws(() => new TradeTable(t.wallets[0], t.wallets[0]));
  assert.throws(() => t.agree(0));
  assert.throws(() => t.put(0, "med", 3));
  assert.throws(() => t.give(1, 3261));
  t.put(0, "med", 2);
  for (const n of [-1, 0.5, NaN, Infinity, "10", Number.MAX_SAFE_INTEGER]) {
    assert.throws(() => t.put(0, "med", n));
    assert.throws(() => t.quote(1, "med", n));
    assert.throws(() => t.give(0, n));
  }
  t.quote(1, "med", 1700);
  assert.throws(() => t.agree(0), /余额不足/);
  t.give(0, 140);
  assert.equal(t.balance().ready, true);
  t.agree(0);
  t.wallets[0].stock.med--;
  const before = structuredClone(t.wallets);
  assert.throws(() => t.agree(1), /数量/);
  assert.deepEqual(t.wallets, before);
});

test("交换同类物品时库存和眼均守恒", () => {
  const t = deal();
  t.put(0, "med", 2);
  t.put(1, "med", 1);
  t.quote(1, "med", 30);
  t.quote(0, "med", 20);
  t.agree(0);
  t.agree(1);
  assert.deepEqual(t.wallets.map(w => w.stock.med), [1,4]);
  assert.deepEqual(t.wallets.map(w => w.eyes), [6440,3220]);
});

test("单方同意后取消不动库存或眼，不能再接受旧交易", () => {
  const t = deal(), before = structuredClone(t.wallets);
  t.give(0, 100);
  t.put(1, "gun", 1);
  t.quote(0, "gun", 50);
  t.agree(1);
  t.cancel();
  assert.throws(() => t.agree(0));
  assert.deepEqual(t.wallets, before);
});
