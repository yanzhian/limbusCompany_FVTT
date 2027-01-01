import test from "node:test";
import assert from "node:assert/strict";
import { clampSanity, sanityPercent, sanityColors } from "../module/helpers/sanity.mjs";
import { AttributeCheckDialog } from "../module/helpers/dice.mjs";

globalThis.foundry = { abstract: { TypeDataModel: class {} } };
globalThis.Actor = class {
  static migrateData(source) { return source; }
  async _preUpdate() {}
};

const { LimbusActor } = await import("../module/documents/actor.mjs");

test("旧角色在校验前平移理智，已迁移角色和局部更新保持原值", async () => {
  for (const value of [5, 10, 30, 45, 50, 70, 95]) {
    const doc = { _id: "id", type: "character", system: { hp: {}, sanity: { value } } };
    const migrated = LimbusActor.migrateData(doc);
    assert.deepEqual(migrated.system.sanity, { value: value - 50, signed: true });
    assert.equal(LimbusActor.migrateData(migrated).system.sanity.value, value - 50);
  }
  const change = { system: { sanity: { value: 15 } } };
  assert.equal(LimbusActor.migrateData(change).system.sanity.value, 15);
  const actor = new LimbusActor();
  actor.type = "character";
  await actor._preUpdate(change);
  assert.deepEqual(change.system.sanity, { value: 15, signed: true });
});

test("上下限、理智条百分比与三色渐变以 0 为中心", () => {
  assert.deepEqual([-70, -45, 0, 45, 70].map(clampSanity), [-45, -45, 0, 45, 45]);
  assert.deepEqual([-45, 0, 45].map(sanityPercent), [0, 50, 100]);
  const colors = [-45, -20, 0, 20, 45].map(v => sanityColors(v).bg);
  assert.equal(new Set(colors).size, 5);
  assert.equal(colors[0], sanityColors(-60).bg);
  assert.equal(colors[4], sanityColors(60).bg);
});

test("理智写入限制在 ±45，初始理智不触发士气低落", async () => {
  const actor = new LimbusActor();
  let saved, checks = 0;
  actor._safeUpdateSelf = async patch => { saved = patch["system.sanity.value"]; };
  actor.getFlag = () => { checks++; return true; };
  for (const n of [99, 0, -19]) {
    await actor.setSanity(n);
    assert.equal(saved, Math.min(45, n));
  }
  assert.equal(checks, 0);
  await actor.setSanity(-20);
  assert.equal(checks, 1);
  await actor.setSanity(-100);
  assert.equal(saved, -45);
});

test("属性硬币仍按 1d100 严格小于 50 加理智判定", async () => {
  let content, threshold;
  globalThis.game = {};
  globalThis.CONST = {};
  globalThis.ChatMessage = { getSpeaker() {}, create(msg) { content = msg.content; } };
  globalThis.Roll = class {
    async evaluate() { this.terms = [{ results: [{ result: threshold - 1 }, { result: threshold }] }]; }
  };
  for (const value of [-45, 0, 45]) {
    threshold = 50 + value;
    const actor = { system: { sanity: { value } } };
    await AttributeCheckDialog._executeRoll(actor, "智力", 2, 0, 0);
    assert.equal(content.match(/class="coin-heads"/g)?.length, 1);
    assert.equal(content.match(/class="coin-tails"/g)?.length, 1);
  }
});

test("属性鉴定只同步映射后的 d2，动画失败仍发送原始点数", async (t) => {
  const messages = [], animations = [], rolls = [];
  globalThis.CONFIG = { Dice: { terms: { d: class {
    constructor(data) { Object.assign(this, data); }
  } } } };
  globalThis.Roll = class {
    constructor(formula) { rolls.push(formula); }
    async evaluate() {
      this.terms = [49, 50, 70].map(result => ({ results: [{ result }] }));
    }
    static fromTerms(terms) { return { terms }; }
  };
  globalThis.CONST = {};
  globalThis.ChatMessage = { getSpeaker() {}, create(msg) { messages.push(msg.content); } };
  globalThis.game = { user: {}, dice3d: {
    async showForRoll(roll, user, sync) {
      animations.push({ roll, user, sync });
      if (animations.length === 2) throw Error("DSN unavailable");
    },
  } };
  t.mock.method(console, "warn", () => {});
  for (const value of [0, 1]) {
    await AttributeCheckDialog._executeRoll({ system: { sanity: { value } } }, "力量", 2, 1, 1);
  }
  assert.deepEqual(rolls, ["1d100+1d100+1d100", "1d100+1d100+1d100"]);
  assert.equal(animations.length, 2);
  for (const [i, { roll, user, sync }] of animations.entries()) {
    assert.equal(user, game.user);
    assert.equal(sync, true);
    const [die] = roll.terms;
    assert.equal(die.faces, 2);
    assert.equal(die.number, 3);
    assert.deepEqual(die.results.map(r => r.result), [2, i + 1, 1]);
  }
  assert.match(messages[0], /result-fail/);
  assert.match(messages[1], /result-success/);
  assert.match(messages[1], /50 < 51/);
});

test("单人属性鉴定按原顺序均分硬币，正面数等于难度仍失败", async t => {
  const previous = { game: globalThis.game, Roll: globalThis.Roll, CONST: globalThis.CONST, ChatMessage: globalThis.ChatMessage };
  t.after(() => Object.assign(globalThis, previous));
  const actor = { id: "actor", name: "甲<&", img: 'a"b.webp', system: { sanity: { value: 0 } } };
  const values = [49, 50, 61, 2, 7, 92, 59, 87, 41];
  const messages = [];
  globalThis.game = { users: [{ character: actor, name: "小李" }] };
  globalThis.CONST = {};
  globalThis.Roll = class {
    async evaluate() { this.terms = [{ results: values.map(result => ({ result })) }]; }
  };
  globalThis.ChatMessage = {
    getSpeaker: ({ actor }) => ({ actor: actor.id }),
    create: data => messages.push(data),
  };
  const observation = { actorId: "npc", target: "a" };
  await AttributeCheckDialog._executeRoll(actor, "感知", 7, 4, 2, observation);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].flags, undefined);
  const html = messages[0].content;
  assert.match(html, /感知鉴定[\s\S]+甲&lt;&amp; · 小李/);
  assert.match(html, /src="a&quot;b.webp"/);
  assert.match(html, /check-difficulty-num">4<[\s\S]+>失败<[\s\S]+正面 <b>4<\/b> \/ 9/);
  const rows = [...html.matchAll(/class="check-coin-row">(.+?)<\/div>/g)];
  assert.deepEqual(rows.map(row => row[1].match(/<img /g).length), [5, 4]);
  assert.deepEqual([...html.matchAll(/title="(\d+) [<≥]/g)].map(match => Number(match[1])), values);

  game.users[0].name = actor.name;
  await AttributeCheckDialog._executeRoll(actor, "感知", 7, 3, 2, observation);
  assert.equal(messages.length, 2);
  assert.doesNotMatch(messages[1].content, /甲&lt;&amp; ·/);
  assert.match(messages[1].content, />成功</);
  assert.deepEqual(messages[1].flags.limbusCompany_FVTT.npcCheck, { ...observation, heads: 4, difficulty: 3 });
});
