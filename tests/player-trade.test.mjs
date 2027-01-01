import test from "node:test";
import assert from "node:assert/strict";
import { fixture } from "./player-trade-fixture.mjs";
import { TradeGM, tradeSetting, TRADE_SYSTEM } from "../module/helpers/player-trade.mjs";
import { PlayerTradeWindow, tradeEvent } from "../module/sheets/player-trade.mjs";
import { tradeInventory } from "../module/helpers/trade-inventory.mjs";

function world() {
  const db = fixture();
  globalThis.game = db.game;
  globalThis.foundry = db.foundry;
  tradeSetting();
  const events = [];
  const send = (to, event) => events.push(structuredClone({...event,to}));
  let gm = new TradeGM(send), state;
  async function run(i, op, data = {}) {
    const index = events.length;
    await gm.handle("u"+i, {op,id:state?.id,version:state?.version,token:foundry.utils.randomID(),...data});
    const event = events.slice(index).at(-1);
    if (event?.state) state=event.state;
    return event;
  }
  const invite = () => run(0,"invite",{target:"a1"});
  const accept = async () => { await invite(); await run(1,"accept"); };
  const edit = (i,item,count) => run(i,"edit",{item,count});
  const agree = i => run(i,"agree");
  const take = (i,item="all") => run(i,"take",{item});
  return {...db,events,run,invite,accept,edit,agree,take,gm,restart:()=>{ gm=new TradeGM(send); state=null; }};
}

test("交易只认核心记录的更新者，伪造 GM 回复和其他玩家请求均无效", () => {
  world();
  const u = game.users.get("u0");
  const flags = data => ({flags:{[TRADE_SYSTEM]:data}});
  const cmd = flags({playerTradeRequest:JSON.stringify({op:"invite",token:"x",gm:"gm"})});
  assert.equal(tradeEvent(u,cmd,"u1"),undefined);
  assert.equal(tradeEvent(u,cmd,"u0").request.op,"invite");
  const reply = flags({playerTradeReply:JSON.stringify({to:["gm"]})});
  assert.equal(tradeEvent(u,reply,"u0"),undefined);
  assert.ok(tradeEvent(game.user,reply,"gm").reply);
});

test("只有收件人能接受，未授权、已取消、离线请求均不改变资产", async () => {
  const {invite,run,edit,batches,gm,a}=world();
  const {state} = await invite();
  assert.equal(state.stage,"invite");
  assert.ok((await run(0,"accept")).error);
  assert.ok((await run(2,"accept")).error);
  assert.ok((await edit(1,null,500)).error);
  assert.equal((await run(1,"cancel")).closed,state.id);
  assert.ok((await run(1,"accept")).error);
  await invite();
  game.users.get("u1").active = false;
  await gm.sweep();
  assert.equal(gm.drafts.size,0);
  assert.ok((await invite()).error);
  assert.equal(batches.length,0);
  a.player="other";
  assert.match((await invite()).error,/拥有/);
});

test("真实交易模拟：修改清除确认，扣款与移出同批完成，重启后双方可以单独领取",async () => {
  const {accept,run,edit,agree,take,a,b,batches,restart}=world();
  await accept();
  await edit(0,"med",2);
  await edit(0,"bag",1);
  const first = await edit(1,"blade",1);
  await agree(0);
  assert.deepEqual((await edit(1,null,360)).state.accepted,[false,false]);
  assert.match((await run(0,"agree",{version:first.state.version})).error,/改变/);
  await edit(0,null,160);
  await agree(0);
  assert.equal(batches.length,0);
  const {state} = await agree(1);
  assert.equal(state.stage,"claim");
  assert.equal(batches.length,1);
  assert.equal(batches[0].at(-1).documentName,"JournalEntry");
  assert.deepEqual([a.system.currency,b.system.currency],[340,240]);
  assert.equal(a.items.get("med").system.quantity,4);
  assert.equal(a.items.has("bag"),false);
  assert.equal(a.items.has("gear"),false);
  assert.equal(b.items.has("blade"),false);
  assert.equal(b.system.equipment.slot2,null);
  assert.equal(b.system.stellarMotes.value,25);
  assert.equal(b.system.bagLayout.length,0);
  assert.deepEqual(state.eyes,[360,160]);
  assert.ok((await take(2)).error);
  assert.ok((await take(0,"bag")).error);
  restart();
  game.users.get("u1").active=false;
  assert.equal((await run(0,"resume")).state.id,state.id);
  await take(0,"eyes");
  assert.equal(a.system.currency,700);
  assert.ok((await take(0,"eyes")).error);
  await take(0);
  assert.equal(a.items.find(item => item.name==="晨炎").type,"equipment");
  assert.ok((await take(0)).error);
  restart();
  game.users.get("u1").active=true;
  await run(1,"resume");
  assert.equal((await take(1)).state.stage,"done");
  assert.equal(b.system.currency,400);
  assert.equal(b.items.find(item=>item.name==="止血包").system.quantity,2);
  const bag = b.items.find(item=>item.name==="背包"), child = b.items.find(item=>item.name==="零件");
  assert.equal(bag.system.contents[0].uuid,child.uuid);
  assert.equal(child.system.quantity,4);
  assert.ok((await take(1)).error);
  assert.equal(game.journal.contents[0].getFlag(TRADE_SYSTEM,"tradeEscrow"),"[]");
});

