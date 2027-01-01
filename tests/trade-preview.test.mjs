import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { tradeDrop } from "../module/helpers/trade-position.mjs";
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

test("无需定价，双方各点一次交易后只交换栏内物品和眼", () => {
  const t = deal(), before = structuredClone(t.wallets);
  t.put(0, "med", 2);
  t.put(1, "coat", 1);
  t.give(0, 160);
  t.give(1, 360);
  assert.equal(t.bag(0).has("med"), false);
  assert.equal(t.agree(0), false);
  assert.equal(t.agree(0), false);
  assert.deepEqual(t.wallets, before);
  assert.throws(() => t.take(1));
  assert.equal(t.agree(1), true);
  assert.equal(t.stage, "claim");
  assert.deepEqual(t.eyes, [360,160]);
  assert.deepEqual(t.trays, [new Map([["coat",1]]),new Map([["med",2]])]);
  assert.deepEqual(t.wallets.map(w => w.eyes), [26405,2900]);
  assert.deepEqual(t.wallets.map(w => [w.stock.coat,w.stock.med]), [[undefined,undefined],[undefined,3]]);
  assert.throws(() => t.agree(1));
  assert.throws(() => t.put(1, "watch", 1));
  assert.throws(() => t.give(1, 0));
  assert.throws(() => t.cancel());
  assert.throws(() => t.take(0, "med"));
  t.take(0, "eyes");
  assert.deepEqual(t.eyes, [0,160]);
  assert.deepEqual(t.wallets.map(w => w.eyes), [26765,2900]);
  assert.throws(() => t.take(0, "eyes"));
  t.take(0, "coat");
  assert.equal(t.wallets[0].stock.coat, 1);
  assert.throws(() => t.take(0, "coat"));
  assert.throws(() => t.take(0));
  assert.equal(t.stage, "claim");
  t.take(1);
  assert.equal(t.stage, "done");
  assert.equal(t.wallets[1].stock.med, 5);
  assert.equal(t.wallets[1].eyes, 3060);
  assert.throws(() => t.take(1));
});

test("增减、移出与改金额撤销旧确认，撤回或取消不扣货", () => {
  const t = deal(), before = structuredClone(t.wallets);
  assert.throws(() => t.agree(0));
  t.put(0, "med", 1);
  for (const change of [() => t.put(0,"med",2), () => t.give(1,42), () => t.put(0,"med",0), () => t.give(1,0)]) {
    t.agree(1);
    change();
    assert.deepEqual(t.accepted,[false,false]);
  }
  assert.throws(() => t.agree(1));
  t.give(0, 18);
  t.agree(0);
  t.withdraw(0);
  assert.equal(t.agree(1), false);
  t.cancel();
  assert.equal(t.has(0), false);
  assert.deepEqual(t.wallets, before);
  assert.throws(() => t.agree(0));
});

test("只给眼和单向赠送都需双方同意，收取后可用新库存继续交易", () => {
  const t = deal();
  t.give(1,3260);
  t.agree(1);
  t.agree(0);
  assert.equal(t.has(1),false);
  assert.equal(t.wallets[0].eyes,26565);
  t.take(0);
  assert.deepEqual(t.wallets.map(w=>w.eyes), [29825,0]);
  const next = new TradeTable(...t.wallets);
  next.put(0,"case",1);
  next.agree(0);
  next.agree(1);
  assert.equal(next.wallets[1].stock.case,undefined);
  next.take(1,"case");
  assert.equal(next.stage,"done");
  assert.equal(next.wallets[1].stock.case,1);
  assert.deepEqual(next.wallets.map(w=>w.eyes),[29825,0]);
});

test("背包余额、数量、参与方和交易栏容量均受校验，不会部分扣除", () => {
  const t = deal();
  assert.throws(() => new TradeTable(t.wallets[0],t.wallets[0]));
  for (const n of [-1,0.3,NaN,Infinity,"10",Number.MAX_SAFE_INTEGER]) {
    assert.throws(() => t.put(0, "med", n));
    assert.throws(() => t.give(0, n));
  }
  assert.throws(() => t.put(2, "med", 1));
  assert.throws(() => t.put(1, "dawn", 1));
  assert.throws(() => t.give(1, 3261));
  t.put(0,"med",2);
  t.agree(0);
  t.wallets[0].stock.med--;
  const before = structuredClone(t.wallets);
  assert.throws(() => t.agree(1), /数量/);
  assert.deepEqual(t.wallets, before);
  const full = new TradeTable({eyes:0, stock:Object.fromEntries(Object.keys(TRADE_GOODS).map(id=>[id,1]))}, sampleWallet(1));
  for (const id of ["dawn","coat","blade","fire","med","gear","band","wire","battery","watch"]) full.put(0,id,1);
  const saved = new Map(full.trays[0]);
  assert.throws(() => full.put(0,"case",1), /已满/);
  assert.deepEqual(full.trays[0],saved);
});

