import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";

test("交易拖影跨格仍跟随抓取点，只有落点预览吸附，旋转与取消同步生效", async (t) => {
  const require = createRequire(import.meta.url);
  try {
    require.resolve("playwright");
  } catch {
    return t.skip("需要 Playwright");
  }
  const { chromium } = require("playwright");
  const executablePath = [process.env.CHROMIUM_PATH, chromium.executablePath(), "/usr/bin/chromium"]
    .find((path) => path && existsSync(path));
  if (!executablePath) return t.skip("需要 Chromium");
  const browser = await chromium.launch({ executablePath });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1360, height: 820 } });
  await page.setContent(readFileSync(new URL("../tools/squad-preview/Squad.html", import.meta.url), "utf8"));
  await page.click("#try-trade");
  await page.click('[data-action="accept"]');
  const coat = page.locator('.tx-bag [data-id="dawn"]');
  const original = await coat.boundingBox();
  const tray = await page.locator(".tx-mine").boundingBox();
  const ghost = page.locator(".tx-ghost");
  const pointerX = tray.x + tray.width / 5;
  const pointerY = tray.y + 25;
  await page.mouse.move(original.x + 7, original.y + 11);
  await page.mouse.down();
  await page.mouse.move(original.x + 8, original.y + 11);
  assert.equal(await ghost.count(), 0);
  for (const dx of [-2, -1, 1, 2]) {
    await page.mouse.move(pointerX + dx, pointerY);
    const copy = await ghost.boundingBox();
    const drop = await page.locator(".tx-drop").boundingBox();
    assert.ok(Math.abs(copy.x - (pointerX + dx - 7)) < 0.1);
    assert.ok(Math.abs(copy.y - (pointerY - 11)) < 0.1);
    assert.ok(Math.abs(copy.width - original.width) < 0.1);
    assert.ok(Math.abs(drop.x - (dx < 0 ? tray.x : pointerX)) < 0.1);
  }
  await page.keyboard.press("r");
  const rotated = await ghost.boundingBox();
  assert.ok(Math.abs(rotated.width - original.height) < 0.1);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  assert.equal(await page.locator(".tx-held,.tx-drop,.tx-ghost,.tx-mine button").count(), 0);
  assert.ok(await coat.isVisible());
  assert.equal(await coat.evaluate(el => getComputedStyle(el).opacity), "1");
});
