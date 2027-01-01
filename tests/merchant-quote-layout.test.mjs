import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const read = (name) => readFileSync(new URL("../" + name, import.meta.url), "utf8");

test("商人样式单独补载时，买卖标题、商品和操作按钮仍各占一行", async (t) => {
  // 可选浏览器回归测试。普通 Node 单元测试无需安装浏览器。
  try {
    require.resolve("playwright");
    require.resolve("handlebars");
  } catch {
    return t.skip("需要 Playwright 和 Handlebars");
  }
  const { chromium } = require("playwright");
  const executablePath = [process.env.CHROMIUM_PATH, chromium.executablePath(), "/usr/bin/chromium"]
    .find((path) => path && existsSync(path));
  if (!executablePath) return t.skip("需要 Chromium");
  const browser = await chromium.launch({ executablePath });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const render = require("handlebars").compile(read("templates/actor/fullscreen-merchant.hbs"));
  const shared = read("styles/secondary-dialog.css");
  const merchant = read("styles/fullscreen-merchant.css");

  for (const buy of [true, false]) {
    const quote = {
      buy, action: buy ? "购买" : "出售", name: "止痛片", kind: "消耗品", unit: 160,
      available: buy ? "库存" : "持有", max: 2, qty: 1, total: buy ? "应付" : "应收",
    };
    await page.setContent(`<!doctype html><style>@layer system { ${shared} } ${merchant}</style>
      <div class="lc-merchant-window window-app"><section class="window-content">
        ${render({ quote })}
      </section></div>`);
    const dialog = page.getByRole("dialog", { name: "确认" + quote.action });
    const bounds = await dialog.boundingBox();
    const title = await dialog.locator("h2").boundingBox();
    const product = await dialog.locator(".detail").boundingBox();
    const form = await dialog.locator('[data-ui="form"]').boundingBox();
    assert.ok(title.y + title.height < product.y, "标题应在商品上方");
    const buttons = dialog.locator(".actions button");
    assert.equal(await buttons.count(), 2);
    for (const button of await buttons.all()) {
      const box = await button.boundingBox();
      assert.ok(box.y > form.y + form.height, "按钮应在商品内框下方");
      assert.ok(box.y + box.height < bounds.y + bounds.height - 10, "按钮应在金线以内");
      assert.ok(await button.evaluate((el) => parseFloat(getComputedStyle(el).borderTopWidth) > 0));
    }
  }
});
