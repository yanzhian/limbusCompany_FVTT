import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { settleReport } from "../module/helpers/clash-report.mjs";

globalThis.Application = class {};
globalThis.Item = class {};
globalThis.foundry = { abstract: { TypeDataModel: class {} }, utils: { deepClone: structuredClone } };
const { ClashManager: C } = await import("../module/helpers/clash.mjs");
const sys = "limbusCompany_FVTT";

function setup(t) {
  const messages = [];
  const make = (id, name) => ({
    id, name, img: id + ".webp", type: "character", items: new Map(),
    system: { hp: { value: 60, max: 107 }, buffs: [], chaosThresholds: [{ percent: 36 }] },
  });
  const a = make("a", "黎明沙包"), d = make("d", "小李");
  const skill = { id: "skill", name: "黎明将至", img: "dawn.webp",
    system: { level: 2, sinType: "wrath", category: "slash", diceFormula: "4d4+5" } };
  a.items.set(skill.id, skill);
  globalThis.game = { user: { isGM: true }, actors: new Map([[a.id, a], [d.id, d]]), messages: new Map() };
  globalThis.ChatMessage = { getSpeaker: ({ actor }) => ({ alias: actor.name }), create: data => {
    const msg = { ...data, id: String(messages.length + 1) };
    messages.push(msg);
    game.messages.set(msg.id, msg);
    return msg;
  } };
  globalThis.CONFIG = { LIMBUSCOMPANY: { CATEGORY_LABELS_ZH: { slash: "斩击" } } };
  t.mock.method(C, "_offerCoverDefense", () => {});
  t.mock.method(C, "_dispatchAllyHpDamage", () => {});
  t.mock.method(C, "_tickFieldResources", () => {});
  t.mock.method(C, "_safeDocUpdate", (doc, patch) => {
    for (const [path, value] of Object.entries(patch)) {
      const keys = path.split("."), last = keys.pop();
      keys.reduce((o, k) => o[k], doc)[last] = value;
    }
  });
  t.after(() => {
    C._takeAgg = null;
    delete globalThis.game;
    delete globalThis.ChatMessage;
    delete globalThis.CONFIG;
  });
  return { a, d, skill, messages };
}

test("发起卡保留指定目标、无法拼点、修正后骰式与手写及多效果说明，转义名称", async t => {
  const { a, d, skill, messages } = setup(t);
  skill.name = '刀<em>锋</em>"';
  skill.system.noClash = true;
  skill.system.effectDesc = '前文<button>假按钮</button>';
  skill.system.activities = [{ trigger: "命中时", effects: [
    { type: "hpAdj", value: -2 }, { type: "apAdj", value: 1 },
  ] }];
  await C._sendInitiateMsg(a, skill, { total: 17, toJSON: () => ({}) }, "4d4+5+1", -1, d.id);
  const { content, flags } = messages[0];
  assert.equal(flags[sys].targetActorId, "d");
  assert.equal(flags[sys].rollTotal, 17);
  assert.match(content, /仅限[\s\S]*小李/);
  assert.match(content, /Wrath_lv2.webp/);
  assert.match(content, /4D4\+5\+1/);
  assert.match(content, /clash-btn-take/);
  assert.doesNotMatch(content, /clash-btn-clash|<button>假按钮|<em>锋/);
  assert.match(content, /<details class="cr-fold">[\s\S]*前文[\s\S]*生命值 -2，目标行动值 \+1/);
  await C._linkReport("1", { id: "result" });
  assert.equal(flags[sys].resultId, "result");
});

