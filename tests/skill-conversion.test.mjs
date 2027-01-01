import test from "node:test";
import assert from "node:assert/strict";
import { readySkillIds } from "../module/helpers/ready-sparkle.mjs";
import { equipFromContainer, unequipStoredItem } from "../module/helpers/container-rules.mjs";

globalThis.Actor = globalThis.ActorSheet = globalThis.Application = globalThis.ItemSheet = globalThis.Item = class {};
globalThis.foundry = { abstract: { TypeDataModel: class {} }, utils: { deepClone: structuredClone } };
globalThis.game = { user: {isGM:true} };
globalThis.CONFIG = { LIMBUSCOMPANY: { EGO_GRADES: ["ZAYIN"] } };
const { LimbusActor } = await import("../module/documents/actor.mjs");
const { LimbusActorSheet } = await import("../module/sheets/actor-sheet.mjs");
const { BottomHUD } = await import("../module/sheets/bottom-hud.mjs");
const { ClashManager } = await import("../module/helpers/clash.mjs");

// 只模拟 Foundry 文档写入及 updateActor 回调。技能转换、临时记录和抽牌均走正式代码。
function setup(t, basic = ["a", "b", "c", "d", "e", "f"]) {
  const actor = new LimbusActor();
  actor.id = t.name;
  actor.system = { skills: {basic, defense:"guard", ego:{ ZAYIN:"ego" }} };
  actor.sheet = new LimbusActorSheet();
  actor.sheet.actor = actor;
  t.after(() => { actor.sheet._combatBagState = null; });
  const flags = {};
  actor.canUserModify = () => true;
  actor.getFlag = (_, key) => flags[key];
  actor.update = async (patch, options = {}) => {
    for (const [path, value] of Object.entries(patch)) {
      const [root, group, key, sub] = path.split(".");
      if (root === "flags") flags[key] = value;
      else if (sub) actor.system[group][key][sub] = value;
      else actor.system[group][key] = value;
    }
    LimbusActorSheet.syncCombatBag(actor, options.lcConvertedSlots);
  };
  actor.items = [...new Set([...basic.filter(Boolean),"guard","ego","boost"])].map(id =>
    ({id, name:id, type:"skill", system:{}, parent:actor}));
  actor.items.get = id => actor.items.find(item => item.id === id);
  const hud = new BottomHUD();
  hud._actor = actor;
  hud._ensureBagState();
  const bag = actor.sheet._combatBagState;
  const convert = async (from, relDuration = "afterUse") => {
    const item = actor.items.get(from);
    item.system.activities = [{ trigger:"命中时", effects:[
      {type:"relatedSkillConvert", relSkillName:actor.items.get("boost").name, relDuration},
    ]}];
    await ClashManager._applyActivities(item, "命中时", { owner:actor, _actMsgs:[] });
  };
  return { actor, bag, hud, convert };
}

function withBudget(t) {
  const data = setup(t, ["a", null, "c", null, null, null]);
  const { actor } = data;
  const warnings = [];
  globalThis.ui = { notifications: { warn: message => warnings.push(message) } };
  game.i18n = { format: key => key };
  const costs = { a: 10, c: 10, guard: 1, ego: 5, boost: 10 };
  for (const item of actor.items) {
    item.system.type = item.id === "guard" ? "defense" : item.id === "ego" ? "ego" : "basic";
    item.getStellarCost = () => costs[item.id];
  }
  actor.items.get("guard").name = "守护者";
  actor.items.get("boost").name = "黎明将至";
  Object.assign(actor.system, { level: 1, equipment: {}, stellarMotes: { value: 5, max: 31 } });
  actor.items.push({ id: "coat", uuid: "Actor.test.Item.coat", type: "equipment",
    system: { subtype: "upper" }, getStellarCost: () => 5 });
  return { ...data, warnings };
}

test("守护者 1 星芒转换为黎明将至 10 星芒，剩余 5 点仍可穿上装，转回后预算不变", async t => {
  const { actor, convert, warnings } = withBudget(t);
  assert.equal(actor._calcEquippedStellarCost(), 26);
  await convert("guard");
  assert.equal(actor.system.skills.defense, "boost");
  assert.equal(actor._calcEquippedStellarCost(), 26);
  assert.equal(actor.sheet._calcEquippedStellarCost(), 26);
  await actor.equipToGrid("coat", 0);
  assert.equal(actor.system.equipment.slot0, "coat");
  assert.equal(actor.system.stellarMotes.value, 0);
  await ClashManager._revertTempSkillConvertsOnUse(actor, "boost");
  assert.equal(actor.system.skills.defense, "guard");
  assert.equal(actor._calcEquippedStellarCost(), 31);
  assert.deepEqual(warnings, []);
});

