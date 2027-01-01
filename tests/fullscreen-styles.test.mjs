import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ensureFullscreenStyles, ensureInventoryBoxStyles } from "../module/sheets/fullscreen-styles.mjs";

const css = new URL("../styles/fullscreen-character.css", import.meta.url);
function fakeDocument() {
  const links = new Set();
  return {
    links,
    styleSheets: [],
    head: { append(link) { links.add(link); } },
    createElement(tag) {
      assert.equal(tag, "link");
      return { remove() { links.delete(this); } };
    },
  };
}

test("清单中已生效的全屏样式带有缓存参数时也不重复加载", async () => {
  const doc = fakeDocument();
  doc.styleSheets.push({ href: null }, { href: css.href + "?v=1" });
  await ensureFullscreenStyles(doc);
  assert.equal(doc.links.size, 0);
});

test("旧清单首次打开多张全屏卡只补载一次 CSS，加载完成后才继续渲染", async () => {
  const doc = fakeDocument();
  doc.styleSheets.push({ href: new URL("limbusCompany_FVTT.css", css).href });
  const first = ensureFullscreenStyles(doc);
  const second = ensureFullscreenStyles(doc);
  assert.equal(doc.links.size, 1);
  const [link] = doc.links;
  assert.equal(link.rel, "stylesheet");
  assert.equal(link.href, css.href);
  let rendered = false;
  first.then(() => { rendered = true; });
  await Promise.resolve();
  assert.equal(rendered, false);
  doc.styleSheets.push({ href: link.href });
  link.onload();
  await Promise.all([first, second]);
  assert.equal(rendered, true);
  await ensureFullscreenStyles(doc);
  assert.equal(doc.links.size, 1);
});

test("CSS 下载失败不保留坏链接，下一次开卡可以重试", async () => {
  const doc = fakeDocument();
  const first = ensureFullscreenStyles(doc);
  const [link] = doc.links;
  link.onerror();
  await assert.rejects(first, /fullscreen-character\.css/);
  assert.equal(doc.links.size, 0);
  const retry = ensureFullscreenStyles(doc);
  const [replacement] = doc.links;
  assert.notEqual(replacement, link);
  replacement.onload();
  await retry;
});

test("全屏分页使用自定义滚动条时同时重置标准宽度和颜色", () => {
  const source = readFileSync(css, "utf8");
  const custom = source.split("@supports selector(::-webkit-scrollbar)")[1];
  assert.ok(custom);
  const reset = custom.match(/\.lc-pages\s*>\s*section\s*\{([^}]*)\}/)?.[1] ?? "";
  assert.match(reset, /scrollbar-width\s*:\s*auto\b/);
  assert.match(reset, /scrollbar-color\s*:\s*auto\b/);
});

test("全屏卡的 SVG 都有默认尺寸，避免未加载样式时按整个窗口放大", () => {
  const hbs = readFileSync(new URL("../templates/actor/fullscreen-character.hbs", import.meta.url), "utf8");
  const svgs = hbs.match(/<svg\b[^>]*>/g);
  assert.ok(svgs.length);
  for (const svg of svgs) {
    assert.match(svg, /\bwidth="\d+"/);
    assert.match(svg, /\bheight="\d+"/);
  }
});

test("分层加载主样式时，容器与单独补载的全屏卡共用同一份独立样式", async () => {
  const doc = fakeDocument();
  // Foundry 经 @import 分层的样式未作为独立的顶层链接出现。
  doc.styleSheets.push({ href: null });
  const pending = [ensureInventoryBoxStyles(doc), ensureInventoryBoxStyles(doc)];
  assert.equal(doc.links.size, 1);
  const [link] = doc.links;
  assert.match(link.href, /styles\/inventory-box\.css$/);
  const manifest = JSON.parse(readFileSync(new URL("../system.json", import.meta.url), "utf8"));
  assert.ok(manifest.styles.includes("styles/inventory-box.css"));
  doc.styleSheets.push({ href: link.href });
  link.onload();
  await Promise.all(pending);
  await ensureInventoryBoxStyles(doc);
  assert.equal(doc.links.size, 1);
});
