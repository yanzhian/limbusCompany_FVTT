import test from "node:test";
import assert from "node:assert/strict";
import { confirmAction, showSystemDialog } from "../module/helpers/system-dialog.mjs";
import { checkActorUpdates, checkRows, missingTokenRows, worldSnapshot } from "../module/helpers/world-check.mjs";

const config = {
  Actor: {dataModels: Object.fromEntries(["npc", "character", "camp", "loot", "merchant"].map(key => [key, {}]))},
  Item: {dataModels: Object.fromEntries(Array.from({ length: 9 }, (_, i) => [i, {}]))},
};
function world() {
  const actor = { id: "privateId", name: "privateName", type: "npc", items: new Map([["a", {}]]) };
  const token = { actorId: actor.id, actorLink: false };
  return {
    version: "14.371", user: { isGM: true }, system: { id: "limbusCompany_FVTT", version: "1.0.0" },
    items: new Map([["worldItem", {}]]),
    modules: new Map([["dice-so-nice", { active: true, version: "sample" }]]),
    actors: { contents: [actor], has: id => id === actor.id },
    scenes: { contents: [{ tokens: { contents: [token] } }] },
    packs: { get: () => ({ getIndex: async () => ({ size: 2 }) }) },
  };
}

test("世界检查只读数量，不包含角色名称、物品 ID，未链接 Token 和角色分开统计", async () => {
  const sample = world();
  const before = JSON.stringify(sample);
  const current = await worldSnapshot(sample, config);
  assert.equal(JSON.stringify(sample), before);
  assert.equal(current.counts.embeddedItems, 1);
  assert.equal(current.counts.worldItems, 1);
  assert.equal(current.counts.unlinked, 1);
  assert.equal(current.counts.missingActors, 0);
  assert.equal(current.counts.pack_npcs, 2);
  assert.equal(checkRows(current).some(row => row.issue), false);
  assert.doesNotMatch(JSON.stringify(current), /privateId|privateName|worldItem"/);
  assert.equal(current.modules["dice-so-nice"].active, true);
  assert.ok(checkRows(current, current).every(row => !row.issue));
});

test("世界对照标记丢失物品、无效文档、断链和缺失或无法读取的合集，不把空合集当成缺失", async () => {
  const sample = world();
  sample.version = "13.346";
  const baseline = await worldSnapshot(sample, config);
  sample.version = "14.371";
  sample.items.clear();
  sample.actors.contents[0].items.invalidDocumentIds = new Set(["missing"]);
  sample.scenes.contents[0].tokens.contents[0].actorId = "orphan";
  sample.packs.get = key => {
    if (key.endsWith(".skills")) return null;
    return { async getIndex() {
      if (key.endsWith(".npcs")) throw new Error("无法读取");
      return { size: key.endsWith(".panics") ? 0 : 2 };
    } };
  };
  const current = await worldSnapshot(sample, config);
  assert.equal(current.counts.pack_panics, 0);
  assert.equal(current.counts.pack_npcs, null);
  assert.equal(current.counts.pack_skills, null);
  assert.equal(current.counts.invalid, 1);
  assert.equal(current.counts.missingActors, 1);
  assert.equal(checkRows(current, baseline).filter(row => row.issue).length, 6);
  assert.equal(checkRows(current).filter(row => row.issue).length, 4);
  assert.throws(() => checkRows(current, {format: baseline.format, counts: {actors: "<img>"}}));
  assert.throws(() => checkRows(current, { counts: {} }));
});

test("非 GM 或不同系统的世界不会开始读取合集", async () => {
  const sample = world();
  sample.packs.get = () => assert.fail("不应读取");
  sample.user.isGM = false;
  await assert.rejects(worldSnapshot(sample, config), /GM/);
  sample.user.isGM = true;
  sample.system.id = "other";
  await assert.rejects(worldSnapshot(sample, config), /边狱/);
});

function setupDialogs(t, DialogV2) {
  globalThis.game = { version: "14.371" };
  globalThis.foundry = { applications: { api: { DialogV2 } } };
  globalThis.$ = root => [root];
  t.after(() => {
    delete globalThis.game;
    delete globalThis.foundry;
    delete globalThis.$;
  });
}

test("V14 确认框使用 window.title，反应默认否，关闭或取消都不会确认", async t => {
  let response, request;
  setupDialogs(t, { confirm: async options => { request = options; return response; } });
  for (response of [true, false, null, undefined, "cancel"]) {
    const result = await confirmAction({ title: "反应", content: "确认？", defaultYes: false });
    assert.equal(result, response === true);
    assert.equal(request.window.title, "反应");
    assert.ok(request.classes.includes("lc-secondary"));
    assert.equal(request.position.width,432);
    assert.deepEqual([request.yes.label,request.no.label],["确认","取消"]);
    assert.equal(request.rejectClose, false);
    assert.equal(request.yes.default, false);
    assert.equal(request.no.default, true);
  }
});

test("V14 表单不嵌套，保留按钮与尺寸，快速点击两次只保存一次，关闭释放原窗口", async t => {
  let reads = 0, closed = 0;
  const dialog = { element: {} };
  setupDialogs(t, { wait: async opts => {
    assert.equal(opts.position.width, 416);
    assert.ok(opts.classes.includes("lc-secondary"));
    assert.doesNotMatch(opts.content, /<\/?form\b/i);
    assert.match(opts.content, /class="limbuscompany"/);
    assert.equal(opts.buttons[0].action, "save");
    assert.equal(opts.buttons[0].default, true);
    opts.render({}, dialog);
    await Promise.all([0, 1].map(() => opts.buttons[0].callback({}, {}, dialog)));
    opts.close({}, dialog);
  } });
  let rendered = 0;
  await showSystemDialog({
    title: "商人", content: '<form class="limbuscompany"><input name="price"></form>',
    render: (html, app) => { assert.equal(html[0], dialog.element); assert.equal(app, dialog); rendered++; },
    buttons: { save: { label: "保存", callback: html => { assert.equal(html[0], dialog.element); reads++; } } },
    default: "save",
    close: (_html, app) => { assert.equal(app, dialog); closed++; },
  }, {width: 416});
  assert.deepEqual([rendered, reads, closed], [1, 1, 1]);
});

test("V14 鉴定保留专用标题栏，关闭和取消不投骰，双击确认只提交一次", async t => {
  const { AttributeCheckDialog } = await import("../module/helpers/dice.mjs");
  const roll = t.mock.method(AttributeCheckDialog, "_executeRoll", async () => {});
  const bonus = { valueAsNumber: -2 };
  const level = { dataset: { level: "6" } };
  const dialog = { element: {
    querySelector: selector => selector === '[name="bonus"]' ? bonus : level,
    querySelectorAll: () => [],
  } };
  let options;
  setupDialogs(t, { wait(opts) { options = opts; opts.render({}, dialog); } });
  const actor = { name: "测试角色" };
  const open = () => AttributeCheckDialog.show(actor, "str", 4, "力量");
  const click = action => options.buttons.find(b => b.action === action).callback({}, {}, dialog);
  const dismissed = open();
  assert.equal(options.window.title, "力量鉴定");
  assert.ok(options.classes.includes("limbus-check-dialog-window"));
  assert.ok(options.classes.includes("lc-secondary"));
  options.close({}, dialog);
  await dismissed;
  const cancelled = open();
  await click("cancel");
  options.close({}, dialog);
  await cancelled;
  assert.equal(roll.mock.callCount(), 0);
  const submitted = open();
  await Promise.all([click("roll"), click("roll")]);
  options.close({}, dialog);
  await submitted;
  assert.equal(roll.mock.callCount(), 1);
  assert.deepEqual(roll.mock.calls[0].arguments, [actor, "力量", 4, 6, -2, null]);
});

test("运行于 V13 时保留原对话框，即使存在 V2 接口也不切换", async t => {
  setupDialogs(t, { wait: () => assert.fail(), confirm: () => assert.fail() });
  game.release = { generation: 13 };
  let count = 0;
  foundry.appv1 = { api: { Dialog: class {
    static confirm({ defaultYes }) { return defaultYes; }
    constructor(data) { this.data = data; }
    render(force) {
      assert.equal(force, true);
      this.data.render([{}]);
      this.data.close([{}]);
    }
  } } };
  assert.equal(await confirmAction({title:"确认", content:"消息"}), true);
  await showSystemDialog({title: "旧版", content: "", render: () => count++, close: () => count++});
  assert.equal(count, 2);
});

test("断链清单只在 GM 本地提供场景、楼层和坐标，报告不包含角色或 Token 名称", async () => {
  const sample = world();
  const scene = sample.scenes.contents[0];
  scene.name = "测试场景";
  scene.levels = new Map([["L", { name: "二楼" }]]);
  scene.tokens.contents.push({ actorId: null }, { level: "L", name: "测试单位", x: 180, y: 70, actorId: "orphan" });
  const snapshot = await worldSnapshot(sample, config);
  assert.equal(snapshot.counts.missingActors, 1);
  assert.deepEqual(missingTokenRows(sample), [
    { scene: "测试场景 / 二楼", token: "测试单位", position: "180, 70", actorId: "orphan" },
  ]);
  assert.doesNotMatch(JSON.stringify(snapshot), /测试场景|测试单位|orphan/);
  sample.user.isGM = false;
  assert.deepEqual(missingTokenRows(sample), []);
});

test("角色局部更新自检只用内存副本和 dryRun，报告出错阶段后继续检查其余角色", () => {
  const sample = world(), calls = [];
  const makeActor = (type, name) => ({
    type, name,
    updateSource() { assert.fail("不能改写已保存的 Actor"); },
    update() { assert.fail("不能提交数据库"); },
    clone(data, options) {
      assert.deepEqual(data, {});
      assert.deepEqual(options, { save: false, keepId: true });
      return { updateSource(changes, opts) {
        assert.equal(opts.dryRun, true);
        calls.push([name, ...Object.keys(changes.system ?? changes)]);
        if (name === "A" && changes.system?.buffs) throw new Error("name: may not be undefined");
      } };
    },
  });
  sample.actors.contents = [makeActor("character", "A"), makeActor("npc", "B"), makeActor("merchant", "C")];
  assert.deepEqual(checkActorUpdates(sample), {
    checked: 3,
    failures: [{ actor: "A", step: "BUFF", message: "name: may not be undefined" }],
  });
  assert.deepEqual(calls, [
    ["A", "flags"], ["A", "buffs"], ["B", "flags"], ["B", "buffs"], ["B", "sanity"], ["C", "flags"],
  ]);
  sample.user.isGM = false;
  assert.throws(() => checkActorUpdates(sample), /GM/);
});
