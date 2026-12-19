import test from "node:test";
import assert from "node:assert/strict";
import { readySkillIds } from "../module/helpers/ready-sparkle.mjs";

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
  actor.update = async (patch, options) => {
    for (const [path, value] of Object.entries(patch)) {
      const [root,,key] = path.split(".");
      (root === "system" ? actor.system.skills : flags)[key] = value;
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
      {type:"relatedSkillConvert", relSkillName:"boost", relDuration},
    ]}];
    await ClashManager._applyActivities(item, "命中时", { owner:actor, _actMsgs:[] });
  };
  return { actor, bag, hud, convert };
}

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
