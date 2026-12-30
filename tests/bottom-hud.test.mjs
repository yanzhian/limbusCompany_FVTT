import test from "node:test";
import assert from "node:assert/strict";

globalThis.Application = globalThis.ActorSheet = globalThis.ItemSheet = globalThis.Item = class {};
globalThis.foundry = { abstract: { TypeDataModel: class {} } };
const { BottomHUD, pickToken } = await import("../module/sheets/bottom-hud.mjs");
const { markup, updateMarkup } = await import("../module/sheets/bottom-hud-art.mjs");
const { QuickActionHUD } = await import("../module/sheets/quick-action-hud.mjs");
const { ClashManager } = await import("../module/helpers/clash.mjs");
const { LimbusActorSheet } = await import("../module/sheets/actor-sheet.mjs");
const { LIMBUSCOMPANY } = await import("../module/config.mjs");

test("底部 HUD 接管原单例，沿用对抗和回合操作", () => {
  QuickActionHUD.create(BottomHUD);
  QuickActionHUD.create();
  const hud = QuickActionHUD.instance;
  assert.ok(hud instanceof BottomHUD);
  assert.equal(hud._castSkill, QuickActionHUD.prototype._castSkill);
  assert.equal(hud._nextTurn, QuickActionHUD.prototype._nextTurn);
});

test("玩家优先绑定角色，GM 随单选切换，空选和框选保留上一个有效角色", t => {
  const previous = QuickActionHUD.instance;
  const oldGame = globalThis.game, oldCanvas = globalThis.canvas;
  t.after(() => {
    QuickActionHUD.instance = previous;
    globalThis.game = oldGame;
    globalThis.canvas = oldCanvas;
  });
  const a = {id:"a", type:"character", isOwner:true};
  const b = {id:"b", type:"character", isOwner:true};
  const user = {isGM:false, character:a};
  const actors = new Map([[a.id,a],[b.id,b]]);
  globalThis.game = {user, actors};
  globalThis.canvas = {tokens:{controlled:[]}};
  const hud = QuickActionHUD.instance = new BottomHUD();
  hud.render = () => {};
  hud._hide = () => { hud._actor = null; };
  const select = (...list) => {
    canvas.tokens.controlled = list.map(actor=>({actor}));
    QuickActionHUD.onControlToken();
    return hud._actor;
  };
  assert.equal(select(),a);
  assert.equal(hud._hasSelection,false);
  assert.equal(select(b),a);
  assert.equal(hud._hasSelection,true);
  user.character = null;
  assert.equal(select(b),b);
  b.isOwner = false;
  QuickActionHUD.onActorUpdate(b);
  assert.equal(hud._actor,null);
  user.isGM = true;
  user.character = a;
  assert.equal(select(),null);
  assert.equal(select(b),b);
  assert.equal(select(),b);
  assert.equal(hud._hasSelection,false);
  assert.equal(select(a,b),b);
  assert.equal(hud._hasSelection,true);
  hud._pinned = true;
  assert.equal(select(a),a);
  actors.delete(a.id);
  assert.equal(select(),null);
});

test("相同内容的 HUD 更新不替换图片和按钮节点", () => {
  let writes = 0;
  const target = {set innerHTML(value) { writes++; }};
  assert.equal(updateMarkup(target,"<button>1</button>"),true);
  assert.equal(updateMarkup(target,"<button>1</button>"),false);
  assert.equal(updateMarkup(target,"<button>2</button>"),true);
  assert.equal(writes,2);
});

test("选择同一角色只更新布局，角色数据变化才重新绘制", t => {
  const previous = QuickActionHUD.instance;
  const oldGame = globalThis.game, oldCanvas = globalThis.canvas;
  t.after(() => {
    QuickActionHUD.instance = previous;
    globalThis.game = oldGame;
    globalThis.canvas = oldCanvas;
  });
  const actor = {id:"a", type:"character", isOwner:true};
  globalThis.game = {user:{character:actor}};
  globalThis.canvas = {tokens:{controlled:[]}};
  const events = [];
  const hud = QuickActionHUD.instance = new BottomHUD();
  Object.assign(hud,{_actor:actor, _root:{}, render:()=>events.push("paint"),
    _syncLayout:()=>events.push(hud._hasSelection)});
  QuickActionHUD.onControlToken();
  canvas.tokens.controlled = [{actor}];
  QuickActionHUD.onControlToken();
  QuickActionHUD.onActorUpdate(actor);
  assert.deepEqual(events,[false,true,"paint"]);
});

