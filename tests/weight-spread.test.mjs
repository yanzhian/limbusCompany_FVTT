import test from "node:test";
import assert from "node:assert/strict";
import { parseDelimited, buildItemData } from "../module/helpers/csv-import.mjs";
import { captureSpreadAim, inDirectedSpread, SPREAD_MODES } from "../module/helpers/weight-spread.mjs";

globalThis.Application = globalThis.Item = class {};
globalThis.foundry = {
  abstract: { TypeDataModel: class {} },
  data: { fields: {} },
  utils: {
    deepClone: structuredClone,
    randomID: () => crypto.randomUUID(),
    escapeHTML: s => s,
    setProperty(obj, key, value) {
      const path = key.split(".");
      const last = path.pop();
      for (const part of path) obj = obj[part] ??= {};
      obj[last] = value;
    },
  },
};
const { ClashManager: C } = await import("../module/helpers/clash.mjs");
const { ClashKnockback: K } = await import("../module/helpers/knockback.mjs");
const { ClashVFX } = await import("../module/helpers/clash-vfx.mjs");
const { ClashTotalFX } = await import("../module/helpers/clash-total-fx.mjs");

const token = (id, x, y, disposition = -1, level = "一楼") => ({
  id, center: { x: 100 * x, y: 100 * y }, document: { level, disposition },
  actor: { id, name: id, items: new Map(), system: { hp: {value: 90}, buffs: [] } },
});
const board = { grid: { size: 100 }, scene: { id: "战场" }, level: { id: "一楼" } };

test("从首个目标向后延伸，直线总宽一格，扇形半角 30°，半径与卡面一致", () => {
  const a = token("攻", 1, 2), first = token("首", 5, 2);
  const aim = captureSpreadAim(a, first, board);
  const inside = (mode, x, y) => inDirectedSpread(aim, token("乙", x, y), mode, 3);
  for (const mode of ["line", "cone"]) {
    assert.ok(!inside(mode, 4, 2), "攻击者和首个目标之间不算");
    assert.ok(!inside(mode, 5, 2));
    assert.ok(!inside(mode, 5, 3));
    assert.ok(inside(mode, 8.5, 2));
    assert.ok(!inside(mode, 8.501, 2));
  }
  for (const side of [-1, 1]) {
    assert.ok(inside("line", 6, 2 + side * 0.5));
    assert.ok(!inside("line", 6, 2 + side * 0.501));
    assert.ok(inside("cone", 5 + Math.sqrt(3), 2 + side));
    assert.ok(!inside("cone", 5 + Math.sqrt(3) - 0.001, 2 + side));
    assert.ok(!inside("cone", 8.4, 2 + side), "超出弧线");
  }
  assert.equal(captureSpreadAim(first, first, board), null);
  assert.equal(captureSpreadAim(a, token("乙", 5, 2, -1, "二楼"), board), null);
});

test("竖直、斜向和非整格方向均按原始向量判定，首击后坐标变动不影响判定", () => {
  for (const [x,y] of [[0,-1],[-1,0],[1,1],[-2,1]]) {
    const first = token("首", x, y);
    const aim = structuredClone(captureSpreadAim(token("攻",0,0), first, board));
    first.center.x += 600;
    for (const mode of ["cone", "line"]) {
      assert.ok(inDirectedSpread(aim, token("甲",2*x,2*y), mode, 2));
      assert.ok(!inDirectedSpread(aim, token("乙",0,0), mode, 2));
      assert.ok(!inDirectedSpread(aim, token("丙",2*x,2*y,-1,"二楼"), mode, 2));
    }
  }
});

test("容量扩散列支持四种中文模式、旧别名和 1～6 格限制", () => {
  globalThis.CONFIG = { Item: { dataModels: { skill: { schema: { getField: () => ({}) } } } } };
  const rows = parseDelimited("名称,容量扩散\n甲,[直线穿透3]\n乙,扇形扩散 4\n丙,链式2\n丁,乱射8\n戊,扇形扩散");
  const { items, errors } = buildItemData(rows, "skill");
  assert.deepEqual(errors, []);
  assert.deepEqual(items.map(i => [i.system.spreadMode, i.system.spreadRange]),
    [["line",3], ["cone",4], ["chain",2], ["spray",6], ["cone",1]]);
});

