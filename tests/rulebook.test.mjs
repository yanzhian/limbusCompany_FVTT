import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildBook } from "../tools/rulebook/build.mjs";
import { openRulebook, registerRulebook } from "../module/helpers/rulebook.mjs";
import { SPREAD_MODES, captureSpreadAim, inDirectedSpread } from "../module/helpers/weight-spread.mjs";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8").replaceAll("\r\n", "\n");
const page = read("../docs/index.html");
const source = read("../策划文件/规则书.md");

test("F1 正文与原稿同步，六章目录和小节均可离线访问", () => {
  assert.ok(buildBook() === page, "请运行 node tools/rulebook/build.mjs");
  assert.equal((page.match(/<article id=/g) ?? []).length, source.match(/^### /gm).length);
  assert.equal(page.match(/<section id=/g).length, 6);
  const ids = [...page.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]);
  assert.equal(new Set(ids).size, ids.length);
  for (const [, id] of page.matchAll(/<a href="#([^"]+)"/g)) assert.ok(ids.includes(id), id);
  assert.doesNotMatch(page, /(?:src|href)="https?:|```|\*\*|§/);
  assert.throws(() => buildBook(source.replace(/1→ 2: +10 /, "1→ 2: 999 ")), /经验值/);
});

test("范围示例与系统判定一致，定向技能从甲向东，丁在甲西侧", () => {
  for (const mode of Object.values(SPREAD_MODES)) assert.ok(page.includes(mode.label));
  const svg = page.match(/<figure id="aim"[\s\S]+?<\/figure>/)[0];
  const positions = {};
  for (const [, x, y, name] of svg.matchAll(/<circle [^>]*cx="(\d+)" cy="(\d+)"[^>]*\/><text[^>]*>(.)<\/text>/g)) {
    positions[name] = {center: {x: Number(x), y: Number(y)}};
  }
  const aim = captureSpreadAim(positions.我, positions.甲, {grid: {size: 48}});
  for (const [mode, expected] of [["line", "乙"], ["cone", "乙丙"]]) {
    const targets = [..."甲乙丙丁"].filter(name => inDirectedSpread(aim, positions[name], mode, 3));
    assert.equal(targets.join(""), expected);
    assert.ok(svg.includes("可选" + targets.join("、") + "</span>"));
  }
});

test("F1 使用本地随包规则书，支持路径前缀、缓存参数与无路径工具的环境", t => {
  const opened = [];
  let binding;
  for (const prop of ["game", "window", "foundry", "Hooks"]) {
    const old = Object.getOwnPropertyDescriptor(globalThis, prop);
    t.after(() => old ? Object.defineProperty(globalThis, prop, old) : delete globalThis[prop]);
  }
  globalThis.Hooks = { on: event => assert.equal(event, "renderSettings") };
  globalThis.game = {
    system: {version:"1.2.3+test"},
    keybindings: { register: (sys, key, options) => {
      assert.equal(sys, "limbusCompany_FVTT");
      assert.equal(key, "openRulebook");
      binding = options;
    } },
  };
  globalThis.foundry = {utils:{getRoute: path => "/vtt/" + path}};
  globalThis.window = {open: (...args) => opened.push(args)};
  registerRulebook();
  assert.equal(binding.editable[0].key, "F1");
  assert.equal(binding.onDown(), true);
  const path = "systems/limbusCompany_FVTT/docs/index.html";
  assert.deepEqual(opened.shift(), ["/vtt/" + path + "?v=1.2.3%2Btest", "_blank", "noopener"]);
  delete globalThis.foundry;
  delete game.system;
  openRulebook();
  assert.deepEqual(opened.shift(), [path, "_blank", "noopener"]);
});