function portraitHud(t) {
  const saved = {game:globalThis.game,CONFIG:globalThis.CONFIG,ui:globalThis.ui};
  t.after(() => Object.assign(globalThis,saved));
  const warnings = [], sent = [];
  globalThis.game = {combat:null,user:{isGM:true},socket:{emit:(_,data)=>sent.push(data)}};
  globalThis.CONFIG = {LIMBUSCOMPANY};
  globalThis.ui = {notifications:{warn:msg=>warnings.push(msg)}};
  const skill = {id:"guard",name:"守势",type:"skill",system:{type:"defense",category:"clashCounter"}};
  const actor = {id:"a",system:{skills:{defense:skill.id}},items:new Map([[skill.id,skill]])};
  actor.sheet = new LimbusActorSheet();
  actor.sheet.actor = actor;
  const hud = new BottomHUD();
  const flags = {};
  const nodes = {
    hud:{classList:{toggle:(k,v)=>{flags[k]=v;},contains:k=>flags[k]}},
    pin:{setAttribute(){}}, face:{setAttribute(){}}, defense:{getAttribute(k){return this[k];}}, statuses:{}
  };
  hud._actor = actor;
  hud._root = {};
  hud._node = id => nodes[id];
  hud._setPinned(false);
  return {hud,flags,nodes,actor,skill,warnings,sent};
}

test("选中或悬停分别使 HUD 不透明，展开由头像、锁定和参战决定", t => {
  assert.match(markup, /id="hud" class="compact idle"/);
  const {hud,flags} = portraitHud(t);
  assert.deepEqual(flags,{compact:true,idle:true});
  hud._hovered = true;
  hud._setPinned(true);
  assert.deepEqual(flags,{compact:true,idle:false});
  hud._hovered = false;
  hud._hasSelection = true;
  hud._setPinned(false);
  assert.deepEqual(flags,{compact:true,idle:false});
  hud._hovered = true;
  hud._syncLayout();
  assert.deepEqual(flags,{compact:true,idle:false});
  hud._hovered = false;
  for (const key of ["_faceExpanded","_refill","_gesture","_egoMode"]) {
    hud[key] = true;
    hud._syncLayout();
    assert.equal(flags.compact,false,key);
    hud[key] = false;
  }
  hud._setPinned(true);
  assert.equal(flags.compact,false);
  hud._setPinned(false);
  assert.equal(flags.compact,true);
  hud._panel = "gear";
  hud._casting = hud._actor;
  hud._root.activeElement = {matches:()=>true};
  hud._syncLayout();
  assert.equal(flags.compact,true,"打开过面板、等待对抗或按钮残留焦点不常驻展开");
  hud._keyboardNav = true;
  hud._syncLayout();
  assert.equal(flags.compact,false,"键盘使用者仍可操作完整栏");
  hud._hasSelection = false;
  game.combat = {started:true, combatant:{actorId:"b"}};
  hud._syncLayout();
  assert.deepEqual(flags,{compact:false,idle:true});
  assert.equal(hud._isMyTurn(),false);
  game.combat.combatant = {actorId:"a"};
  assert.equal(hud._isMyTurn(),true);
  game.combat.started = false;
  assert.equal(hud._isMyTurn(),false);
  hud._syncLayout();
  assert.deepEqual(flags,{compact:true,idle:true});
});

test("锁定 HUD 后取消 Token 选择并移出鼠标仍不透明，解锁后恢复淡出", async t => {
  const {hud, flags, nodes} = portraitHud(t);
  const saved = [];
  game.settings = {set: (...args) => saved.push(args)};
  const clickPin = () => hud._click({target:{closest:()=>nodes.pin}});
  Object.assign(nodes.pin, {id:"pin", dataset:{}});
  hud._hasSelection = true;
  hud._hovered = true;
  await clickPin();
  assert.deepEqual(flags, {compact:false, idle:false});
  hud._hovered = false;
  hud._hasSelection = false;
  hud._syncLayout();
  assert.deepEqual(flags, {compact:true, idle:false});
  game.combat = {started:true};
  hud._syncLayout();
  assert.deepEqual(flags, {compact:false, idle:false});
  await clickPin();
  assert.deepEqual(flags, {compact:false, idle:true});
  assert.deepEqual(saved, [
    ["limbusCompany_FVTT", "pinBottomHUD", true],
    ["limbusCompany_FVTT", "pinBottomHUD", false],
  ]);
});