test("上装放回容器、守备永久转换、重新穿戴和长休后均按原技能计费", async t => {
  const { actor, convert, warnings } = withBudget(t);
  const coat = actor.items.get("coat");
  const box = { id: "box", type: "container", parent: actor, system: { contents: [] },
    async update(data) { this.system.contents = data["system.contents"]; } };
  actor.items.push(box);
  await actor.equipToGrid(coat.id, 0);
  box.system.contents.push({ uuid: coat.uuid });
  await unequipStoredItem(box, coat);
  await convert("guard", "permanent");
  await equipFromContainer(actor, coat, box.id, 3);
  await ClashManager._revertTempSkillConverts(actor, "all");
  assert.equal(actor.system.skills.defense, "boost");
  assert.deepEqual(box.system.contents, []);
  assert.equal(actor.system.equipment.slot3, coat.id);
  assert.equal(actor.checkStellarCost(coat).current, 0);
  await actor.unequipSkill("boost");
  assert.equal(actor.system.stellarMotes.value, 1);
  assert.equal(actor.system.skills.defense, null);
  assert.deepEqual(warnings, []);
});

test("连续转换后角色卡快捷装备读取真实余额，转换回原技能后清理记录", async t => {
  const { actor, convert } = withBudget(t);
  await convert("guard", "permanent");
  actor.items.push({ id: "next", type: "skill", system: { type: "defense" }, getStellarCost: () => 5 });
  await actor.replaceSkillSlot("boost", "next");
  assert.equal(actor.sheet._calcEquippedStellarCost(), 26);
  actor.sheet.element = { find: () => ({ text: () => "0" }) };
  const click = { currentTarget: { dataset: { itemId: "coat" } }, preventDefault() {} };
  await actor.sheet._onQuickToggleEquip(click, "item");
  assert.equal(actor.system.equipment.slot0, "coat");
  await actor.replaceSkillSlot("next", "guard");
  assert.deepEqual(actor.getFlag("limbusCompany_FVTT", "skillCostOrigins"), []);
  await actor.sheet._onQuickToggleEquip(click, "item");
  assert.equal(actor.system.stellarMotes.value, 5);
});

test("替换守备只退原来的 1 点，真正不足时有中文提示，换装后旧还原任务失效", async t => {
  const { actor, convert, warnings } = withBudget(t);
  await convert("guard");
  await actor.equipToGrid("coat", 0);
  const replacement = { type: "skill", id: "next", system: { type: "defense" }, getStellarCost: () => 5 };
  actor.items.push(replacement);
  await actor.equipSkill(replacement.id);
  assert.match(warnings.pop(), /星芒不足.*5.*1\/31/);
  assert.equal(actor.system.skills.defense, "boost");
  assert.equal(readySkillIds(actor).size, 1);
  await actor.unequipFromGrid(0);
  await actor.equipSkill(replacement.id);
  await ClashManager._revertTempSkillConvertsOnUse(actor, "boost");
  assert.equal(actor.system.skills.defense, replacement.id);
  assert.equal(actor._calcEquippedStellarCost(), 30);
  assert.equal(actor.system.stellarMotes.value, 1);
  assert.equal(readySkillIds(actor).size, 0);
});

test("基础、守备和 E.G.O 转为同一个形态后换位、卸下和还原，分别按原槽收费", async t => {
  const { actor, convert } = withBudget(t);
  actor.items.get("a").getStellarCost = () => 1;
  await convert("a");
  await convert("guard");
  await convert("ego");
  assert.equal(actor._calcEquippedStellarCost(), 17);
  await actor.equipSkillToSlot("boost", 2, 0);
  assert.equal(actor._calcEquippedStellarCost(), 17);
  await actor.unequipSkill("boost", { kind: "ego", grade: "ZAYIN" });
  assert.equal(actor.system.stellarMotes.value, 19);
  assert.equal(actor.system.skills.defense, "boost");
  assert.equal(actor.system.skills.basic[2], "boost");
  await ClashManager._revertTempSkillConverts(actor, "all");
  assert.equal(actor.system.skills.ego.ZAYIN, null);
  assert.equal(actor.system.skills.defense, "guard");
  assert.deepEqual(actor.system.skills.basic.slice(0, 3), ["c", null, "a"]);
  assert.equal(actor._calcEquippedStellarCost(), 12);
  assert.deepEqual(actor.getFlag("limbusCompany_FVTT", "skillCostOrigins"), []);
});

test("旧临时转换沿链找到来源，旧永久衍生卡仅在来源唯一时恢复，手动装备照原价计", t => {
  const { actor } = withBudget(t);
  const slot = { kind: "defense" };
  actor.system.skills.defense = "boost";
  actor.getFlag = (_, k) => k === "tempSkillConverts" ? [
    { slot, from: "guard", to: "middle" }, { slot, from: "middle", to: "boost" },
  ] : undefined;
  assert.equal(actor._calcEquippedStellarCost(), 26);
  actor.getFlag = () => undefined;
  const target = actor.items.get("boost");
  const source = actor.items.get("guard");
  source.system.activities = [{ effects: [{ type: "relatedSkillConvert", relSkillName: target.name }] }];
  assert.equal(actor._calcEquippedStellarCost(), 35);
  target.system.noEquip = true;
  assert.equal(actor._calcEquippedStellarCost(), 26);
  actor.items.push({ ...source, id: "second", getStellarCost: () => 5 });
  assert.equal(actor._calcEquippedStellarCost(), 35);
});

