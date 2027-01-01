import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dragEventData, previewItem, isPrimaryGM } from "../module/helpers/foundry-compat.mjs";
import { isWithinInteractRange } from "../module/helpers/proximity.mjs";

// 装载真实系统入口，只提供命名空间下的面板和模板 API。旧入口由 npc-type.test 覆盖。
const init = [], sockets = [], hooks = new Map(), actorSheets = [], itemSheets = [], templates = [];
const noop = () => {};
globalThis.Actor = class {};
globalThis.Item = class {};
globalThis.foundry = {
  abstract: { TypeDataModel: class {} },
  utils: { deepClone: structuredClone },
  appv1: { api: { Application: class {} }, sheets: { ActorSheet: class {}, ItemSheet: class {} } },
  documents: { collections: {
    Actors: { registerSheet: (...args) => actorSheets.push(args) },
    Items: { registerSheet: (...args) => itemSheets.push(args) },
  } },
  applications: {
    handlebars: { loadTemplates: async paths => templates.push(...paths) },
    ux: { TextEditor: { implementation: { getDragEventData: event => event.payload } } },
  },
};
globalThis.CONFIG = { Actor: {}, Item: {}, Combat: { initiative: {} }, Canvas: {} };
globalThis.Hooks = {
  once: (name, fn) => { if (name === "init") init.push(fn); },
  on: (name, fn) => hooks.set(name, [...(hooks.get(name) ?? []), fn]),
};
globalThis.window = { addEventListener: noop };
globalThis.Handlebars = { registerHelper: noop };
globalThis.game = { settings: { register: noop, get: noop }, socket: { on: (_name, fn) => sockets.push(fn) }, keybindings: { register: noop }, user: {} };
await import("../module/limbusCompany_FVTT.mjs");
for (const fn of init) await fn();
const { ClashManager } = await import("../module/helpers/clash.mjs");
const { ClashVFX } = await import("../module/helpers/clash-vfx.mjs");
const { ClashKnockback } = await import("../module/helpers/knockback.mjs");
const { TokenActions } = await import("../module/helpers/token-actions.mjs");

test("系统清单独立声明全部角色和物品类型，初始化后每种类型都有数据模型", () => {
  const manifest = JSON.parse(readFileSync(new URL("../system.json", import.meta.url), "utf8"));
  const expected = {
    Actor: ["character", "npc", "merchant", "camp", "loot"],
    Item: ["equipment", "skill", "consumable", "material", "container", "skillbook", "recipebook", "panic", "background"],
  };
  for (const [kind, types] of Object.entries(expected)) {
    const declared = Object.keys(manifest.documentTypes[kind]).sort();
    const models = CONFIG[kind].dataModels;
    assert.deepEqual(declared, types.sort());
    assert.deepEqual(Object.keys(models).sort(), declared);
    for (const type of declared) {
      assert.ok(models[type].prototype instanceof foundry.abstract.TypeDataModel, `${kind}.${type}`);
      assert.equal(typeof models[type].defineSchema, "function", `${kind}.${type}`);
    }
  }
  assert.equal(existsSync(new URL("../template.json", import.meta.url)), false,
    "系统根目录残留 template.json 会触发 Foundry V14 软件包警告");
});

test("命名空间下初始化全部角色卡与物品卡，预载所有现存模板", () => {
  assert.equal(actorSheets.length, 10);
  assert.ok(actorSheets.every(([, cls]) => cls.prototype instanceof foundry.appv1.sheets.ActorSheet));
  assert.equal(itemSheets.length, 1);
  assert.ok(itemSheets[0][1].prototype instanceof foundry.appv1.sheets.ItemSheet);
  const dir = new URL("../templates/", import.meta.url);
  const paths = templates.map(path => path.replace("systems/limbusCompany_FVTT/templates/", ""));
  assert.deepEqual(paths.sort(), readdirSync(dir, { recursive: true }).filter(p => p.endsWith(".hbs")).sort());
  assert.ok(paths.every(path => existsSync(new URL(path, dir))));
});

