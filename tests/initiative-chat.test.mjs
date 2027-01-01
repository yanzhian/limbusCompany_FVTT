import test from "node:test";
import assert from "node:assert/strict";
import {
  stampInitiative, initiativeEntry, groupInitiatives, speedOrder,
  openingContext, linkOpeningReports, initiativeReport,
} from "../module/helpers/initiative-chat.mjs";

function roll(id, timestamp, total = 6, token = id) {
  return {
    id, timestamp, alias: token, speaker: { scene:"s", actor:"same", token },
    flags: { core: { initiativeRoll:true } },
    rolls: [{ total, formula:"1d6 + 3" }],
    updateSource(data) {
      this.flags.limbusCompany_FVTT ??= {};
      this.flags.limbusCompany_FVTT.initiativeContext = data["flags.limbusCompany_FVTT.initiativeContext"];
    },
  };
}

test("先攻按首条起算 30 秒，重复渲染、乱序载入和临界时间不会延长窗口", () => {
  const entries = [30001,60001,60002,30000,10000,0].map(t=>initiativeEntry(roll(String(t),t)));
  const groups = groupInitiatives(entries);
  assert.deepEqual(groups.map(g=>g.map(e=>e.at)), [[0,10000,30000],[30001,60001]]);
  assert.equal(entries[0].at, 30001);
  assert.equal(groupInitiatives([entries[0]]).length, 0);
});

test("同角色多个 Token 独立显示，重掷取最新速度而非最高值，原骰记录仍完整", () => {
  const shots = [roll("1",1,11,"甲"),roll("2",2,8,"乙"),roll("3",3,0,"甲"),roll("4",3,8,"丙")];
  const [group] = groupInitiatives(shots.map(initiativeEntry));
  assert.deepEqual(speedOrder(group).map(e=>[e.name,e.value]), [["乙",8],["丙",8],["甲",0]]);
  assert.equal(group.length,4);
  assert.equal(shots[0].rolls[0].total,11);
});

test("角色卡速度与原生先攻共用同一组，切换回合、战斗或场景分开，重登时不读取当前战斗", () => {
  globalThis.game = { combat:{id:"battle",round:1,scene:{id:"s"}} };
  const first = roll("a",0), custom = roll("b",1);
  custom.flags = {limbusCompany_FVTT:{speedInitiative:{total:12,range:"7–12"}}};
  delete custom.rolls;
  stampInitiative(first);
  stampInitiative(custom);
  game.combat.round++;
  const next = roll("c",2);
  stampInitiative(next);
  game.combat.id = "else";
  const other = roll("d",3);
  stampInitiative(other);
  const remote = roll("e",4);
  remote.speaker.scene = "another";
  stampInitiative(remote);
  delete globalThis.game;
  const groups = groupInitiatives([first,custom,next,other,remote].map(initiativeEntry));
  assert.equal(groups.length,1);
  assert.deepEqual(speedOrder(groups[0]).map(e=>[e.name,e.formula,e.value]),[["b","7–12",12],["a","1d6 + 3",6]]);
});

test("暗骰、私聊、不可见消息、同公式普通掷骰、整轮汇总与未出结果的消息不参与合并", () => {
  for (const change of [{blind:true},{whisper:["gm"]},{visible:false},{isContentVisible:false},
    {flags:{},flavor:"掷先攻！"}, {flags:{},content:'<div class="limbus-initiative-card">先攻骰掷</div>'},
    {flags:{core:{initiativeRoll:false}}},{rolls:[]},{rolls:[{total:null}]},{timestamp:null}]) {
    assert.equal(initiativeEntry({...roll("id",1),...change}),null);
  }
  const secret = {...roll("id",2), blind:true, get rolls(){throw Error("不应读取暗骰");}};
  stampInitiative(secret);
  assert.equal(initiativeEntry(secret),null);
  assert.equal(secret.flags.limbusCompany_FVTT,undefined);
});