test("短按头像从展开到预备再激活，刷新保留预备，结算期间不能重复触发", async t => {
  const {hud,actor,skill,flags,nodes} = portraitHud(t);
  const gate = Promise.withResolvers();
  const apply = t.mock.method(ClashManager,"_applyActivities",()=>gate.promise);
  await hud._pressFace();
  assert.equal(flags.compact,false);
  assert.equal(nodes.defense.hidden,true);
  await hud._pressFace();
  hud._syncLayout();
  assert.equal(nodes.defense.hidden,false);
  assert.equal(nodes.defense.src,LIMBUSCOMPANY.CATEGORY_ICON_PATHS.clashCounter);
  assert.match(nodes.face.title,/可拼点反击.*右键取消/);
  assert.equal(apply.mock.callCount(),0);
  const activation = hud._pressFace();
  await hud._pressFace();
  assert.equal(nodes.defense.hidden,true);
  assert.equal(apply.mock.callCount(),1);
  const [item,trigger,context] = apply.mock.calls[0].arguments;
  assert.equal(item,skill);
  assert.equal(trigger,"使用时");
  assert.equal(context.owner,actor);
  gate.resolve();
  await activation;
  assert.equal(hud._using,false);
});

test("玩家守备沿用次数检查和 GM 委托，空槽和错误分类不激活", async t => {
  const {hud,actor,skill,sent,warnings,nodes} = portraitHud(t);
  game.user.isGM = false;
  game.combat = {started:true};
  hud._syncLayout();
  actor.system.skills.defense = null;
  await hud._pressFace();
  actor.system.skills.defense = skill.id;
  skill.system.category = "slash";
  await hud._pressFace();
  assert.equal(warnings.length,2);
  assert.equal(nodes.defense.hidden,true);
  skill.system.category = "dodge";
  skill.system.activities = [{name:"闪身",trigger:"使用时",limit:{type:"perTurn",count:1}}];
  actor.getFlag = ()=>({"守势_闪身":1});
  await hud._pressFace();
  assert.equal(nodes.defense.src,LIMBUSCOMPANY.CATEGORY_ICON_PATHS.dodge);
  await hud._pressFace();
  assert.match(warnings.at(-1),/使用次数已达上限/);
  assert.equal(nodes.defense.hidden,true);
  assert.deepEqual(sent,[]);
  actor.getFlag = ()=>({});
  await hud._pressFace();
  await hud._pressFace();
  assert.deepEqual(sent,[{type:"activityActivate",actorId:"a",itemId:"guard",trigger:"使用时"}]);
});

test("预备中的守备不能转给新装备、不同分类或另一个角色", async t => {
  const {hud,actor,skill,nodes} = portraitHud(t);
  const activate = t.mock.method(actor.sheet,"_activateItem",async()=>{});
  await hud._pressFace();
  await hud._pressFace();
  skill.system.category = "block";
  hud._syncLayout();
  assert.equal(nodes.defense.hidden,true);
  await hud._pressFace();
  actor.items.set("new",{...skill,id:"new"});
  actor.system.skills.defense = "new";
  await hud._pressFace();
  assert.equal(nodes.defense.hidden,true);
  await hud._pressFace();
  hud._resetActor();
  hud._syncLayout();
  assert.equal(nodes.defense.hidden,true);
  assert.equal(hud._faceExpanded,false);
  assert.equal(activate.mock.callCount(),0);
});

test("只有当前场景正在进行且包含当前角色的遭遇战强制展开", t => {
  const oldGame = globalThis.game, oldCanvas = globalThis.canvas;
  t.after(() => { globalThis.game = oldGame; globalThis.canvas = oldCanvas; });
  const a = {actorId:"a",tokenId:"t1"};
  const combat = {started:true, active:true, scene:{id:"one"}, combatants:[a], combatant:a};
  globalThis.game = {combat};
  globalThis.canvas = {scene:{id:"two"}};
  const hud = new BottomHUD();
  hud._actor = {id:"a"};
  assert.equal(hud._inEncounter(),false);
  assert.equal(hud._isMyTurn(),false);
  canvas.scene.id = "one";
  assert.equal(hud._inEncounter(),true);
  combat.active = false;
  assert.equal(hud._inEncounter(),false);
  combat.active = true;
  combat.combatants = [{actorId:"b"}];
  assert.equal(hud._inEncounter(),false);
  combat.combatants = [];
  assert.equal(hud._inEncounter(),false);
  combat.combatants = [a];
  hud._actor = {id:"a",isToken:true,token:{id:"t2"}};
  assert.equal(hud._inEncounter(),false);
  hud._actor.token.id = "t1";
  assert.equal(hud._inEncounter(),true);
});

