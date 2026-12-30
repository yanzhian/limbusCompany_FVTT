import test from "node:test";
import assert from "node:assert/strict";
import { parseDelimited, UPDATE_FLAG } from "../module/helpers/csv-import.mjs";

class ArrayField {}
const schema = { getField: key => key.endsWith("activities") ? new ArrayField() : {} };
globalThis.CONFIG = { Item: { dataModels: { equipment: { schema }, material: { schema }, skill: { schema } } } };
globalThis.foundry = {
  appv1: { api: { Application: class { static get defaultOptions() { return {}; } } } },
  applications: { api: { DialogV2: {} } },
  data: { fields: { ArrayField } },
  utils: {
    mergeObject: Object.assign, deepClone: structuredClone,
    escapeHTML: text => text.replaceAll("<", "&lt;").replaceAll(">", "&gt;"),
    setProperty(obj, path, value) {
      const keys = path.split("."), last = keys.pop();
      for (const key of keys) obj = obj[key] ??= {};
      obj[last] = value;
    },
  },
};
const { GMConsole } = await import("../module/sheets/gm-console.mjs");
const { CSVImportDialog } = await import("../module/sheets/csv-import-dialog.mjs");

function setup() {
  const writes = [], confirmations = [], notices = [];
  const notify = message => notices.push(message);
  globalThis.ui = { notifications: { warn: notify, info: notify, error: notify } };
  globalThis.Item = { createDocuments: async (items, options) => writes.push({ items, options }) };
  foundry.applications.api.DialogV2.confirm = async opts => { confirmations.push(opts); return true; };
  const actors = ["a", "b", "npc"].map(id => ({
    id, name: id, type: id === "npc" ? id : "character",
    folder: id === "a" ? { name: "一队", folder: { name: "事务所" } } : null,
    system: { hp: { max: 120 } },
    addXP: async xp => writes.push({ id, xp }),
    update: async fields => writes.push({ id, fields }),
  }));
  actors.get = id => actors.find(actor => actor.id === id);
  actors.has = id => !!actors.get(id);
  const packs = [];
  packs.get = key => packs.find(pack => pack.collection === key);
  globalThis.game = { user: { isGM: true }, release: { generation: 14 }, actors, packs, items: [] };
  return { writes, confirmations, notices };
}

test("两个管理浮窗仅向 GM 开放，默认尺寸允许拖动缩放", () => {
  const { notices } = setup();
  game.user.isGM = false;
  GMConsole.toggle();
  CSVImportDialog.open();
  for (const cls of [GMConsole, CSVImportDialog]) {
    assert.equal(cls._instance, null);
    assert.equal(cls.defaultOptions.resizable, true);
    assert.ok(cls.defaultOptions.width < 1000);
  }
  assert.match(notices[0], /仅 GM/);
});

test("角色按完整路径分组，筛选和重绘保留选择与经验值，仅发给选中的玩家角色", async () => {
  const { writes } = setup();
  const app = new GMConsole();
  assert.deepEqual(app.getData().folders.map(f => f.name), ["事务所 / 一队", "未分类"]);
  assert.equal(app.getData().selectedCount, 2);
  app._selectedIds = new Set(["b", "npc", "deleted"]);
  app._search = "b";
  app._xp = "460";
  const data = app.getData();
  assert.equal(data.selectedCount, 1);
  assert.equal(data.xp, "460");
  assert.equal(data.search, "b");
  await app._onAddXP();
  app._xp = "-1";
  await app._onAddXP();
  assert.deepEqual(writes, [{ id: "b", xp: 460 }]);
});

test("集体长休按点击时的角色和选项执行，中途改选择不影响该次操作", async () => {
  const { writes } = setup();
  const app = new GMConsole();
  app._lrOpts = { hp: true, ap: true };
  const task = app._onLongRest();
  app._selectedIds.clear();
  app._lrOpts.buffs = true;
  await task;
  assert.deepEqual(writes, ["a", "b"].map(id => ({ id, fields: { "system.hp.value": 120, "system.ap.value": 3 } })));
});

