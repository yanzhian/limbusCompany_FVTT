import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { LIMBUSCOMPANY } from "../module/config.mjs";
import { CustomBuffRegistry } from "../module/helpers/custom-buffs.mjs";
import { resolveBuffMeta } from "../module/helpers/buff-display.mjs";

const root = "systems/limbusCompany_FVTT/assets/icons/Buff_icon/";
const custom = root + "Custom_buffs/";
const disk = new URL("../assets/icons/Buff_icon/", import.meta.url);

test("物品提示卡中的无图词条和旧版保存的推测路径不生成图片请求", () => {
  for (const name of ["生命值", "丹田", "未收录·状态++", "相对/路径"]) {
    const saved = { type: "custom", name, icon: custom + encodeURIComponent(name) + ".webp" };
    const before = structuredClone(saved);
    for (const value of [name, saved]) {
      const meta = resolveBuffMeta(value);
      assert.equal(meta.icon, "");
      assert.equal(meta.label, name);
    }
    assert.deepEqual(saved, before);
  }
  const registered = resolveBuffMeta("红梅");
  assert.equal(registered.icon, "");
  assert.equal(registered.description, CustomBuffRegistry.get("redPlum").description);
  const icon = "worlds/demo/icons/丹田.webp";
  assert.equal(resolveBuffMeta({ type: "custom", name: "丹田", icon }).icon, icon);
});

test("随包图标均可按中文名查到，已注册状态和别名只返回实际存在的文件", () => {
  const names = new Set();
  for (const dir of [disk, new URL("Custom_buffs/", disk)]) {
    for (const file of readdirSync(dir)) if (file.endsWith(".webp")) names.add(file.slice(0, -5));
  }
  for (const name of names) {
    const { icon } = resolveBuffMeta(name);
    assert.ok(icon.endsWith("/" + encodeURIComponent(name) + ".webp"), name);
  }
  for (const name of [...names, ...Object.keys(LIMBUSCOMPANY.BUFF_TYPES), ...CustomBuffRegistry.keys()]) {
    const { icon } = resolveBuffMeta(name);
    if (!icon) continue;
    assert.ok(icon.startsWith(root), name);
    assert.ok(existsSync(new URL(icon.slice(root.length), disk)), name);
  }
  assert.equal(resolveBuffMeta("子弹").icon, resolveBuffMeta("弹药").icon);
  assert.equal(resolveBuffMeta("怨恨纹身").icon, resolveBuffMeta("仇怨纹身").icon);
});

test("文件浏览受限时保留随包清单，主机新增图标通过目录读取，反复悬浮不再查询", async t => {
  const { game, foundry } = globalThis;
  t.after(() => Object.assign(globalThis, { game, foundry }));
  const { loadCustomBuffIcons, resolveBuffMeta: lookup } = await import("../module/helpers/buff-display.mjs?browse");
  const file = "新状态·丹田+.webp";
  const path = custom + encodeURIComponent(file);
  const browse = t.mock.fn(async () => ({ files: [path, custom + "其他.aseprite", custom + "异常%2F路径.webp"] }));
  globalThis.foundry = { applications: { apps: { FilePicker: { implementation: { browse } } } } };
  globalThis.game = { user: { can: () => false } };
  await loadCustomBuffIcons();
  assert.equal(browse.mock.callCount(), 0);
  assert.ok(lookup("生蝶·亡蝶").icon);
  globalThis.game.user.can = permission => permission === "FILES_BROWSE";
  browse.mock.mockImplementationOnce(async () => { throw Error("无目录权限"); });
  await loadCustomBuffIcons();
  assert.ok(lookup("生蝶·亡蝶").icon);
  await loadCustomBuffIcons();
  assert.deepEqual(browse.mock.calls[1].arguments, ["data", custom.slice(0, -1)]);
  for (let i = 0; i < 5; i++) {
    assert.equal(lookup("新状态 ・ 丹田 ＋").icon, path);
    assert.equal(lookup("其他").icon, "");
    assert.equal(lookup("异常/路径").icon, "");
    assert.equal(lookup("生命值").icon, "");
    assert.equal(lookup("生蝶·亡蝶").icon, "");
    assert.ok(lookup("充能").icon.startsWith(root));
  }
  assert.equal(browse.mock.callCount(), 2);
});
