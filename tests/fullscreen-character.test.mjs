import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { LIMBUSCOMPANY as cfg } from "../module/config.mjs";
import {
  chaosMarks,
  groupSkills,
  gradeName,
  resistance,
  filterGroups,
  matchesFilter,
  statusBadge,
  shieldMeter,
} from "../module/sheets/fullscreen-data.mjs";

const read = (path) => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const skill = (id, name) => ({ itemId: id, item: { id, name } });

test("原版角色卡保持默认，全屏卡为同一角色类型的独立选项", () => {
  const entry = read("module/limbusCompany_FVTT.mjs");
  const sheets = [...entry.matchAll(/Actors\.registerSheet\("limbusCompany_FVTT", (\w+), \{([^}]+)\}/g)].filter(
    ([, , body]) => body.includes('"character"'),
  );
  assert.deepEqual(
    sheets.filter(([, , body]) => /makeDefault:\s*true/.test(body)).map((m) => m[1]),
    ["LimbusActorSheet"],
  );
  const fullscreen = sheets.find((m) => m[1] === "LimbusFullscreenSheet");
  assert.match(fullscreen[2], /makeDefault:\s*false/);
  assert.match(fullscreen[2], /LIMBUSCOMPANY\.Sheet\.CharacterFullscreen/);
  const locale = JSON.parse(read("lang/zh-CN.json"));
  assert.equal(locale.LIMBUSCOMPANY.Sheet.CharacterFullscreen, "边狱巴士 · 全屏角色卡");
  assert.ok(JSON.parse(read("system.json")).styles.includes("styles/fullscreen-character.css"));
});

test("总览只合并同名基础技能，顺序沿用第一份，守备始终单列计数", () => {
  const basic = [skill("a", "甲"), skill("b", "乙"), { item: null }, skill("c", "甲"), skill("d", "甲")];
  assert.deepEqual(
    groupSkills(basic, skill("e", "甲")).map((s) => [s.itemId, s.count]),
    [
      ["a", 3],
      ["b", 1],
      ["e", 1],
    ],
  );
  assert.equal(basic[0].count, undefined);
  assert.deepEqual(groupSkills([{ item: null }], { item: null }), []);
  assert.equal(gradeName("TET"), "TETH");
});

test("类型、反击伤害、罪孽和多个描述关键词必须全中，标签与非标记文字不参与", () => {
  const item = {
    type: "skill",
    name: "【烧伤】",
    system: {
      type: "defense",
      category: "clashCounter",
      counterType: "pierce",
      sinType: "lust",
      effectDesc: "<p>【破裂】和【<strong>充能</strong>】、流血</p>",
      tags: ["【烧伤】"],
    },
  };
  const filter = { type: "defense", category: "clashCounter-pierce", sin: "lust", keywords: ["破裂", "充能"] };
  assert.ok(matchesFilter(item, filter));
  for (const alter of [
    { type: "basic" },
    { category: "counter-pierce" },
    { category: "clashCounter-slash" },
    { sin: "pride" },
    { keywords: ["破裂", "流血"] },
    { keywords: ["烧伤"] },
  ]) {
    assert.equal(matchesFilter(item, { ...filter, ...alter }), false);
  }
  assert.deepEqual(
    filterGroups("ego", cfg).map((g) => g[0]),
    ["category", "sin", "keywords"],
  );
  assert.equal(Object.keys(filterGroups("skill", cfg).find((g) => g[0] === "sin")[3]).length, 7);
});

test("装备子类型和稀有度取交集，非装备按文档类型判断", () => {
  const item = { type: "equipment", system: { subtype: "upper", rarity: "artistic" } };
  assert.ok(matchesFilter(item, { type: "upper", rarity: "artistic" }));
  assert.equal(matchesFilter(item, { type: "upper", rarity: "epic" }), false);
  assert.equal(matchesFilter(item, { type: "lower", rarity: "artistic" }), false);
  assert.ok(matchesFilter({ type: "skillbook", system: {} }, { type: "skillbook" }));
});