function arena(t, mode, ranged, { settle = false } = {}) {
  globalThis.CONFIG ??= {};
  const src = token("攻", -3, 0, 1), first = token("首", 0, 0);
  const dead = token("倒地",1,0);
  dead.actor.system.hp.value = 0;
  const all = [src, first, token("友",1,0,1), dead, token("跨层",1,0,-1,"二楼"),
    token("前", -1, 0), token("远", 5, 0), token("甲",1,0), token("乙",2,0), token("偏",2,1)];
  const item = { id:"s", name:"测试", type:"skill", system:{ type:"basic", weight:4, spreadMode:mode,
    spreadRange:3, diceFormula:"2D6+3", category:"pierce" } };
  src.actor.items.set(item.id, item);
  const cards = [], hits = [], rolls = [], ticks = [], warnings = [];
  globalThis.canvas = {...board, ready:true, tokens:{placeables:all}};
  globalThis.game = {actors:new Map(all.map(v=>[v.id,v.actor])), messages:new Map([["m",{}]]),
    settings:{get:(_,key)=>key==="knockbackMode" ? true : []},user:{isGM:true}};
  globalThis.ChatMessage = {getSpeaker:()=>({})};
  globalThis.ui = {notifications:{warn:m=>warnings.push(m), info:m=>warnings.push(m)}};
  globalThis.Roll = class { async evaluate() { this.total = 7; } };
  for (const name of ["broadcastPan","broadcastPlus","broadcastBurst","broadcastStrike"])
    t.mock.method(ClashVFX, name, () => {});
  for (const name of ["spreadOpen","spreadClose"]) t.mock.method(ClashTotalFX, name, () => {});
  t.mock.method(ClashTotalFX, "spreadTick", tick => ticks.push(tick.to));
  t.mock.method(K, "weaponRangeOf", () => ({ranged}));
  t.mock.method(K, "approach", () => {});
  t.mock.method(C, "_safeChatCreate", card => cards.push(structuredClone(card)));
  t.mock.method(C, "_safeDocUpdate", (doc, patch) => {
    if (doc === game.messages.get("m")) return cards.push(structuredClone(patch));
    for (const [key, value] of Object.entries(patch)) foundry.utils.setProperty(doc, key, value);
  });
  if (!settle) {
    t.mock.method(C, "_applyActivitiesAndEquip", (_,event,ctx) => hits.push([event,ctx.other.id]));
    t.mock.method(C, "_applyAndSendTake", () => ({}));
  }
  t.mock.method(C, "_spreadDamage", (_,target,{rollTotal}) => {
    rolls.push(rollTotal);
    return {finalDamage:rollTotal,calcNotes:[]};
  });
  const flags = () => cards.at(-1).flags.limbusCompany_FVTT;
  const start = async () => {
    const shot = C._directionalShot(src.actor, first.actor, item, 13) ??
      {itemId:"s",attackerId:src.actor.id,itemName:item.name,weight:4,rollTotal:13};
    await C.startWeightSpread(shot, first.actor.id, 10);
    assert.ok(cards.at(-1).content.includes(SPREAD_MODES[mode].label));
    return flags();
  };
  return {src,first,item,start,hits,rolls,ticks,flags,warnings,cards};
}

for (const mode of ["line", "cone"]) {
  test(`${SPREAD_MODES[mode].label} 原地随机选取，不重复首击，逐人结算命中并累加 TOTAL`, async t => {
    const {start,first,item,hits,rolls,ticks,flags} = arena(t, mode, mode === "cone");
    t.mock.method(Math, "random", () => 0.99);
    const card = await start();
    first.center.x = 300;
    item.system.spreadMode = "spray";
    await C.handleWeightTake("m", card);
    const ids = mode === "line" ? ["乙","甲"] : ["偏","乙","甲"];
    assert.deepEqual(hits, ids.map(id=>["命中时",id]));
    assert.deepEqual(rolls, ids.map(()=>13));
    assert.deepEqual(ticks, ids.map((_,i)=>10+(i+1)*13));
    assert.equal(flags().remainingUses, 3 - ids.length);
    assert.equal(flags().running, false);
    assert.equal(K.approach.mock.callCount(), 0);
    assert.equal(ClashVFX.broadcastStrike.mock.callCount(), ids.length);
    for (const call of ClashVFX.broadcastStrike.mock.calls) {
      assert.equal(call.arguments[2].rangedA, true);
      assert.equal(call.arguments[2].swings, 1);
    }
  });
}