test("物品变化、容器夹带禁止类型、越额、交易栏之外的物品均阻止交换",async () => {
  const {accept,edit,agree,add,a,batches}=world();
  await accept();
  assert.ok((await edit(0,"gear",1)).error);
  assert.ok((await edit(0,"blade",1)).error);
  for (const value of [501,-1,"1",1.5]) assert.ok((await edit(0,null,value)).error);
  for (const type of ["skill","panic","background"]) {
    add(a,{type,_id:type,name:type,system:{}});
    assert.ok((await edit(0,type,1)).error);
    a.items.get("bag").system.contents.push({uuid:a.items.get(type).uuid});
    assert.ok((await edit(0,"bag",1)).error);
    a.items.get("bag").system.contents.pop();
  }
  await edit(0,"bag",1);
  await agree(0);
  a.items.get("gear").system.quantity=1;
  assert.match((await agree(1)).error,/变化/);
  assert.equal(batches.length,0);
  assert.equal(a.items.has("bag"),true);
});

test("GM 批处理失败不扣除，领取失败不消费待取记录，重复提交只到账一次",async () => {
  const {accept,edit,agree,take,batches,a,b}=world();
  await accept();
  await edit(0,null,100);
  await agree(1);
  game.reject=true;
  const fail=await agree(0);
  assert.match(fail.error,/批处理/);
  assert.deepEqual(fail.state.accepted,[false,false]);
  assert.equal(a.system.currency,500);
  game.reject=false;
  await Promise.all([agree(0),agree(1)]);
  assert.equal(a.system.currency,400);
  game.reject=true;
  assert.ok((await take(1)).error);
  assert.equal(b.system.currency,600);
  game.reject=false;
  await Promise.all([take(1),take(1)]);
  assert.equal(b.system.currency,700);
  assert.equal(batches.length,2);
});

test("物品用嵌入 ID 区分，同名物品、装备槽和背包剩余数量独立展示",async () => {
  const {add,a,accept,edit}=world();
  add(a,{...a.items.get("med").toObject(),_id:"med2"});
  await accept();
  const {state}=await edit(0,"med",4);
  const view=tradeInventory(a,state,0);
  assert.equal(view.layout.find(p=>p.id==="med").count,2);
  assert.equal(view.layout.find(p=>p.id==="med2").count,6);
  assert.ok(!view.goods.gear);
});

test("临时离开角色、切换绑定和更改日志权限均不能绕过领取校验",async () => {
  const {accept,edit,agree,take,b,a}=world();
  await accept();
  await edit(0,null,10);
  await agree(0);
  await agree(1);
  const player=game.users.get("u1");
  player.character=a;
  assert.ok((await take(1)).error);
  player.character=b;
  game.journal.contents[0].ownership.default=2;
  assert.match((await take(1)).error,/日志/);
  assert.equal(b.system.currency,600);
  game.journal.contents[0].ownership.default=0;
  await take(1);
  assert.equal(b.system.currency,610);
});

test("无限使用物不能按次数拆成多个，放入后禁止凭旧库存再次交易",async () => {
  const {accept,edit,agree,take,a,b}=world();
  a.items.get("med").system.infinite=true;
  await accept();
  assert.ok((await edit(0,"med",2)).error);
  await edit(0,"med",1);
  await agree(0);
  await agree(1);
  assert.equal(a.items.has("med"),false);
  await take(1);
  assert.equal(b.items.find(i=>i.name==="止血包").system.quantity,6);
});

