import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

globalThis.Actor = globalThis.ActorSheet = globalThis.Application = globalThis.Item = class {};
globalThis.ItemSheet = class {
  static get defaultOptions() { return {}; }
  render() { this.rendered = true; }
  async _updateObject(event, data) { this.saved = data; }
};
globalThis.foundry = {
  abstract: { TypeDataModel: class {} },
  utils: { mergeObject: Object.assign, deepClone: structuredClone },
};
const warnings = [];
globalThis.ui = { notifications: { warn: text => warnings.push(text) } };
const { LimbusItemSheet } = await import("../module/sheets/item-sheet.mjs");
const { ensureItemStyles } = await import("../module/sheets/fullscreen-styles.mjs");

function sheet(system = {}) {
  const instance = new LimbusItemSheet();
  instance.item = { type: "consumable", system: { stackable: true, quantity: 4, ...system } };
  return instance;
}

test("物品卡使用系统样式和 FVTT 原生尺寸手柄，旧清单补载样式只需一次", async () => {
  const manifest = JSON.parse(readFileSync(new URL("../system.json", import.meta.url)));
  assert.ok(manifest.styles.includes("styles/item-sheet.css"));
  const options = LimbusItemSheet.defaultOptions;
  assert.ok(options.classes.includes("lc-item-ui"));
  assert.equal(options.resizable, true);
  const links = [];
  const doc = { styleSheets: [], createElement: () => ({}), head: { append: el => links.push(el) } };
  const pending = ensureItemStyles(doc);
  assert.equal(ensureItemStyles(doc), pending);
  assert.match(links[0].href, /styles\/item-sheet.css$/);
  doc.styleSheets.push(links[0]);
  links[0].onload();
  await pending;
  await ensureItemStyles(doc);
  assert.equal(links.length, 1);
});

test("九类物品使用新模板，底部操作不再提交表单或触发测试对抗", () => {
  const manifest = JSON.parse(readFileSync(new URL("../system.json", import.meta.url)));
  const instance = sheet();
  for (const type of Object.keys(manifest.documentTypes.Item)) {
    instance.item.type = type;
    const path = instance.template.replace("systems/limbusCompany_FVTT/", "");
    const html = readFileSync(new URL("../" + path, import.meta.url), "utf8");
    assert.match(html, /class="item-sheet-titlebar"/);
    assert.match(html, /class="item-send-chat sheet-btn"/);
    assert.doesNotMatch(html, /item-start-clash|item-activate|<button(?! type="button")/);
  }
});

test("消耗品上限兼容扁平和嵌套数据，空值不限量，关闭堆叠不重置旧设置", async () => {
  const s = sheet();
  await s._updateObject(null, { "system.stackLimit": "12" });
  assert.equal(s.saved["system.stackLimit"], 12);
  await s._updateObject(null, { system: { stackLimit: "", quantity: 99 } });
  assert.equal(s.saved.system.stackLimit, null);
  s.form = { elements: { namedItem: () => ({ value: "" }) } };
  await s._updateObject(null, { "system.stackLimit": 0 });
  assert.equal(s.saved["system.stackLimit"], null);
  await s._updateObject(null, { "system.stackable": false, "system.stackLimit": 1 });
  assert.deepEqual(s.saved, { "system.stackable": false });
});

test("低于现有数量、非正整数上限、超额改数量都拒绝，不截断原堆", async () => {
  for (const change of [{ stackLimit: 3 }, { stackLimit: 0 }, { stackLimit: 6.5 }, { quantity: 9 }]) {
    const s = sheet({ stackLimit: 8 });
    warnings.length = 0;
    await s._updateObject(null, { system: change });
    assert.match(warnings[0], /堆叠上限/);
    assert.ok(s.rendered);
    assert.equal(s.saved, undefined);
    assert.equal(s.item.system.quantity, 4);
  }
});

test("默认窗口解锁后给简介留出高度，重新锁定恢复原尺寸，手动调过的窗口不跳回", async t => {
  const old = globalThis.window;
  t.after(() => { globalThis.window = old; });
  globalThis.window = { innerWidth: 1280, innerHeight: 900 };
  const s = sheet();
  s.position = { width: 460, height: 500 };
  s.element = [{ querySelector: selector => selector === ".item-desc-block" }];
  s.setPosition = size => Object.assign(s.position, size);
  await s._onToggleLock();
  assert.deepEqual(s.position, { width: 536, height: 720 });
  await s._onToggleLock();
  assert.deepEqual(s.position, { width: 460, height: 500 });
  window.innerHeight = 640;
  await s._onToggleLock();
  assert.equal(s.position.height, 640);
  s.setPosition({ width: 710, height: 620 });
  await s._onToggleLock();
  await s._onToggleLock();
  assert.deepEqual(s.position, { width: 710, height: 620 });
});