test("无差别攻击允许友方，场景切换时不盲选或扣容量", async t => {
  const {item,start,hits,warnings} = arena(t, "line", false);
  item.system.indiscriminate = true;
  item.system.weight = 2;
  const card = await start();
  canvas.scene = {id:"其他"};
  await C.handleWeightTake("m",card);
  assert.match(warnings[0], /场景/);
  assert.equal(hits.length, 0);
  canvas.scene = board.scene;
  t.mock.method(Math, "random", () => 0);
  await C.handleWeightTake("m",card);
  assert.deepEqual(hits,[["命中时","友"]]);
});

for (const mode of ["chain", "spray"]) {
  test(`${SPREAD_MODES[mode].label} 保留原有选人、移动及重掷规则`, async t => {
    const {start,hits,rolls,item} = arena(t, mode, false);
    t.mock.method(Math, "random", () => 0);
    item.system.spreadRange = 1;
    await C.handleWeightTake("m",await start());
    const spray = mode === "spray";
    assert.deepEqual(hits.map(h=>h[1]), spray ? ["首","首","首"] : ["前"]);
    assert.deepEqual(rolls, spray ? [7,7,7] : [13]);
    assert.equal(K.approach.mock.callCount(), hits.length);
    assert.ok(K.approach.mock.calls.every(c=>c.arguments[2].behind===spray));
  });
}

test("定向近战不因目标持远程武器而贴身，击退相邻敌人后也不追击", async t => {
  const {src,first} = arena(t, "line", false);
  K.weaponRangeOf.mock.mockImplementation(actor => ({ranged: actor === first.actor}));
  t.mock.method(K, "_wait", async () => {});
  t.mock.method(K, "_slide", () => assert.fail("攻击者不应追击"));
  const pushed = [];
  t.mock.method(K, "_push", async tok => {
    pushed.push(tok.id);
    return {center:tok.center};
  });
  const opts = { winner:src.actor, loser:first.actor, winScore:20, stationary:true };
  await K.repel(opts);
  assert.equal(K.approach.mock.callCount(), 0);
  K.weaponRangeOf.mock.mockImplementation(() => ({ranged:false}));
  src.center.x = -100;
  await K.repel(opts);
  assert.deepEqual(pushed,["首"]);
});

test("广域乱射重复命中时，迎接黎明与沉沦逐发并入同一张扩散卡", async t => {
  const {src,first,start,flags,ticks,cards} = arena(t, "spray", true, {settle:true});
  t.mock.method(Math, "random", () => 0);
  src.actor.system.buffs = [{type:"greetTheDawn", stacks:1}];
  first.actor.system.hp = {value:86, max:86};
  first.actor.system.buffs = [{id:"sink", type:"sinking", stacks:1, intensity:2}];
  const values = [6,2,5,3];
  globalThis.Roll = class { async evaluate() { this.total = values.shift(); } };
  const card = await start();
  card.remainingUses = 2;
  await C.handleWeightTake("m", card);

  assert.equal(C._safeChatCreate.mock.callCount(), 1, "只创建容量扩散卡");
  assert.deepEqual(flags().hits.slice(1).map(h => [h.oldHp,h.newHp,h.dmg]), [[86,78,8],[78,70,8]]);
  assert.deepEqual(ticks, [18,26]);
  assert.deepEqual(ClashVFX.broadcastPlus.mock.calls.map(c => c.arguments[1]), [8,8]);
  assert.equal(first.actor.system.hp.value, 70);
  assert.equal(first.actor.system.sanity.value, -2);
  assert.equal(C._getBuff(first.actor, "burn").stacks, 2);
  assert.equal(flags().actMsgs.length, 2);
  assert.equal(flags().remainingUses, 0);
  const html = cards.at(-1).content;
  assert.match(html, /追加伤害·迎接黎明.*承受 <b>2<\/b> 点.*沉沦触发/);
  assert.match(html, /追加伤害·迎接黎明.*承受 <b>3<\/b> 点/);
  assert.equal(html.match(/沉沦触发/g).length, 1);
  assert.match(html, /26<\/span> · 命中 3 次/);
});

const extra = (name, value, trigger = "命中时", target = "target") =>
  ({name, trigger, effects:[{type:"extraDamage", target, value}]});