test("两种抗性共用倍率与配色，模板静态图片在仓库内可用", () => {
  assert.deepEqual(
    ["x0.5", "x0.75", "x1.0", "x2.0"].map((value) => resistance({ value }).text),
    ["抵抗", "耐性", "一般", "致命"],
  );
  const hbs = read("templates/actor/fullscreen-character.hbs");
  for (const [, path] of hbs.matchAll(/src="systems\/limbusCompany_FVTT\/(assets\/[^"]+)"/g)) {
    assert.ok(existsSync(new URL("../" + path, import.meta.url)), path);
  }
  for (const action of ["lock", "menu", "uuid", "portrait", "close"]) {
    assert.ok(hbs.includes('data-ui="' + action + '"'));
  }
});

test("状态栏按前五个字排版，保留原名和层数、强度的独立位数", () => {
  for (const [name, shortName, length] of [
    ["火", "火", 1],
    ["呼吸法", "呼吸法", 3],
    ["黎明之火", "黎明之火", 4],
    ["攻击力提升", "攻击力提升", 5],
    ["拼点威力提升", "拼点威力提", 5],
    ["🔥攻击力提升", "🔥攻击力提", 5],
  ]) {
    const badge = statusBadge({ name, stacks: 123, intensity: 0 });
    assert.equal(badge.name, name);
    assert.equal(badge.shortName, shortName);
    assert.equal(badge.nameLength, length);
    assert.deepEqual([badge.stacks, badge.stackDigits, badge.intensity, badge.intensityDigits], [123, 3, 0, 1]);
  }
});

test("护盾先补足空缺，超出部分向左覆盖，整条变蓝后保留真实护盾值", () => {
  const meter = (hp, stacks) => shieldMeter({ hp: { value: hp, max: 86 }, buffs: [{ type: "shield", stacks }] });
  for (const [hp, value, left] of [[68, 10, 68], [68, 18, 68], [68, 20, 66], [86, 21, 65]]) {
    assert.deepEqual(meter(hp, value), { value, start: left / 86 * 100, width: value / 86 * 100 });
  }
  assert.deepEqual(meter(68, 86), { value: 86, start: 0, width: 100 });
  assert.deepEqual(meter(68, 123), { value: 123, start: 0, width: 100 });
  assert.equal(meter(68, 0), null);
});

test("护盾条只读取本回合有效层数，无体力上限时避免除零", () => {
  const hp = { value: 50, max: 100 };
  const buffs = [{ type: "burn", stacks: 5 }, { type: "shield", stacks: 20, whenAdded: "下回合" }];
  assert.equal(shieldMeter({ hp }), null);
  assert.equal(shieldMeter({ hp, buffs }), null);
  buffs.push({ type: "shield", stacks: 10, intensity: 30, whenAdded: "本回合" });
  assert.deepEqual(shieldMeter({ hp, buffs }), { value: 10, start: 50, width: 10 });
  assert.deepEqual(shieldMeter({ hp: { value: 0, max: 0 }, buffs }), { value: 10, start: 0, width: 0 });
});

test("体力条显示角色的动态混乱阈值，已触发和未触发分别保留", () => {
  const system = {
    hp: { max: 214, value: 85 },
    chaosThresholds: [{ percent: 65, triggered: true }, { percent: 35, triggered: false }],
  };
  assert.deepEqual(chaosMarks(system), [
    { percent: 65, triggered: true, hp: 139 },
    { percent: 35, triggered: false, hp: 74 },
  ]);
  system.chaosThresholds = [{ percent: 100 }];
  assert.deepEqual(chaosMarks(system), [{ percent: 100, triggered: false, hp: 214 }]);
});

test("阈值条和悬浮说明都使用原版定位助手，避免 percent 同名助手把刻度归零", () => {
  const template = read("templates/actor/fullscreen-character.hbs");
  const block = template.match(/{{#each chaosMarks}}([\s\S]*?){{\/each}}/)[1];
  assert.match(block, /left:{{chaosLinePos this\.percent}}/);
  assert.match(block, /混乱阈值 {{chaosLinePos this\.percent}}/);
  assert.doesNotMatch(block, /{{percent}}/);
});