test("转换按来源槽同时更新 HUD、手牌与预备池，跨包重复抽到也一起还原", async t => {
  const {actor, bag, hud, convert} = setup(t);
  const original = bag.slots;
  const pool = bag.pool;
  const id = original[1];
  const swapped = ids => ids.map(x => x === id ? "boost" : x);
  await convert(id);
  assert.deepEqual(bag.equipped, actor.system.skills.basic);
  assert.deepEqual(bag.slots, swapped(original));
  assert.deepEqual(bag.pool, swapped(pool));
  assert.deepEqual((await hud.getData()).basicSkills.map(s => s.item.id), swapped(original.slice(0,3)));
  assert.deepEqual([...readySkillIds(actor)], ["boost"]);

  // 保留左手强化牌，右手连续抽到下一包的同一张牌。
  bag.advance(0);
  while (bag.pool.includes("boost")) bag.advance(1);
  assert.equal(bag.slots.filter(x => x === "boost").length, 2);
  const hand = bag.slots;
  const remaining = bag.pool;
  await ClashManager._revertTempSkillConvertsOnUse(actor, "boost");
  assert.deepEqual(bag.slots, hand.map(x => x === "boost" ? id : x));
  assert.deepEqual(bag.pool, remaining);
  assert.equal(readySkillIds(actor).size, 0);
});

test("基础、守备和 E.G.O 共用强化形态，使用后分别还原且保留原有同名牌", async t => {
  const {actor, bag, hud, convert} = setup(t, ["boost", null, "a", "b", null, "c"]);
  const before = [bag.equipped, bag.slots, bag.pool];
  await convert("a");
  await convert("guard");
  await convert("ego");
  assert.equal((await hud.getData()).egoSlots[0].item.id, "boost");
  assert.equal(actor.system.skills.defense, "boost");
  assert.equal(bag.equipped[1], "boost");
  await ClashManager._revertTempSkillConvertsOnUse(actor, "boost");
  assert.deepEqual([bag.equipped, bag.slots, bag.pool], before);
  assert.equal(actor.system.skills.defense, "guard");
  assert.equal((await hud.getData()).egoSlots[0].item.id, "ego");
  assert.equal(readySkillIds(actor).size, 0);
});

test("永久及限时转换不点亮星芒，不同时长的同一形态按槽还原", async t => {
  const {actor, bag, convert} = setup(t);
  for (const [id, duration] of [["a","permanent"],["b","afterClash"],["c","endOfTurn"],["d","untilRest"]]) {
    await convert(id, duration);
  }
  assert.equal(readySkillIds(actor).size, 0);
  await ClashManager._revertTempSkillConverts(actor,"afterClash");
  assert.deepEqual(bag.equipped, ["boost","b","boost","boost","e","f"]);
  await ClashManager._revertTempSkillConverts(actor,"endOfTurn");
  assert.deepEqual(bag.equipped, ["boost","b","c","boost","e","f"]);
  await ClashManager._revertTempSkillConverts(actor,"all");
  assert.deepEqual(bag.equipped, ["boost","b","c","d","e","f"]);
  assert.deepEqual(bag.pool.toSorted(), bag.equipped.toSorted());
});

test("初次点击同名牌按装备槽定位，跨包再洗牌也保留来源", async t => {
  const {actor, bag, convert} = setup(t, ["boost","a","c"]);
  await convert("a");
  bag.hand = [bag.cards[1], bag.cards[2], bag.cards[0]];
  assert.equal(bag.align(1,"boost"), 1);
  await ClashManager._revertTempSkillConvertsOnUse(actor,"boost");
  assert.deepEqual(bag.slots, ["c","a","boost"]);
  for (let i=0; i<6; i++) bag.advance(0);
  await convert("a");
  assert.equal(bag.slots.filter(id => id === "boost").length, 2);
  await ClashManager._revertTempSkillConvertsOnUse(actor,"boost");
  assert.deepEqual(bag.slots.toSorted(), ["a","boost","c"]);
});

test("只有第二格装备时，首次打出与还原均保留实际槽号", async t => {
  const {actor, bag, convert} = setup(t, [null,"a"]);
  assert.equal(bag.align(1,"a"), 0);
  await convert("a");
  assert.deepEqual(bag.slots, ["boost"]);
  bag.advance(0);
  await ClashManager._revertTempSkillConvertsOnUse(actor,"boost");
  assert.deepEqual(bag.slots, ["a"]);
  assert.deepEqual(actor.system.skills.basic, [null,"a"]);
});