test("物品拖放优先使用配置实现，兼容原生与封装事件；预览不创建或修改世界物品", t => {
  const event = { payload: { type: "Item", uuid: "Item.1" } };
  assert.equal(dragEventData(event), event.payload);
  assert.equal(dragEventData({ originalEvent: event }), event.payload);
  const cls = CONFIG.Item.documentClass;
  const original = { _id: "source", system: { quantity: 4 } };
  t.after(() => { CONFIG.Item.documentClass = cls; });
  CONFIG.Item.documentClass = class {
    static create() { assert.fail("不能调用世界写入 API"); }
    constructor(data) {
      assert.equal(data._id, undefined);
      data.system.quantity++;
      this.sheet = { render: (open, options) => [open, options.editable] };
    }
  };
  assert.deepEqual(previewItem(original), [true, false]);
  assert.deepEqual(original, { _id: "source", system: { quantity: 4 } });
});

const render = (root, flags) => {
  const message = { id: "id", flags: { limbusCompany_FVTT: flags } };
  for (const fn of hooks.get("renderChatMessageHTML")) fn(message, root);
};
const dom = nodes => ({ querySelectorAll: selector => nodes[selector] ? [nodes[selector]] : [] });
const button = () => Object.assign(new EventTarget(), { dataset: {} });
const click = node => node.dispatchEvent(new Event("click"));
const settle = () => new Promise(resolve => setImmediate(resolve));

test("只有可见的原生先攻标为速度，普通同公式骰、盲骰和重绘不沿用绿色", () => {
  const classes = new Set();
  const root = { ...dom({}), classList: {
    toggle(key, on) { if (on) classes.add(key); else classes.delete(key); },
  } };
  const message = { flags: { core: { initiativeRoll: true } }, isContentVisible: true,
    flavor: "小李 掷先攻！", rolls: [{ formula: "1d6 + 3", total: 4 }] };
  const draw = (msg, element = root) => {
    for (const fn of hooks.get("renderChatMessageHTML")) fn(msg, element);
    return classes.has("lc-speed-roll");
  };
  assert.equal(draw(message), true);
  assert.equal(draw({ ...message, flags: {} }), false);
  assert.equal(draw({ ...message, flavor: "" }, [root]), true);
  assert.equal(draw({ ...message, isContentVisible: false }), false);
  assert.equal(draw({ flavor: "D20 - Persistent Dice" }), false);
  assert.deepEqual(message.rolls, [{ formula: "1d6 + 3", total: 4 }]);
});

test("角色卡先攻传递 BUFF 修正后的速度，整轮汇总不另发单人消息", async t => {
  const previous = { game, Roll:globalThis.Roll, ChatMessage:globalThis.ChatMessage };
  t.after(() => Object.assign(globalThis, previous));
  let initiative;
  const messages = [];
  const combat = {id:"c",round:3,scene:{id:"s"},combatants:[
    {actorId:"a",update:data => { initiative = data.initiative; }},
  ]};
  globalThis.game = {combat};
  globalThis.Roll = class {
    constructor(formula, {mod}) { this.total = mod + 6; }
    async evaluate() {}
  };
  globalThis.ChatMessage = {
    getSpeaker: () => ({ actor:"a", scene:"s" }),
    create(msg) {
      const doc = { ...msg, updateSource: data => Object.entries(data).forEach(([key,v]) =>
        { doc.flags.limbusCompany_FVTT[key.split(".").at(-1)] = v; }) };
      for (const hook of hooks.get("preCreateChatMessage")) hook(doc);
      messages.push(doc);
    },
  };
  const actor = {id:"a", name:"甲", system:{attributes:{agi:3},buffs:[{type:"defensiveStance",stacks:1}]}};
  const roll = CONFIG.Actor.documentClass.prototype.rollSpeedInitiative.bind(actor);
  const result = await roll();
  assert.equal(result.total,9);
  assert.equal(initiative,4);
  const flags = messages[0].flags.limbusCompany_FVTT;
  assert.deepEqual(flags.speedInitiative, {total:initiative, range:"4–9"});
  assert.deepEqual(flags.initiativeContext, {scene:"s",combat:"c",round:3});
  await roll({chatMessage:false,updateCombatant:false});
  assert.equal(messages.length,1);
});