test("鼠标按实际边界判定，跨过二级菜单间隙不收起，离开后关闭菜单", t => {
  const oldGame = globalThis.game;
  t.after(() => { globalThis.game=oldGame; });
  globalThis.game = {combat:null};
  t.mock.timers.enable({apis:["setTimeout"]});
  const hud = new BottomHUD();
  const rects = {base:[100,700,850,100],portrait:[470,630,110,145],pane:[680,510,270,105]};
  hud._node = id=>({getBoundingClientRect() {
    const [left,top,width,height] = rects[id] ?? [0,0,0,0];
    return {left,top,width,height,right:left+width,bottom:top+height};
  }});
  hud._hasSelection = true;
  hud._panel = "supply";
  hud._onHudItemHoverEnd = () => {};
  hud._view = name => {hud._panel=name;};
  assert.equal(hud._nearHud(90,740),true);
  assert.equal(hud._nearHud(500,620),true);
  assert.equal(hud._nearHud(710,645),true);
  assert.equal(hud._nearHud(300,310),false);
  hud._setHovered(true);
  hud._setHovered(false);
  t.mock.timers.tick(80);
  hud._setHovered(true);
  t.mock.timers.tick(200);
  assert.equal(hud._panel,"supply");
  hud._setHovered(false);
  t.mock.timers.tick(200);
  assert.equal(hud._hovered,false);
  assert.equal(hud._panel,"");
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

test("E.G.O 消耗可跨过零点，理智最低为 -45",()=>{
  assert.equal(ClashManager._egoSanityAfterCost(15,20),-5);
  assert.equal(ClashManager._egoSanityAfterCost(-35,20),-45);
  assert.equal(ClashManager._egoSanityAfterCost(45,20),25);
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
  assert.match(dialog.content,/15 → -5/);
  dialog.buttons.clash.callback(input);
  dialog.buttons.clash.callback(input);
  dialog.close();
  assert.equal(await used,true);
  assert.equal(actor.system.sanity.value,-5);
  assert.equal(sins.wrath,0);
  const insufficient=open();
  dialog.buttons.clash.callback(input);
  assert.equal(await insufficient,false);
  assert.equal(casts,1);
});

function fakeTray(record) {
  const tray = {children:[],classList:{add(){},remove(){}}};
  tray.draw = () => tray.children.push({
    get offsetLeft() { return tray.children.indexOf(this)*114; },
    remove() { tray.children.splice(tray.children.indexOf(this),1); },
    animate(frames) {
      record(tray.children.indexOf(this), frames[0].transform);
      return {finished:Promise.resolve()};
    },
  });
  for (let i=0;i<3;i++) tray.draw();
  return tray;
}

test("确认对抗后从实际抽牌事件补位，同名技能只推进一次", async () => {
  const { LimbusActorSheet } = await import("../module/sheets/actor-sheet.mjs");
  const { CombatBag } = await import("../module/helpers/combat-bag.mjs");
  const state = new CombatBag(["a","a","b","c","d","e"]);
  state.hand = [...state.cards];
  state.drawPile = state.cards.slice(-2);
  const actor = {id:"bag-test"};
  const sheet = {
    actor, _combatBagState:state,
    _advanceBagState:LimbusActorSheet.prototype._advanceBagState,
  };
  const hud = new BottomHUD();
  const calls = [];
  const tray = fakeTray((index,transform)=>calls.push([index,transform]));
  const [first,,reserve] = tray.children;
  let finished;
  const done = new Promise(resolve=>{finished=resolve});
  Object.assign(hud,{
    _bound:actor, _node:()=>tray, _onHudItemHoverEnd(){},
    getData:async()=>state.slots.slice(0,3),
    _paintSkills:ids=>{ calls.push(ids); tray.draw(); },
    render:finished,
  });
  const previous = QuickActionHUD.instance;
  QuickActionHUD.instance = hud;
  globalThis.matchMedia = ()=>({matches:true});
  try {
    LimbusActorSheet.prototype._animateCombatSkillUse.call(sheet,1);
    assert.ok(hud._refill);
    await done;
    assert.equal(tray.children[0],first);
    assert.equal(tray.children[1],reserve);
    assert.deepEqual(calls,[[1,"translateY(0)"],["a","b","c"],[1,"translateX(114px)"],[2,"translateX(114px)"]]);
    assert.deepEqual(state.slots,["a","b","c","d","e","d"]);
    assert.deepEqual(state.pool,["e"]);
    assert.equal(hud._refill,null);
  } finally {
    QuickActionHUD.instance = previous;
    delete globalThis.matchMedia;
  }
});

test("同角色不同实例的连续补位依次播完，主动开启简化时仍有反馈", async () => {
  const hud = new BottomHUD();
  const events = [];
  hud.setSimpleMotion(true);
  const tray = fakeTray((index,transform)=>{
    if (transform==="translateY(0)") events.push("use"+index);
    else assert.equal(transform,"translateX(8px)");
  });
  let cards = "bcd";
  Object.assign(hud,{
    _bound:{id:"A",uuid:"Actor.A"}, _node:()=>tray, _onHudItemHoverEnd(){},
    getData:async()=>cards, _paintSkills:ids=>{ events.push(ids); tray.draw(); }, render:()=>events.push("done"),
  });
  await hud.onBagAdvanced({id:"B"},0);
  const first = hud.onBagAdvanced({id:"A"},0);
  cards = "bde";
  const second = hud.onBagAdvanced({id:"A"},1);
  await Promise.all([first,second]);
  assert.deepEqual(events,["use0","bcd","use1","bde","done"]);
  assert.equal(hud._refill,null);
});

test("快捷栏保留负号，理智从负到正显示红灰蓝三种底色", async t => {
  const config = globalThis.CONFIG, game = globalThis.game;
  t.after(() => { globalThis.CONFIG = config; globalThis.game = game; });
  globalThis.CONFIG = {};
  globalThis.game = { user: {} };
  const hud = new BottomHUD();
  for (const [value, color] of [[-45, "#b72832"], [0, "#716f73"], [45, "#2a77c6"]]) {
    hud._actor = { id: "actor", items: [], system: { sanity: { value } } };
    const data = await hud.getData();
    assert.equal(data.sanValue, value);
    assert.equal(data.sanColor, color);
  }
});

test("快捷栏缺失图标路径时按完整名称和类型解析，兼容中点、加号与旧版混乱", async t => {
  const { existsSync } = await import("node:fs");
  const { resolveBuffMeta } = await import("../module/sheets/item-sheet.mjs");
  const config = globalThis.CONFIG, game = globalThis.game;
  t.after(() => { globalThis.CONFIG = config; globalThis.game = game; });
  globalThis.CONFIG = {};
  globalThis.game = { user: {} };
  const hud = new BottomHUD();
  const buffs = [
    { type: "mourningAmmo", name: "生蝶·亡蝶", intensity: 10, stacks: 10 },
    { type: "custom", name: "再次装填 ・ 生蝶 • 亡蝶", icon: "" },
    { type: "chaos_plus", name: "陷入混乱+", icon: "" },
    { type: "chaos", name: "陷入混乱＋＋", icon: "systems/limbusCompany_FVTT/assets/icons/Buff_icon/陷入混乱.webp" },
    { type: "slashPowerUp", name: "斩击威力提升" },
    { type: "charge", name: "充能" },
    { type: "custom", name: "客制+效果", icon: "worlds/demo/buff.webp" },
    { type: "charge", name: "充能", whenAdded: "下回合" },
  ];
  const before = structuredClone(buffs);
  hud._actor = { id: "actor", items: [], system: { buffs } };
  const { buffSlots } = await hud.getData();
  const active = buffSlots.filter(slot => slot.buff);
  assert.equal(active.length, 7);
  const names = ["生蝶·亡蝶", "再次装填·生蝶·亡蝶", "陷入混乱+", "陷入混乱++", "斩击威力提升", "充能"];
  for (const [index, name] of names.entries()) {
    const { icon } = active[index];
    assert.equal(icon, resolveBuffMeta(name).icon);
    assert.ok(icon.endsWith(encodeURIComponent(name) + ".webp"));
    assert.ok(existsSync(new URL(icon.replace("systems/limbusCompany_FVTT/", "../"), import.meta.url)));
  }
  assert.equal(resolveBuffMeta("陷入混乱%2B%2B").icon, active[3].icon);
  assert.equal(resolveBuffMeta("charge").label, "充能");
  assert.equal(active[6].icon, "worlds/demo/buff.webp");
  assert.deepEqual(buffs, before);
});