test("角色卡未指明 Token 时，只与同一战斗内唯一对应的追踪器先攻视为重掷", t => {
  const combatants = [{actorId:"same",tokenId:"t1"}];
  globalThis.game = {combat:{id:"c",round:1,combatants}};
  t.after(() => { delete globalThis.game; });
  const actor = roll("a",1,7,null), token = roll("t",2,8,"t1");
  stampInitiative(actor);
  stampInitiative(token);
  assert.equal(initiativeEntry(actor).key,initiativeEntry(token).key);
  combatants.push({actorId:"same",tokenId:"t2"});
  const ambiguous = roll("b",3,9,null);
  stampInitiative(ambiguous);
  assert.notEqual(initiativeEntry(ambiguous).key,initiativeEntry(token).key);
});

function entry(id, at, round, combat = "c", scene = "s") {
  const msg = roll(id, at);
  msg.flags.limbusCompany_FVTT = { initiativeContext: { scene, combat, round } };
  return initiativeEntry(msg);
}

test("开战前后的公开先攻共用首轮榜单，效果消息不延长合并窗口", () => {
  const opening = { scene: "s", combat: "c", at: 15000 };
  const before = entry("甲", 0, 0);
  const after = entry("乙", 30000, 1);
  const later = entry("丙", 30001, 1);
  const { attached, groups } = linkOpeningReports([later, after, before], [opening]);
  assert.deepEqual(attached.get(opening), [before, after]);
  assert.deepEqual(groups, [[later]]);
  assert.deepEqual(linkOpeningReports([after, before], []).groups, [[before, after]]);
  assert.deepEqual(linkOpeningReports([before], [opening]).attached.get(opening), [before]);
  assert.deepEqual(linkOpeningReports([after], [opening]).attached.get(opening), [after]);
  assert.deepEqual(linkOpeningReports([], [opening]).groups, []);
});

test("首轮报告只收同战斗和同场景的开场批次，其他回合与后续重掷各自独立", () => {
  const opening = { scene: "s", combat: "c", at: 40000 };
  const before = entry("早", 0, 0), active = entry("本轮", 35000, 0);
  const next = entry("重掷", 90000, 1);
  const other = entry("另场", 35001, 1, "other");
  const remote = entry("异地", 35002, 1, "c", "remote");
  const second = [entry("甲", 35003, 2), entry("乙", 35004, 2)];
  const result = linkOpeningReports([next, other, remote, before, active, ...second], [opening]);
  assert.deepEqual(result.attached.get(opening), [active]);
  assert.deepEqual(result.groups, [[before], [other], [remote], second, [next]]);
});

test("同速参考开战时的追踪器顺序，公开排序不附加隐藏参战者", () => {
  const opening = openingContext({ id: "c", scene: { id: "s" }, turns: [
    { tokenId: "乙" }, { tokenId: "隐藏", hidden: true }, { tokenId: "甲" },
  ]});
  assert.deepEqual(opening.order, ["t:乙", "t:甲"]);
  const rows = speedOrder([entry("甲", 0, 0), entry("乙", 1, 1)], opening.order);
  assert.deepEqual(rows.map(row => row.name), ["乙", "甲"]);
});

test("各轮使用同款速度卡，保留特殊骰式，安全显示名字、头像和效果明细", () => {
  const rows = [
    { name: '甲<&"', img: 'a" title="x', formula: "1d6 + 3", value: 6 },
    { name: "乙", formula: "1d6 - 2", value: 0 },
    { name: "丙", formula: "1d6 + -3", value: -2 },
    { name: "丁", formula: "2d6kh + 2", value: 7 },
  ];
  const html = initiativeReport(1, rows, "", "<div>回合开始（1）</div>");
  assert.match(html, /先攻速度[\s\S]*4 人[\s\S]*第 1 回合/);
  assert.match(html, />4–9<[\s\S]*>-1–4<[\s\S]*>-2–3<[\s\S]*>2d6kh \+ 2<[\s\S]*回合开始（1）/);
  assert.match(html, /甲&lt;&amp;&quot;/);
  assert.match(html, /src="a&quot; title=&quot;x"/);
  assert.doesNotMatch(html, /原记录|合并先攻/);
  assert.doesNotMatch(initiativeReport(2, rows), /lc-speed-effects|等待先攻/);
});