test("同种物品可以互换不同数量，双方按各自顺序逐项领取", () => {
  const t = deal();
  t.put(0,"med",2);
  t.put(1,"med",1);
  t.put(1,"band",2);
  t.agree(0);
  t.agree(1);
  t.take(0,"band");
  t.take(1);
  assert.deepEqual(t.wallets.map(w=>w.stock.med), [undefined,4]);
  assert.equal(t.stage,"claim");
  t.take(0);
  assert.equal(t.stage,"done");
  assert.deepEqual(t.wallets.map(w=>w.stock.med), [1,4]);
  assert.deepEqual(t.wallets.map(w=>w.stock.band), [7,4]);
});

test("穿戴、卸下和放入不会复制装备，交换后装备进入接收方背包", () => {
  const t = deal();
  assert.deepEqual(t.worn(0),["fire"]);
  assert.equal(t.bag(0).has("fire"),false);
  t.put(0,"fire",1);
  assert.deepEqual(t.worn(0),[]);
  assert.throws(() => t.toggleGear(0,"fire"));
  t.put(0,"fire",0);
  assert.deepEqual(t.worn(0),["fire"]);
  t.toggleGear(0,"fire");
  assert.equal(t.bag(0).get("fire"),1);
  t.toggleGear(0,"fire");
  t.put(0,"fire",1);
  t.agree(0);
  t.agree(1);
  t.take(1);
  assert.deepEqual(t.worn(0),[]);
  assert.equal(t.bag(1).get("fire"),2);
});

test("交换和分批取走保留大件的原有位置，移出小件不会挤掉其他物品", () => {
  const ids = "wire knife band coat med powder pills battery case gun ear heal ammo pistol gear".split(" ");
  const t = new TradeTable({eyes:0,stock:Object.fromEntries(ids.map(id => [id,1]))},sampleWallet(1));
  for (const id of ids) t.put(0,id,1);
  const initial = structuredClone(t.layout[0]);
  t.put(0,"wire",0);
  assert.deepEqual(t.layout[0],initial.slice(1));
  t.put(0,"wire",1);
  t.agree(1);
  t.agree(0);
  t.take(1,"wire");
  assert.deepEqual(t.layout[1],initial.slice(1));
  t.take(1);
  assert.deepEqual(t.layout,[[],[]]);
  assert.equal(t.stage,"done");
});

test("交易栏按可见区域换算格子，保留抓取偏移，边缘容纳多格物品", () => {
  const rect = {left:19.5,top:101.75,width:250,height:300};
  const drag = {w:2,h:2,grabX:0,grabY:0,rotated:false};
  const drop = (x,y,d=drag) => tradeDrop(rect,{clientX:rect.left+x,clientY:rect.top+y},d);
  assert.deepEqual(drop(160,70),{x:3,y:1,rotated:false});
  assert.deepEqual(drop(160,70,{...drag,grabX:1,grabY:1}),{x:2,y:0,rotated:false});
  assert.deepEqual(drop(249,299),{x:3,y:4,rotated:false});
  assert.deepEqual(drop(0,0),{x:0,y:0,rotated:false});
  for (const [x,y] of [[-1,20],[250,120],[40,-1],[40,300]]) assert.equal(drop(x,y),null);
});

test("离线拖放、栏内换位及改数量保留指定格子，碰撞不改动原有交易", () => {
  const t = deal();
  t.put(0,"med",1,{x:4,y:0});
  t.put(0,"case",1,{x:3,y:1});
  t.put(0,"med",2);
  t.agree(1);
  const before = structuredClone(t.layout);
  assert.throws(() => t.put(0,"case",1,{x:3,y:0}),/放不下/);
  assert.deepEqual(t.layout,before);
  assert.deepEqual(t.accepted,[false,true]);
  t.put(0,"case",1,{x:1,y:4});
  assert.deepEqual(t.accepted,[false,false]);
  assert.deepEqual(t.layout[0].map(p => [p.id,p.x,p.y,p.count]),[["med",4,0,2],["case",1,4,1]]);
  t.agree(1);
  t.agree(0);
  assert.deepEqual(t.layout[1].map(p => [p.id,p.x,p.y]),[["med",4,0],["case",1,4]]);
});