test("同一发的技能、装备、暴击追加伤害按顺序结算，护盾和破裂只记录一次", async t => {
  const {src,item,start,flags,ticks} = arena(t, "spray", true, {settle:true});
  t.mock.method(Math, "random", () => 0);
  item.system.activities = [extra("增伤", 2), extra("暴击追击", 4, "暴击命中时")];
  src.actor.system.buffs = [{id:"crit", type:"breathing", stacks:1, intensity:20}];
  src.actor.system.equipment = {slot0:"eq"};
  src.actor.items.set("eq", {id:"eq", name:"护手", system:{activities:[extra("刃击", 3)]}});
  const card = await start();
  card.remainingUses = 1;
  const target = game.actors.get("首");
  target.system.buffs = [{id:"shield", type:"shield", stacks:2},
    {id:"rupture", type:"rupture", stacks:1, intensity:5}];
  await C.handleWeightTake("m", card);
  const hit = flags().hits[1];
  assert.deepEqual([hit.oldHp,hit.shield,hit.newHp,hit.dmg], [90,2,71,16]);
  assert.equal(target.system.hp.value, 71);
  assert.deepEqual(hit.trg.map(r=>r.k), ["追加伤害·增伤","破裂触发","效果","追加伤害·刃击","追加伤害·暴击追击"]);
  assert.match(hit.trg[2].v, /护盾.*吸收/);
  assert.equal(C._safeChatCreate.mock.callCount(), 1);
  assert.deepEqual(ticks, [26]);
  assert.equal(C._getBuff(src.actor,"breathing"), null);
});

test("普通对抗仍延后追加伤害，扩散不会占用它的队列或将其他角色的伤害算入当前目标", async t => {
  const {src,first,item,start,flags} = arena(t, "spray", true, {settle:true});
  t.mock.method(Math, "random", () => 0);
  item.system.activities = [extra("追伤", 2)];
  C._beginExtraDmgQueue();
  t.after(() => C._takeExtraDmg());
  await C._applyActivitiesAndEquip(item, "命中时", {owner:src.actor,other:first.actor,_actMsgs:[]});
  assert.equal(first.actor.system.hp.value, 90);
  const card = await start();
  card.remainingUses = 1;
  await C.handleWeightTake("m", card);
  assert.equal(first.actor.system.hp.value, 81);
  const queue = C._takeExtraDmg();
  assert.deepEqual(queue.map(e=>[e.source,e.dmg]), [["追伤",2]]);
  await C.runExtraDamage(queue);
  assert.equal(first.actor.system.hp.value, 79);
  assert.equal(C._safeChatCreate.mock.callCount(), 2);

  item.system.activities = [extra("反噬", 4, "命中时", "self")];
  const next = await start();
  next.remainingUses = 1;
  await C.handleWeightTake("m", next);
  assert.equal(src.actor.system.hp.value, 86);
  assert.equal(first.actor.system.hp.value, 72);
  assert.equal(flags().hits[1].dmg, 7);
  assert.deepEqual(flags().hits[1].trg, []);
  assert.match(C._safeChatCreate.mock.calls.at(-1).arguments[0].content, /追加伤害·反噬/);
});

test("扩散首击沿用承受结算的血条，旧卡缺少血量时只列出已有记录", async t => {
  const {src,first,item,flags,cards,start} = arena(t, "spray", true, {settle:true});
  first.actor.system.hp = {value:46,max:60};
  first.actor.system.buffs = [{id:"shield",type:"shield",stacks:3}];
  C._beginTakeAgg();
  await C.handleApplyDamage(first.actor.id, 10, [], src.actor.id);
  const takes = await C._flushTakeAgg();
  const shot = {attackerId:src.actor.id,itemId:item.id,weight:2};
  await C.startWeightSpread(shot, first.actor.id, 10, takes.get(first.actor.id));
  const h = flags().hits[0];
  assert.deepEqual([h.oldHp,h.shield,h.newHp,h.maxHp], [46,3,39,60]);
  assert.equal(first.actor.system.hp.value, 39);
  assert.equal(h.actor, undefined);
  await start();
  assert.match(cards.at(-1).content,/首击命中 · 伤害 10/);
  assert.doesNotMatch(cards.at(-1).content,/lc-hp-num/);
});