test("只注册 HTML 钩子，无 flags 的先攻折叠可展开，旧包装与原生重复渲染只响应一次", () => {
  assert.equal(hooks.get("renderChatMessageHTML").length, 1);
  assert.ok(!hooks.has("renderChatMessage"));
  const label = { textContent: "▼ 详情（2）" };
  const section = { style: { display: "none" }, classList: { contains: k => k === "limbus-detail-section" } };
  const row = Object.assign(button(), { querySelector: () => label, nextElementSibling: section });
  const root = dom({ ".limbus-detail-toggle-row": row });
  render([root]);
  render(root);
  click(row);
  assert.equal(label.textContent, "▲ 详情（2）");
  assert.equal(section.style.display, "");
  click(row);
  assert.equal(section.style.display, "none");
});

test("重绘后只执行最新一组结算，流血、双方伤害、追加伤害、反应顺序不变", async t => {
  const calls = [];
  const def = {oldHp:50, newHp:41, maxHp:50}, atk = {oldHp:30, newHp:24, maxHp:40};
  t.mock.method(ClashManager, "_flushTakeAgg", () => new Map([["a",atk],["d",def]]));
  for (const method of ["_beginTakeAgg", "_beginPanicAgg", "_flushPanicAgg"]) t.mock.method(ClashManager, method, noop);
  for (const method of ["settleBleed", "runExtraDamage", "runSkillLaunches", "runReactionCheck"]) {
    t.mock.method(ClashManager, method, () => calls.push(method));
  }
  t.mock.method(ClashManager, "handleApplyDamage", (actor, damage) => calls.push([actor, damage]));
  const btn = button();
  const root = dom({ ".clash-btn-settle": btn, ".clash-btn-apply-damage": btn });
  const spread = t.mock.method(ClashManager, "startWeightSpread", noop);
  for (const type of ["clash-resolve", "clash-block", "clash-counter"]) {
    const flags = { type, targetActorId: "d", damage: 9, defActorId: "d", atkActorId: "a",
      damageToDefActor: 9, damageToAtkActor: 6, skillLaunches: [{}], reactionCheck: {},
      weightSpread: {spreadMode:"line"}, spreadToDef: {spreadMode:"line"}, spreadToAtk: {spreadMode:"cone"} };
    render(root, { ...flags, damage: 99 });
    render(root, flags);
    click(btn);
    await settle();
    assert.deepEqual(spread.mock.calls.map(c => c.arguments), [
      [{spreadMode:"line"}, "d", 9, def], ...(type === "clash-counter" ? [[{spreadMode:"cone"}, "a", 6, atk]] : []),
    ]);
    spread.mock.resetCalls();
    assert.deepEqual(calls.splice(0), [
      "settleBleed", ["d", 9], ...(type === "clash-counter" ? [["a", 6]] : []),
      "runExtraDamage", "runSkillLaunches", "runReactionCheck",
    ]);
  }
  render(root);
  click(btn);
  await settle();
  assert.deepEqual(calls, []);
});

test("对抗、承受和扩散只走各自的入口，玩家和取消确认的 GM 不会重掷", async t => {
  const calls = [];
  for (const name of ["showRespondDialog", "handleDirectTake", "handleWeightTake", "redoClash", "redoDirectTake"]) {
    t.mock.method(ClashManager, name, () => calls.push(name));
  }
  const duel = button(), take = button(), spread = button(), redo = button();
  const root = dom({ ".clash-btn-clash": duel, ".clash-btn-take": take,
    ".clash-btn-weight-take": spread, ".clash-btn-redo": redo });
  render(root, { type: "clash-initiate" });
  render(root, { type: "clash-initiate" });
  click(duel);
  click(take);
  render(root, { type: "clash-weight-spread" });
  click(take);
  click(spread);
  assert.deepEqual(calls.splice(0), ["showRespondDialog", "handleDirectTake", "handleWeightTake"]);

  let confirmed = false;
  globalThis.Dialog = { confirm: async () => { calls.push("confirm"); return confirmed; } };
  t.after(() => { delete globalThis.Dialog; delete game.user.isGM; });
  render(root, { type: "clash-resolve", directRedo: {} });
  game.user.isGM = false;
  click(redo);
  await settle(); // 两个用户各自的点击隔一个事件循环
  assert.deepEqual(calls, []);
  game.user.isGM = true;
  click(redo);
  await settle();
  assert.deepEqual(calls.splice(0), ["confirm"]);
  confirmed = true;
  click(redo);
  await settle();
  render(root, { type: "clash-counter", redoData: {} });
  click(redo);
  await settle();
  assert.deepEqual(calls, ["confirm", "redoDirectTake", "confirm", "redoClash"]);
});