test("GM 按指定格子放置并校验真实尺寸，越界、重叠和非法坐标不会自动补位", async () => {
  const {accept,run,agree,edit} = world();
  await accept();
  const put = target => run(0,"edit",{item:"bag",count:1,target});
  await run(0,"edit",{item:"med",count:2,target:{x:4,y:0}});
  const placed = await put({x:3,y:1,w:1,h:1});
  assert.deepEqual(placed.state.layout[0].map(p=>[p.id,p.x,p.y,p.w,p.h]),[["med",4,0,1,1],["bag",3,1,2,2]]);
  await agree(1);
  for (const target of [{x:4,y:0,w:1},{x:3,y:0},{x:3,y:5},{x:-1,y:2},{x:1.5,y:2},
    {x:"1",y:1},{x:0,y:0,rotated:"false"},{}]) {
    assert.match((await put(target)).error,/放不下/);
  }
  const prior = await run(0,"resume");
  assert.deepEqual(prior.state.layout,placed.state.layout);
  assert.deepEqual(prior.state.accepted,[false,true]);
  assert.equal(prior.state.version,placed.state.version);
  const moved = await put({x:2,y:2});
  assert.deepEqual(moved.state.accepted,[false,false]);
  await edit(0,"med",3);
  await run(1,"edit",{item:"blade",count:1,target:{x:4,y:2,rotated:true}});
  await agree(1);
  const {state} = await agree(0);
  assert.deepEqual(state.layout[1].map(p=>[p.id,p.x,p.y,p.count]),[["bag",2,2,1],["med",4,0,3]]);
  const blade = state.layout[0][0];
  assert.deepEqual([blade.x,blade.y,blade.w,blade.h,blade.rotated],[4,2,1,4,true]);
});

test("眼可单独放入、更改和移出，GM 校验持有量，领款前只在双方确认时扣款", async () => {
  const {accept,run,agree,take,a,b,batches} = world();
  await accept();
  const setEyes = eyes => run(0,"eyes",{eyes});
  for (const bad of [501,-1,1.5,"10",null,undefined]) assert.ok((await setEyes(bad)).error);
  assert.deepEqual((await setEyes(500)).state.eyes,[500,0]);
  await agree(1);
  const cleared = await setEyes(0);
  assert.deepEqual(cleared.state.eyes,[0,0]);
  assert.deepEqual(cleared.state.accepted,[false,false]);
  assert.ok((await agree(1)).error);
  await setEyes(160);
  await agree(0);
  assert.equal(batches.length,0);
  assert.equal(a.system.currency,500);
  const {state} = await agree(1);
  assert.deepEqual(state.eyes,[0,160]);
  assert.deepEqual([a.system.currency,b.system.currency],[340,600]);
  assert.equal((await take(1,"eyes")).state.stage,"done");
  assert.ok((await take(1,"eyes")).error);
  assert.equal(b.system.currency,760);
});

test("对方连续改金额时只在松手后刷新最新草稿，对方取消则立即清理",async () => {
  const {accept,run} = world();
  await accept();
  const {state} = await run(0,"eyes",{eyes:10});
  const first = await run(1,"eyes",{eyes:20});
  const latest = await run(1,"eyes",{eyes:30});
  game.user = game.users.get("u0");
  const client = Object.create(PlayerTradeWindow.prototype);
  const drag = () => ({el:{classList:{remove(){}},hasPointerCapture:()=>false}});
  let renders = 0;
  Object.assign(client,{state,drag:drag(),q:()=>null,refresh:()=>renders++,
    dialog:{open:true,classList:{remove(){}},close(){this.open=false;},replaceChildren(){}}});
  client.receive(first);
  client.receive(latest);
  assert.equal(renders,0);
  client.endDrag();
  assert.equal(renders,1);
  assert.deepEqual(client.state.eyes,[10,30]);
  client.drag = drag();
  client.receive({...latest,state:{...latest.state,eyes:[10,0]}});
  client.receive({closed:state.id});
  assert.equal(client.state,null);
  assert.equal(client.drag,null);
  assert.equal(client.dialog.open,false);
  assert.equal(renders,1);
});
