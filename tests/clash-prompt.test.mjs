import test from "node:test";
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { LIMBUSCOMPANY } from "../module/config.mjs";

globalThis.Application = globalThis.ActorSheet = globalThis.ItemSheet = globalThis.Item = class {};
globalThis.foundry = { abstract: { TypeDataModel: class {} } };
const { ClashManager } = await import("../module/helpers/clash.mjs");
const { SinResourceHUD } = await import("../module/helpers/sin-resource-hud.mjs");

function setup(t) {
  let options;
  const events = [];
  const field = { value: "", stepUp() { this.value = String(+this.value + 1); },
    stepDown() { this.value = String(+this.value - 1); } };
  const steps = ["-1", "1"].map(step => ({ dataset: { step } }));
  const element = {
    querySelector: () => field, querySelectorAll: () => steps,
    closest: () => ({ classList: { add: name => events.push(name) } }),
  };
  const dialog = { element };
  globalThis.$ = root => ({ 0: root, find: () => ({ val: () => field.value }) });
  globalThis.CONFIG = { LIMBUSCOMPANY };
  globalThis.game = { version: "14.371" };
  globalThis.ui = { notifications: { warn: msg => events.push(msg) } };
  globalThis.Roll = class {
    constructor(formula) { this.formula = formula; }
    async evaluate() { events.push(this.formula); }
  };
  foundry.applications = { api: { DialogV2: {
    wait(opts) {
      options = opts;
      opts.render({}, dialog);
    },
  } } };
  const actor = {
    system: { buffs: [], sanity: { value: 12 } },
    sheet: { _combatBagState: {}, _animateCombatSkillUse: i => events.push("slot" + i) },
    setSanity: n => events.push("san" + n),
  };
  const item = {
    name: '黎明闪光-二型', img: 'skill.webp',
    system: { type: "basic", sinType: "wrath", level: 3, category: "slash", diceFormula: "2d4+3" },
  };
  t.mock.method(ClashManager, "applyDiceRollMods", (_a, _r, { isDefense }) => events.push(isDefense ? "def" : "atk"));
  t.mock.method(SinResourceHUD, "addSin", type => events.push(type));
  t.mock.method(SinResourceHUD, "getSins", () => ({ wrath: 3 }));
  t.mock.method(SinResourceHUD, "consumeSins", () => events.push("cost"));
  t.mock.method(SinResourceHUD, "canAffordSins", () => true);
  const click = action => options.buttons.find(b => b.action === action).callback({}, {}, dialog);
  const close = () => options.close({}, dialog);
  return { actor, item, field, steps, events, click, close, get options() { return options; } };
}

for (const respond of [false, true]) {
  const title = respond ? "进行对抗" : "发起对抗";
  test(`V14 ${title}确认后先关窗，结算仍可等待，连续提交只处理一次`, async t => {
    const ui = setup(t);
    const { actor, item, events, steps } = ui;
    const action = respond ? "perform" : "clash";
    const gate = Promise.withResolvers();
    const send = t.mock.method(ClashManager, respond ? "_sendResponseAndResolve" : "_sendInitiateMsg",
      async () => { events.push("pending"); await gate.promise; });
    const result = respond
      ? ClashManager.showPerformDialog(actor, item, "msg", { attackerId: "A" }, 1)
      : ClashManager.showInitiateDialog(actor, item, 1, "B");
    assert.equal(ui.options.window.title, title);
    assert.ok(ui.options.classes.includes("limbus-clash-prompt"));
    assert.ok(ui.options.classes.includes("lc-secondary"));
    assert.equal(ui.options.position.width,432);
    assert.match(ui.options.content, /class="clash-caption">\s*<strong>黎明闪光-二型<\/strong>\s*<div class="clash-formula">/);
    assert.equal(ui.options.buttons[0].default, true);
    assert.match(ui.options.content, /Wrath_lv3\.webp/);
    assert.match(ui.options.content, /slash\.webp/);
    assert.match(ui.options.content, /2D4\+3/);
    steps[respond ? 0 : 1].onclick();
    steps[respond ? 0 : 1].onclick();
    let closed = false;
    // DialogV2 等待 callback，完成后才发送 close。不能等待整场战斗。
    const submit = ui.click(action).then(() => { ui.close(); closed = true; });
    ui.field.value = "99";
    await ui.click(action);
    await setImmediate();
    assert.equal(closed, true);
    assert.equal(send.mock.callCount(), 1);
    assert.deepEqual(events, respond
      ? ["clash-submitted", "2d4+3-2", "def", "slot1", "pending"]
      : ["clash-submitted", "2d4+3+2", "atk", "pending"]);
    assert.deepEqual(send.mock.calls[0].arguments.slice(4), respond ? ["msg", { attackerId: "A" }, 1] : [1, "B"]);
    gate.resolve();
    await submit;
    assert.equal(await result, true);
    assert.equal(events.at(-1), "wrath");
  });
}

test("应战 E.G.O 可预览消耗，取消、Esc 和资源不足均不扣费、不出牌", async t => {
  const ui = setup(t);
  Object.assign(ui.item.system, { type: "ego", sanityCost: 20, sinCost: [{ sinType: "wrath", amount: 3 }] });
  ui.item.name = '旧技能 <隐去> "测试"';
  const open = () => ClashManager.showPerformDialog(ui.actor, ui.item, "msg", {});
  const cancelled = open();
  assert.match(ui.options.content, /12 → -8/);
  assert.match(ui.options.content, /E\.G\.O\.webp/);
  assert.match(ui.options.content, /&lt;隐去&gt;/);
  await ui.click("cancel");
  ui.close();
  assert.equal(await cancelled, false);
  const dismissed = open();
  ui.close();
  assert.equal(await dismissed, false);
  assert.deepEqual(ui.events, []);
  const insufficient = open();
  SinResourceHUD.canAffordSins.mock.mockImplementation(() => false);
  await ui.click("perform");
  assert.equal(await insufficient, false);
  assert.equal(ui.events.length, 2);
  assert.match(ui.events[1], /罪孽资源不足/);
});

test("应战手填修正保留符号，E.G.O 理智与罪孽各扣一次，结算异常交给调用方", async t => {
  const ui = setup(t);
  Object.assign(ui.item.system, { type: "ego", sanityCost: 20, sinCost: [{ sinType: "wrath", amount: 3 }] });
  t.mock.method(ClashManager, "_sendResponseAndResolve", async () => { throw Error("模拟结算错误"); });
  const result = ClashManager.showPerformDialog(ui.actor, ui.item, "msg", {});
  const failure = assert.rejects(result, /模拟结算错误/);
  ui.field.value = "-5";
  await Promise.all([ui.click("perform"), ui.click("perform")]);
  ui.close();
  await failure;
  assert.deepEqual(ui.events, ["clash-submitted", "cost", "san-8", "2d4+3-5", "def"]);
});

test("无加值时使用原骰式，非整数不会悄悄按 0 出牌", async t => {
  const ui = setup(t);
  const send = t.mock.method(ClashManager, "_sendInitiateMsg", async () => {});
  const first = ClashManager.showInitiateDialog(ui.actor, ui.item);
  ui.field.value = "0.5";
  await ui.click("clash");
  assert.equal(await first, false);
  assert.match(ui.events[0], /整数/);
  assert.equal(send.mock.callCount(), 0);
  const second = ClashManager.showInitiateDialog(ui.actor, ui.item);
  ui.field.value = "";
  await ui.click("clash");
  assert.equal(await second, true);
  assert.equal(send.mock.calls[0].arguments[3], "2d4+3");
});