test("角色鉴定将消息样式写到 style，文档 type 不写数字", async () => {
  const { AttributeCheckDialog } = await import("../module/helpers/dice.mjs");
  globalThis.CONST = { CHAT_MESSAGE_STYLES: { OTHER: 0 } };
  globalThis.Roll = class { async evaluate() { this.terms = [{ results: [{ result: 1 }, { result: 99 }] }]; } };
  let result;
  globalThis.ChatMessage = { getSpeaker: noop, create: data => { result = data; } };
  await AttributeCheckDialog._executeRoll({ name: "测试" }, "智力", 2, 0, 0);
  assert.equal(result.style, 0);
  assert.ok(!("type" in result));
});

test("不同楼层的重叠 Token 不阻挡、不误选、不参与范围效果，V13 继续按平面计算", async t => {
  const actor = { id: "actor", type: "character", isOwner: true };
  const make = (id, level, x) => ({ id, actor, center: { x, y: 50 }, document: { level, x, y: 0 } });
  const first = make("1", "A", 50), other = make("2", "B", 150);
  globalThis.canvas = {
    ready: true, scene: { id: "map" }, level: { id: "A" }, grid: { size: 100 },
    dimensions: { sceneX: 0, sceneY: 0, sceneWidth: 500, sceneHeight: 500 },
    tokens: { placeables: [other, first], controlled: [first] },
  };
  t.after(() => delete globalThis.canvas);
  assert.equal(TokenActions.tokenOf(actor), first);
  assert.equal(TokenActions.tokenOf({ ...actor, token: other.document }), null);
  assert.equal(ClashManager._cellDist(first, other), Infinity);
  assert.equal(ClashKnockback._blocked(first, first.center, other.center), false);
  assert.equal(await ClashKnockback.approach(first, other), false);
  assert.equal(isWithinInteractRange({}, { token: other }).ok, false);
  delete canvas.level;
  delete first.document.level;
  delete other.document.level;
  assert.equal(ClashKnockback._blocked(first, first.center, other.center), true);
  assert.equal(ClashManager._cellDist(first, other), 1);
  assert.equal(isWithinInteractRange({}, { token: other }).ok, true);
});

test("演出广播携带楼层，不在另一楼层移动镜头，旧消息仍可播放", t => {
  globalThis.canvas = { scene: { id: "map" }, level: { id: "A" } };
  t.after(() => delete globalThis.canvas);
  let sent;
  const seen = [];
  game.socket.emit = (_, payload) => { sent = payload; };
  t.mock.method(ClashVFX, "panTo", point => seen.push(point));
  ClashVFX._emit({ type: "clashVfx", kind: "pan", point: { x: 2, y: 3 } });
  assert.equal(sent.levelId, "A");
  canvas.level.id = "B";
  ClashVFX.handleSocketMsg(sent);
  assert.equal(seen.length, 0);
  canvas.level.id = "A";
  ClashVFX.handleSocketMsg(sent);
  ClashVFX.handleSocketMsg({ ...sent, levelId: undefined });
  assert.equal(seen.length, 2);
});

test("同一结算尚未完成时，双击和重绘都不会再次扣血", async t => {
  const btn = button(), root = dom({ ".clash-btn-settle": btn });
  const flags = { type: "clash-resolve", targetActorId: "t", damage: 9 };
  let count = 0;
  const gate = Promise.withResolvers();
  for (const key of ["_beginTakeAgg", "_beginPanicAgg", "_flushTakeAgg", "_flushPanicAgg", "settleBleed", "runExtraDamage"])
    t.mock.method(ClashManager, key, noop);
  t.mock.method(ClashManager, "handleApplyDamage", async () => { count++; await gate.promise; });
  render(root, flags);
  click(btn);
  click(btn);
  await settle();
  render(root, flags);
  click(btn);
  await settle();
  assert.equal(count, 1);
  gate.resolve();
  await settle();
  render(root, { ...flags, damage: 5 });
  click(btn);
  await settle();
  assert.equal(count, 2);
});

