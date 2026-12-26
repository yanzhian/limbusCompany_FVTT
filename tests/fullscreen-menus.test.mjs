import test from "node:test";
import assert from "node:assert/strict";
import { LIMBUSCOMPANY } from "../module/config.mjs";

globalThis.Actor = globalThis.ItemSheet = globalThis.Item = globalThis.ActorSheet = class {};
globalThis.foundry = { abstract: { TypeDataModel: class {} }, utils: { deepClone: structuredClone } };
globalThis.Application = class {
  element = { find: () => ({ prop() {} }) };
  getData() { return {}; }
  render() {}
  close() {}
};
globalThis.document = { styleSheets: [{ href: new URL("../styles/fullscreen-menus.css", import.meta.url).href }] };
globalThis.CONFIG = { LIMBUSCOMPANY };
globalThis.game = { items: [], packs: [], user: { isGM: false } };
globalThis.ui = { notifications: { info() {}, warn() {} } };
const { FullscreenBackground } = await import("../module/sheets/fullscreen-background.mjs");
const { FullscreenLearning } = await import("../module/sheets/fullscreen-learning.mjs");
const { LimbusActor } = await import("../module/documents/actor.mjs");

test("全屏背景独立完成四步，确认之前不写入，重复确认不会重复发物品", async () => {
  game.items = [
    { type: "background", name: "黎明", uuid: "bg", system: { startingItems: [{ itemData: { name: "风衣" } }] } },
    ...["lowMorale", "panic"].map(slot => ({
      type: "panic", name: slot, uuid: slot, system: { panicType: slot }, toObject: () => ({ name: slot }),
    })),
  ];
  globalThis.fromUuid = async uuid => game.items.find(it => it.uuid === uuid);
  const created = [], changes = [];
  const app = new FullscreenBackground({
    id: "player", isOwner: true, system: { attributes: { str: 6 } },
    async update(data) { changes.push(data); },
    async createEmbeddedDocuments(type, docs) {
      created.push(...docs);
      return docs.map(d => ({ id: d.name }));
    },
  });
  const first = await app.getData();
  assert.equal(first.profile.name, "黎明");
  assert.equal(first.startingItems[0].name, "风衣");
  app._onNext();
  assert.equal((await app.getData()).budget, 31);
  app._onAttrAdjust({ currentTarget: { dataset: { attr: "str" } } }, -1);
  app._onNext();
  assert.equal(app.step, 2);
  app._onAttrAdjust({ currentTarget: { dataset: { attr: "agi" } } }, 1);
  app._onNext();
  const { columns } = await app.getData();
  assert.deepEqual(columns.map(c => c.rows.map(r => r.uuid)), [["lowMorale"], ["panic"]]);
  for (const c of columns) app.panicSelected[c.slot] = c.rows[0].uuid;
  app._onNext();
  assert.ok((await app.getData()).canNext);
  assert.equal(changes.length, 0);
  await Promise.all([app._onFinish(), app._onFinish()]);
  assert.equal(changes[0]["system.attributes.agi"], 6);
  assert.equal(changes[0]["system.background.uuid"], "bg");
  assert.deepEqual(created.map(d => d.name), ["lowMorale", "panic", "风衣"]);
});

test("全屏学习仅预览副本，校验点数和阶段，双击只扣一次，过滤后可为空", async () => {
  const item = {
    name: "次元斩", type: "skill", id: "a",
    system: { trainLevel: 2, trainForms: { lv3: { initialized: true }, lv4: { initialized: true } } },
    clone: () => ({ system: { diceFormula: "1d6+4" } }),
    async update(change) { this.system.trainLevel = change["system.trainLevel"]; },
  };
  const actor = new LimbusActor();
  Object.assign(actor, {
    id: "player", isOwner: true, system: { level: 5, learnPoints: 8 },
    items: Object.assign([item], { get: () => item }),
    async update(change) { this.system.learnPoints = change["system.learnPoints"]; },
  });
  const app = new FullscreenLearning(actor);
  const ctx = await app.getData();
  assert.equal(ctx.cards[1].dice, "1d6+4");
  assert.equal(item.system.trainLevel, 2);
  const ev = { preventDefault() {}, currentTarget: { dataset: { itemId: "a", stage: "2", cost: "2" } } };
  await Promise.all([app._onPick(ev), app._onPick(ev)]);
  assert.equal(item.system.trainLevel, 3);
  assert.equal(actor.system.learnPoints, 6);
  assert.equal((await app.getData()).reason, "需要 Lv.15");
  actor.system.level = 15;
  await app._onPick(ev);
  assert.equal(item.system.trainLevel, 3);
  actor.system.learnPoints = 0;
  assert.equal((await app.getData()).reason, "点数不足");
  app._only = true;
  assert.equal((await app.getData()).candidates.length, 0);
});

test("背景按副标题检索，分类和标签分别显示，等级奖励按等级排序并回退到快照", async () => {
  const bg = {
    type: "background", name: "剑契组", uuid: "blade", folder: { name: "帮派" },
    system: {
      subtitle: "剑契组-杀手-工坊装备-鬼怪之火", tags: "工坊装备 / L公司//剑契组",
      startingItems: [{ uuid: "sword" }],
      levelRewards: [
        { level: 10, items: [{ uuid: "missing", itemData: { name: "长袍", img: "coat.webp" } }] },
        { level: 5, items: [{ uuid: "sword" }] },
      ],
    },
  };
  game.items = [bg, { type: "equipment", uuid: "sword", name: "剑", img: "sword.webp" }];
  globalThis.fromUuid = async uuid => game.items.find(it => it.uuid === uuid);
  const app = new FullscreenBackground({ system: {} });
  app.bgSearch = "鬼怪之火";
  const ctx = await app.getData();
  assert.equal(ctx.bgList[0].category, "帮派");
  assert.equal(ctx.profile.subtitle, bg.system.subtitle);
  assert.deepEqual(ctx.profile.tags, ["工坊装备", "L公司", "剑契组"]);
  assert.deepEqual(ctx.levelRewards.map(r => [r.level, r.items[0].img]), [[5, "sword.webp"], [10, "coat.webp"]]);
  assert.deepEqual(bg.system.levelRewards.map(r => r.level), [10, 5]);
  assert.equal(ctx.startingItems.length, 1);
});
