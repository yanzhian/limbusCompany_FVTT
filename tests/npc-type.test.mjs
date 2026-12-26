import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isUnit } from "../module/helpers/actor-types.mjs";
import { isNPC, isRemains } from "../module/helpers/npc.mjs";

// 执行真实系统入口的 init 钩子，检查创建列表、数据模型与模板按同一类型注册。
const read = (path) => JSON.parse(readFileSync(new URL("../" + path, import.meta.url), "utf8"));
const init = [];
const combatStart = [];
const sheets = [];
const noop = () => {};
globalThis.Application = globalThis.ActorSheet = globalThis.ItemSheet = globalThis.Item = class {};
globalThis.Actor = class {
  async _preCreate() {}
  updateSource(changes) { this.changes = changes; }
  prepareDerivedData() {}
};
globalThis.foundry = { abstract: { TypeDataModel: class {} }, utils: { deepClone: structuredClone } };
globalThis.CONFIG = { Actor: {}, Item: {}, Combat: { initiative: {} } };
globalThis.Hooks = {
  once: (name, fn) => { if (name === "init") init.push(fn); },
  on: (name, fn) => { if (name === "combatStart") combatStart.push(fn); },
};
globalThis.window = { addEventListener: noop };
globalThis.Handlebars = { registerHelper: noop };
globalThis.loadTemplates = noop;
globalThis.game = { settings: { register: noop }, socket: { on: noop }, keybindings: { register: noop } };
globalThis.Items = { registerSheet: noop };
globalThis.Actors = { registerSheet: (id, cls, opts) => sheets.push({ id, cls, ...opts }) };
await import("../module/limbusCompany_FVTT.mjs");
for (const fn of init) await fn();

test("创建角色可选独立 NPC 类型，默认全屏 NPC 卡，原玩家卡的默认值和可选模板不变", () => {
  const manifest = read("system.json");
  const types = Object.keys(manifest.documentTypes.Actor);
  assert.ok(types.includes("npc"));
  assert.deepEqual(read("template.json").Actor.types, types);
  assert.equal(read("lang/zh-CN.json").TYPES.Actor.npc, "NPC");
  const models = CONFIG.Actor.dataModels;
  assert.deepEqual(Object.keys(models).sort(), types.sort());
  assert.ok(models.npc.prototype instanceof models.character);
  const registered = (type) => sheets.filter(s => s.id === manifest.id && s.types.includes(type));
  const defaults = (type) => registered(type).filter(s => s.makeDefault).map(s => s.cls.name);
  assert.deepEqual(defaults("npc"), ["LimbusFullscreenNPCSheet"]);
  assert.deepEqual(defaults("character"), ["LimbusActorSheet"]);
  assert.ok(registered("character").some(s => s.cls.name === "LimbusFullscreenNPCSheet" && !s.makeDefault));
});

test("NPC 原型 Token 绑定自身，攻防、理智和装备技能沿用角色规则，设施不参与", async () => {
  const actor = new CONFIG.Actor.documentClass();
  actor.type = "npc";
  actor.system = {
    hp: { value: 10 }, sanity: { value: -45 },
    atk: { base: 7, extra: 2 }, def: { base: 4, extra: 1 },
    skills: { basic: ["a", null, "b"] },
  };
  assert.equal(isNPC(actor), true);
  assert.equal(isRemains(actor), false);
  assert.equal(actor.hasSanity, true);
  await actor._preCreate();
  assert.equal(actor.changes["prototypeToken.actorLink"], true);
  actor.prepareDerivedData();
  assert.equal(actor.system.atk.total, 9);
  assert.equal(actor.system.def.total, 5);
  assert.equal(actor.system.equippedBasicSkillCount, 2);
  assert.equal(actor.system.isInPanic, true);
  actor.flags = { limbusCompany_FVTT: { npcCreature: true } };
  actor.prepareDerivedData();
  assert.equal(actor.hasSanity, false);
  assert.equal(actor.system.isInPanic, false);
  for (const type of ["loot", "merchant", "camp"]) assert.equal(isUnit({ type }), false);
});

test("战斗开始初始化存活的 NPC，跳过死亡和无控制权的单位", async () => {
  const reset = [];
  const unit = (id, value, isOwner = true) => ({
    actor: {
      id, type: "npc", isOwner, system: { hp: { value } },
      async longRest() { reset.push(id); },
      async update() {},
      async unsetFlag() {},
    },
  });
  game.user = { isGM: false };
  const combatants = [unit("live", 3), unit("dead", 0), unit("other", 5, false)];
  for (const fn of combatStart) await fn({ combatants });
  assert.deepEqual(reset, ["live"]);
});

test("GM 选中独立 NPC 时快捷操作 HUD 追踪该角色", async () => {
  const { QuickActionHUD } = await import("../module/sheets/quick-action-hud.mjs");
  const actor = { type: "npc", id: "enemy" };
  game.user = { isGM: true };
  globalThis.canvas = { tokens: { controlled: [{ actor }] } };
  const hud = QuickActionHUD.instance = new QuickActionHUD();
  hud.render = noop;
  QuickActionHUD.onControlToken();
  assert.equal(hud._actor, actor);
  assert.equal(hud._hasSelection, true);
});