test("V14 的未链接副本保留独立数值，修改角色或单个 Token 不会批量写入另一方", async t => {
  const previous = globalThis.game;
  t.after(() => { globalThis.game = previous; });
  const writes = [];
  const base = { type: "npc", id: "base", update: data => writes.push(data),
    system: { toObject: () => ({ hp: { value: 60 } }) } };
  const token = { id: "copy", actorId: "base", actorLink: false, actor: {
    system: { toObject: () => ({ hp: { value: 5 } }) },
  } };
  const scene = { tokens: { contents: [token] }, updateEmbeddedDocuments: (_type, data) => writes.push(data) };
  globalThis.game = { release: { generation: 14 }, user: { isGM: true, isActiveGM: true },
    actors: new Map([["base", base]]), scenes: { contents: [scene] } };
  await hooks.get("updateActor")[0](base, { system: { hp: { value: 60 } } });
  await hooks.get("updateToken")[0](token, { delta: { system: { hp: { value: 5 } } } });
  assert.deepEqual(writes, []);
  assert.equal(token.actorLink, false);
  game.release.generation = 13;
  await hooks.get("updateToken")[0](token, { delta: { system: {} } });
  assert.equal(writes.length, 1);
});

test("联机广播只由主 GM 写入，交接后新主 GM 接管，反应仍送达所有客户端", async t => {
  const previous = globalThis.game, oldUuid = globalThis.fromUuid;
  t.after(() => { globalThis.game = previous; globalThis.fromUuid = oldUuid; });
  const gm1 = { id: "a", isGM: true, active: true }, gm2 = { id: "b", isGM: true, active: true };
  const player = { id: "c", isGM: false, active: true };
  const operations = [], reactions = [];
  const users = [gm1, gm2, player];
  users.activeGM = gm1;
  globalThis.game = { users, user: player, actors: new Map(), settings: { get: noop,
    set: () => operations.push("资源:" + game.user.id) } };
  globalThis.fromUuid = async () => ({ update: () => operations.push("文档:" + game.user.id) });
  t.mock.method(ClashManager, "_checkAndOfferReactions", () => reactions.push(game.user.id));
  assert.equal(sockets.length, 1);
  for (const user of users) {
    game.user = user;
    await sockets[0]({ type: "gmDocUpdate", uuid: "test", data: {} });
    await sockets[0]({ type: "replaceFieldResources", data: {} });
    await sockets[0]({ type: "reactionCheck", data: {} });
  }
  assert.deepEqual(operations, ["文档:a", "资源:a"]);
  assert.deepEqual(reactions, ["a", "b", "c"]);
  users.activeGM = gm2;
  for (const user of users) {
    game.user = user;
    await sockets[0]({ type: "gmDocUpdate", uuid: "test", data: {} });
  }
  assert.deepEqual(operations, ["文档:a", "资源:a", "文档:b"]);
  game.user = { isGM: true, isActiveGM: false, id: "b" };
  assert.equal(isPrimaryGM(), false);
});

test("多位 GM 收到同一玩家的结算请求，只有主 GM 计算并清理消息", async t => {
  const previous = globalThis.game;
  t.after(() => { globalThis.game = previous; });
  const gm = { isGM: true, isActiveGM: true }, other = { isGM: true, isActiveGM: false };
  const actor = { name: "防守方", items: new Map([["skill", {}]]) };
  globalThis.game = { actors: new Map([["d", actor]]) };
  let resolved = 0, deleted = 0;
  t.mock.method(ClashManager, "_sendResponseAndResolve", () => resolved++);
  const flags = { type: "clashResolveTrigger", defActorId: "d", defItemId: "skill", defRollTotal: 12 };
  const msg = { flags: { limbusCompany_FVTT: flags }, delete: async () => deleted++ };
  for (const user of [gm, other, { isGM: false }]) {
    game.user = user;
    for (const fn of hooks.get("createChatMessage")) await fn(msg);
  }
  assert.equal(resolved, 1);
  await new Promise(resolve => setTimeout(resolve, 340));
  assert.equal(deleted, 1);
});