test("闪避平局沿用守方胜负和最终骰式，计算、触发、理智分别折叠，无伤害不出现结算", async t => {
  const { a, d, skill } = setup(t);
  const init = { ...C._reportSkill(skill), skillFrame: C._skillFrameIcon(skill), attackerId: a.id };
  const def = { name: "闪避", img: "d.webp", system: { category: "dodge", type: "ego" } };
  const result = { atkWins: false, dodgeWin: true, atkActor: a, loser: a, atkTotal: 20, defTotal: 20,
    atkItemName: skill.name, atkItemImg: skill.img, atkFormula: "4d4+5", defFormula: "5d4+2",
    defItemName: def.name, defItemImg: def.img, finalDamage: 0, notes: ["平局"], scoreRows: { atkRoll: 15, defRoll: 17 } };
  const events = [
    { trigger: "攻击后", msgs: ["末条"] },
    { trigger: "攻击前", ownerName: a.name, itemName: skill.name, msgs: ["首条", "第二条"] },
    { trigger: "攻击前", ownerName: d.name, itemName: def.name, msgs: ["穿插"] },
    { trigger: "攻击前", ownerName: a.name, itemName: skill.name, msgs: ["第四条"] },
  ];
  const { content, flags } = await C._sendResolveMsg(result, init, d, def, "1d4", ["理智 +10"], events);
  assert.match(content, /闪避成功/);
  assert.match(content, /cr-sum">20<[^]*?4D4\+5[^]*?<b>=<\/b>[^]*?cr-side cr-win[^]*?小李[^]*?cr-ego[^]*?cr-sum">20<[^]*?5D4\+2/);
  assert.equal((content.match(/aria-expanded="false"/g) ?? []).length, 3);
  assert.match(content, /触发 <b>5<\/b>/);
  assert.match(content, /黎明将至 ×2[^]*首条[^]*第二条[^]*穿插[^]*黎明将至[^]*第四条[^]*末条/);
  assert.doesNotMatch(content, /clash-btn-settle/);
  assert.equal(flags[sys].redoData.defFormula, "1d4");
});

test("合并承受保留主伤、吸收、破裂、追加与承伤触发，合计伤害和实际体力损失分开", async t => {
  const { a, d, messages } = setup(t);
  a.system.buffs = [{ id: "s", type: "shield", stacks: 10 }, { id: "r", type: "rupture", stacks: 1, intensity: 24 }];
  C._beginTakeAgg();
  await C._applyAndSendTake(a, 92, { attacker: d, hookMsgs: [], takeEffects: [{ k: "受击", v: "获得守护" }] });
  await C.runExtraDamage([{ targetId: d.id, attackerId: a.id, dmg: 5, source: "迎接黎明" }]);
  const takes = await C._flushTakeAgg();
  assert.equal(messages.length, 2);
  assert.equal(takes.get("a").receiptId, messages[0].id);
  const html = messages[0].content;
  assert.match(html, /体力归零[^]*−60[^]*left:36%/);
  assert.match(html, /主伤[^]*92[^]*破裂[^]*\+24[^]*护盾[^]*−10[^]*合计 106 点/);
  assert.match(html, /吸收 <strong>10<\/strong>[^]*获得守护/);
  assert.match(messages[1].content, /追加[^]*\+5[^]*追加伤害·迎接黎明/);
  assert.equal(d.system.hp.value, 55);
  assert.equal(a.system.hp.value, 0);
});

test("单发承受保留护盾全吸收、计算说明及蓝色护盾起始值", async t => {
  const { a, messages } = setup(t);
  a.system.buffs = [{ id: "s", type: "shield", stacks: 8 }];
  await C._applyAndSendTake(a, 6, { calcNotes: ["修正后为6"] });
  assert.equal(messages.length, 1);
  assert.match(messages[0].content, /cr-blue[^]*\+8[^]*主伤[^]*6[^]*护盾[^]*−6[^]*合计 0 点[^]*修正后为6/);
  assert.equal(a.system.hp.value, 60);
});

test("同一条判定跨聊天窗口重绘时只结算一次，追加反应出错也不重新开放扣血", async () => {
  const msg = { id: "shared", flags: { [sys]: {} } };
  const root = { classList: { add() {}, remove() {} }, querySelector: selector => selector === ".cr-status" ? {} : null };
  const gate = Promise.withResolvers();
  let calls = 0, ids;
  const settle = () => settleReport(root, msg, async record => {
    calls++;
    await gate.promise;
    await record(new Map([["a", { receiptId: "take" }]]));
    throw Error("后续反应失败");
  }, value => { ids = value; });
  const first = settle();
  await settle();
  gate.resolve();
  await assert.rejects(first, /后续反应失败/);
  await settle();
  assert.equal(calls, 1);
  assert.deepEqual(ids, ["take"]);
  const manifest = JSON.parse(readFileSync(new URL("../system.json", import.meta.url)));
  assert.ok(manifest.styles.includes("styles/clash-report.css"));
});