test("带 BOM、空行、转义引号和多行描述的 CSV 可以从预览定位到原文", () => {
  const ranges = [];
  const csv = '\uFEFF名称,效果\r\n\r\n"短刀,长刀","第一行\r\n""第二行"""\r\n , \r\n长剑,无';
  const rows = parseDelimited(csv, undefined, ranges);
  assert.deepEqual(rows, [["名称","效果"], ["短刀,长刀",'第一行\n"第二行"'], ["长剑","无"]]);
  const text = csv.replaceAll("\r\n", "\n");
  assert.deepEqual(ranges.map(r => text.slice(r.start, r.end)),
    ["名称,效果", '"短刀,长刀","第一行\n""第二行"""', "长剑,无"]);
});

test("粘贴 59 行混合类型的 Excel 表格，校验行号跨页有效，取消导入不丢原文", async () => {
  const { writes } = setup();
  const app = new CSVImportDialog();
  const raw = ["名称\t类型\t图片", ...Array.from({ length: 59 }, (_, i) =>
    `物品${i}\t${i === 32 ? "未知" : i % 2 ? "武器" : "材料"}\ttest.webp`)].join("\n");
  app.rawText = raw;
  foundry.applications.api.DialogV2.confirm = async opts => {
    assert.match(opts.content, /58/);
    assert.match(opts.content, /1 个错误/);
    assert.equal(opts.no.default, true);
    return false;
  };
  await app._onImport();
  const { errors, items, ranges } = app._parsed;
  assert.equal(items.length, 58);
  assert.match(errors[0], /^第 34 行/);
  assert.equal(raw.slice(ranges[33].start, ranges[33].end), "物品32\t未知\ttest.webp");
  assert.equal(app.rawText, raw);
  assert.deepEqual(writes, []);
});

test("仅列出可写物品合集，确认前检查锁定状态，确认后只导入有效物品", async () => {
  const { writes, confirmations } = setup();
  const pack = { collection: "world.gear", documentName: "Item", metadata: { label: "<测试>" }, getDocuments: async () => [] };
  game.packs.push(pack, { ...pack, locked: true }, { ...pack, documentName: "Actor" });
  const app = new CSVImportDialog();
  app.target = pack.collection;
  app.rawText = "名称,类型,图片\n武器1,武器,w.webp\n物品2,无效,x.webp";
  assert.equal(app.getData().packs.length, 1);
  pack.locked = true;
  assert.equal(app.getData().packs.find(p => p.selected).disabled, true);
  assert.equal(app.target, pack.collection);
  await app._onImport();
  assert.equal(confirmations.length, 0);
  assert.deepEqual(writes, []);
  const confirm = foundry.applications.api.DialogV2.confirm;
  pack.locked = false;
  foundry.applications.api.DialogV2.confirm = async () => { pack.locked = true; return true; };
  await app._onImport();
  assert.deepEqual(writes, []);
  foundry.applications.api.DialogV2.confirm = confirm;
  pack.locked = false;
  assert.equal(await app._onImport(), true);
  assert.match(confirmations[0].content, /&lt;测试&gt;/);
  assert.deepEqual(writes[0].options, { pack: pack.collection });
  assert.deepEqual(writes[0].items.map(i => i.name), ["武器1"]);
});

test("完成标记只覆盖同名同类型物品，保留普通、侵蚀及训练各阶激活效果", async () => {
  const { writes } = setup();
  game.items.push({ name: "旧技能", type: "equipment" },
    { name: "旧技能", type: "skill", update: async data => writes.push(data) });
  const app = new CSVImportDialog();
  app.rawText = "名称,类型,完成,图片,system.activities,system.corrode.activities,system.trainForms.lv3.activities\n"
    + "旧技能,skill,是,s.webp,[],[],[]\n新物品,材料,是,m.webp";
  assert.equal(await app._onImport(), true);
  assert.deepEqual(writes[0].items.map(i => i.name), ["新物品"]);
  assert.equal(writes[1].name, "旧技能");
  assert.ok(!("type" in writes[1]));
  assert.ok(!JSON.stringify(writes).includes(UPDATE_FLAG));
  assert.ok(!JSON.stringify(writes[1]).includes("activities"));
  assert.deepEqual(app._parsed.items[0].system.trainForms.lv3.activities, []);
});