test("同坐标切到其它楼层时，旧生命环从场景移除", async t => {
  const { TokenRingHUD } = await import("../module/helpers/token-ring-hud.mjs");
  const removed = [];
  const token = { actor: { type: "npc" }, document: { level: "lower" }, _limbusRing: {
    parent: { removeChild: () => removed.push("detach") }, destroy: () => removed.push("destroy"),
  } };
  const enabled = TokenRingHUD._enabled;
  TokenRingHUD._enabled = true;
  t.mock.method(TokenRingHUD, "_showsFor", () => true);
  globalThis.canvas = { level: { id: "upper" } };
  t.after(() => { TokenRingHUD._enabled = enabled; delete globalThis.canvas; });
  TokenRingHUD.draw(token);
  assert.deepEqual(removed, ["detach", "destroy"]);
  assert.equal(token._limbusRing, undefined);
});

test("首回合只挂接公开先攻，后续每轮批量重掷并按追踪器顺序给出同款报告", async t => {
  const saved = { game, ChatMessage:globalThis.ChatMessage };
  t.after(() => Object.assign(globalThis,saved));
  const messages = [], rolled = [], updates = [];
  globalThis.game = {user:{isGM:true,isActiveGM:true}};
  globalThis.ChatMessage = { create:data => messages.push(data) };
  const units = ["小李","黎明沙包","不二"].map((name,index) => {
    const id = "unit"+index;
    const actor = {
      id,name,img:"/img/"+index,type:"character",
      system:{buffs:[],ap:{value:3},skills:{basic:["skill"]}},
      items:new Map([["skill",{name:"应战"}]]),getFlag:noop,unsetFlag:noop,update:noop,
      async rollSpeedInitiative(options) {
        assert.deepEqual(options,{updateCombatant:false,chatMessage:false});
        rolled.push(id);
        const min = [8,10,14][index];
        return {total:99,finalTotal:[8,11,19][index],speedMin:min,speedMax:min+5};
      },
    };
    return {id,actor,actorId:id,tokenId:id,initiative:[8,11,10][index]};
  });
  const combat = {id:"round-report",round:1,scene:{id:"scene"},turn:0,
    combatants:units,turns:[units[1],units[2],units[0]],
    updateEmbeddedDocuments(kind,data) {
      assert.equal(kind,"Combatant");
      updates.push(data);
      this.turns=[units[2],units[1],units[0]];
    },
    update(data,options) {
      assert.deepEqual(data,{turn:0});
      assert.equal(options.diff,false);
    },
  };
  for (const method of ["restoreActorItemMods","_revertTempSkillConverts","decayTremorFamily","_cleanupTremorDependents"])
    t.mock.method(ClashManager,method,noop);
  t.mock.method(ClashManager,"_applyActivities",(item,trigger,ctx) => {
    const actor = ctx.owner;
    if (combat.round === 1 && (trigger !== "回合开始时" || actor !== units[0].actor)) return;
    if (trigger === "回合结束时" && actor !== units[2].actor) return;
    ctx._actMsgs.push({trigger,ownerName:actor.name,itemName:item.name,
      msgs:[trigger === "回合开始时" ? actor.name + " 获得 1 层【强壮】" : "不二 的【震颤】已消散。"]});
  });
  const advance = async round => {
    combat.round=round;
    for (const handler of hooks.get("updateCombat")) {
      if (handler.constructor.name === "AsyncFunction") await handler(combat,{round});
    }
  };
  await advance(1);
  await advance(1);
  assert.equal(messages.length,1);
  assert.equal(rolled.length,0);
  assert.equal(updates.length,0);
  assert.equal(messages[0].flags.limbusCompany_FVTT.initiativeOpening.combat,combat.id);
  assert.match(messages[0].content,/回合开始（1）/);
  assert.doesNotMatch(messages[0].content,/上回合结束|原记录|回合开始时/);
  await advance(2);
  assert.equal(messages.length,2);
  assert.equal(rolled.length,3);
  assert.equal(updates.length,1);
  assert.deepEqual(updates[0].map(u=>u.initiative),[8,11,19]);
  for (const [index,{content}] of messages.entries()) {
    assert.match(content,/lc-speed-card/);
    assert.ok(content.includes("第 "+(index+1)+" 回合"));
    assert.ok(content.indexOf("lc-speed-board") < content.indexOf("lc-speed-effects"));
  }
  const html = messages[1].content;
  assert.match(html,/不二[\s\S]+14–19[\s\S]+>19<[/]strong>[\s\S]+黎明沙包[\s\S]+小李/);
  assert.match(html,/上回合结束（1）[\s\S]+回合开始（3）/);
});

