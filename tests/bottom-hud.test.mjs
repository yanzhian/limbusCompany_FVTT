import test from "node:test";
import assert from "node:assert/strict";

globalThis.Application = globalThis.ActorSheet = globalThis.ItemSheet = globalThis.Item = class {};
globalThis.foundry = { abstract: { TypeDataModel: class {} } };
const { BottomHUD, pickToken } = await import("../module/sheets/bottom-hud.mjs");
const { QuickActionHUD } = await import("../module/sheets/quick-action-hud.mjs");
const { ClashManager } = await import("../module/helpers/clash.mjs");

test("底部 HUD 接管原单例，沿用对抗和回合操作", () => {
  QuickActionHUD.create(BottomHUD);
  QuickActionHUD.create();
  const hud = QuickActionHUD.instance;
  assert.ok(hud instanceof BottomHUD);
  assert.equal(hud._castSkill, QuickActionHUD.prototype._castSkill);
  assert.equal(hud._nextTurn, QuickActionHUD.prototype._nextTurn);
});

test("画布平移缩放后，圆心和箭尖仍在目标中心，排除自身、不可见和空地", () => {
  const token = { actor:{id:"B"}, x:40, y:60, w:100, h:120, center:{x:90,y:120} };
  const board = {
    ready:true, tokens:{placeables:[token]},
    canvasCoordinatesFromClient:({x,y})=>({x:(x-11)/2,y:(y+25)/2}),
    clientCoordinatesFromCanvas:({x,y})=>({x:x*2+11,y:y*2-25}),
  };
  assert.deepEqual(pickToken(board,110,120,{id:"A"}),{id:"B",x:191,y:215,radius:125});
  assert.equal(pickToken(board,110,120,token.actor),undefined);
  assert.equal(pickToken(board,11,25,{id:"A"}),undefined);
  token.visible = false;
  assert.equal(pickToken(board,110,120,{id:"A"}),undefined);
});

test("E.G.O 结算保留最低 5 点理智",()=>{
  assert.equal(ClashManager._egoSanityAfterCost(15,20),5);
  assert.equal(ClashManager._egoSanityAfterCost(5,20),5);
  assert.equal(ClashManager._egoSanityAfterCost(90,20),70);
  assert.equal(ClashManager._egoSanityAfterCost(15,0),15);
});


test("关闭对抗框不消耗资源，确认时按罪孽检查且只扣除一次", async t => {
  let dialog, sins = {wrath:3}, casts = 0;
  globalThis.CONFIG = { LIMBUSCOMPANY:{} };
  globalThis.ui = {notifications:{warn(){}}};
  globalThis.game = { user:{isGM:true}, settings:{
    get:()=>sins, set:(_scope,_key,data)=>{sins=data;}
  }};
  globalThis.Dialog = class {
    constructor(data) { dialog=data; }
    render() {}
  };
  globalThis.Roll = class { async evaluate() {} };
  t.mock.method(ClashManager,"applyDiceRollMods",()=>{});
  t.mock.method(ClashManager,"_sendInitiateMsg",async()=>{casts++;});
  t.mock.method(ClashManager,"_applyEgoResistanceChanges",async()=>{});
  const actor = {system:{sanity:{value:15}},setSanity(n){this.system.sanity.value=n;}};
  const item = {name:"技能",system:{type:"ego",sanityCost:20,sinCost:[{sinType:"wrath",amount:3}]}};
  const open = ()=>ClashManager.showInitiateDialog(actor,item,-2,"B");
  const input = {find:()=>({val:()=>""})};
  const cancelled=open();
  dialog.close();
  assert.equal(await cancelled,false);
  assert.equal(sins.wrath,3);
  const used=open();
  assert.match(dialog.content,/15 → 5/);
  dialog.buttons.clash.callback(input);
  dialog.buttons.clash.callback(input);
  dialog.close();
  assert.equal(await used,true);
  assert.equal(actor.system.sanity.value,5);
  assert.equal(sins.wrath,0);
  const insufficient=open();
  dialog.buttons.clash.callback(input);
  assert.equal(await insufficient,false);
  assert.equal(casts,1);
});

test("确认对抗后从实际抽牌事件补位，同名技能只推进一次", async () => {
  const { LimbusActorSheet } = await import("../module/sheets/actor-sheet.mjs");
  const state = {slots:["a","a","b","c","d","e"],pool:["f","g"]};
  const actor = {id:"bag-test"};
  const sheet = {
    actor, _combatBagState:state,
    _advanceBagState:LimbusActorSheet.prototype._advanceBagState,
    _drawNextFromPool:LimbusActorSheet.prototype._drawNextFromPool,
  };
  const hud = new BottomHUD();
  const calls = [];
  const tray = {
    children:[0,1,2].map(i=>({animate(frames) {
      calls.push([i,frames[0].transform]);
      return {finished:Promise.resolve()};
    }})),
    classList:{add(){},remove(){}},
  };
  let finished;
  const done = new Promise(resolve=>{finished=resolve});
  Object.assign(hud,{
    _bound:actor, _node:()=>tray, _onHudItemHoverEnd(){},
    getData:async()=>state.slots.slice(0,3),
    _paintSkills:ids=>calls.push(ids),
    render:finished,
  });
  const previous = QuickActionHUD.instance;
  QuickActionHUD.instance = hud;
  globalThis.matchMedia = ()=>({matches:false});
  try {
    LimbusActorSheet.prototype._animateCombatSkillUse.call(sheet,1);
    assert.ok(hud._refill);
    await done;
    assert.deepEqual(calls,[[1,"translateY(0)"],["a","b","c"],[1,"translateX(114px)"],[2,"translateX(114px)"]]);
    assert.deepEqual(state.slots,["a","b","c","d","e","f"]);
    assert.deepEqual(state.pool,["g"]);
    assert.equal(hud._refill,null);
  } finally {
    QuickActionHUD.instance = previous;
    delete globalThis.matchMedia;
  }
});
