import test from "node:test";
import assert from "node:assert/strict";
import { stampInitiative, initiativeEntry, groupInitiatives, speedOrder } from "../module/helpers/initiative-chat.mjs";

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