test("恐慌战报保留鉴定与满点触发顺序，共用角色序号，人数和计数不重复", async t => {
  const previous = { game, ChatMessage: globalThis.ChatMessage, Roll: globalThis.Roll };
  t.after(() => Object.assign(globalThis, previous));
  const messages = [], rolls = [6, 10], updates = [];
  globalThis.ChatMessage = { create: data => messages.push(data) };
  globalThis.game = { combat: { round: 7 } };
  globalThis.Roll = class {
    constructor(formula) { assert.equal(formula, "1d10"); }
    async evaluate() { this.total = rolls.shift(); }
  };
  const makeActor = (id, side) => Object.assign(Object.create(CONFIG.Actor.documentClass.prototype), {
    id, name: "同名", img: id + ".webp", type: "character",
    system: { attributes: { int: 6 }, panicCounters: { [side]: 2 } },
    getFlag: noop,
    _safeUpdateSelf(data) {
      updates.push(data);
      this.system.panicCounters[side] = data["system.panicCounters." + side];
    },
    setSanity(value) { this.resetValue = value; },
    triggerPanicActivities(slot, trigger) {
      assert.equal(slot, "panic");
      ClashManager.pushPanicActMsgs(side, [{ trigger, itemName: "试炼", msgs: [id + " 生效"] }]);
    },
  });
  const first = makeActor("alpha", "resolve"), second = makeActor("beta", "fear");
  await ClashManager.withPanicAgg(async () => {
    await first.performPanicCheck();
    game.combat.round = 8;
    await second.performPanicCheck();
  });
  assert.equal(messages.length, 1);
  assert.deepEqual(rolls, []);
  assert.deepEqual(updates, [{ "system.panicCounters.resolve": 3 }, { "system.panicCounters.fear": 3 }]);
  assert.deepEqual([first.resetValue, second.resetValue], [20, -20]);
  const html = messages[0].content;
  assert.match(html, /lc-panic-card[\s\S]+恐慌鉴定[\s\S]+2 人[\s\S]+第 7 回合/);
  assert.deepEqual([...html.matchAll(/lc-panic-rank">(\d+)</g)].map(m => m[1]), ["1", "1", "2", "2"]);
  assert.match(html, /1d10 = 6（智力 6）[\s\S]+坚定 \+1[\s\S]+触发坚定[\s\S]+1d10 = 10（智力 6）[\s\S]+恐惧 \+1[\s\S]+触发恐慌/);
  assert.equal(html.match(/class="pc-dot( on)?"/g).length, 24);
  assert.equal(html.match(/class="pc-dot on"/g).length, 12);
  assert.match(html, /lc-panic-effects[\s\S]+恐慌触发（1）[\s\S]+beta 生效[\s\S]+坚定触发（1）[\s\S]+alpha 生效/);
  assert.doesNotMatch(html, /恐慌触发时|坚定触发时|lc-speed-board/);
});

test("战斗外的士气低落独立发卡，无空折叠、虚假回合或原始 HTML", async t => {
  const previous = { game, ChatMessage: globalThis.ChatMessage };
  t.after(() => Object.assign(globalThis, previous));
  const messages = [];
  globalThis.game = {};
  globalThis.ChatMessage = { create: data => messages.push(data) };
  await ClashManager.recordPanic({ name: "甲<&" }, "士气低落", "fear", { fear: 1, resolve: 2 }, "理智 -40");
  assert.equal(messages.length, 1);
  const html = messages[0].content;
  assert.match(html, /1 人[\s\S]+lc-panic-face">甲<[\s\S]+甲&lt;&amp;[\s\S]+理智 -40/);
  assert.match(html, /lc-panic-result is-fear[\s\S]+士气低落[\s\S]+坚定 2\/3 · 恐惧 1\/3/);
  assert.doesNotMatch(html, /lc-panic-round|lc-panic-effects|等待先攻|<img/);
});
