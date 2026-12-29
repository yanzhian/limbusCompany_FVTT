import test from "node:test";
import assert from "node:assert/strict";
import { appendEffect, effectRef, loadEffect } from "../module/helpers/vfx/lab-library.mjs";
import { checkVideoPath, drawSkillVideo } from "../module/helpers/vfx/skill-video.mjs";
import { VfxStage } from "../module/helpers/vfx/vfx-stage.mjs";

const video = {
  src: "worlds/test/技能.webm", x: 25, y: -50, speed: 1.5, scale: 200, hitMs: 450,
};

test("WebM 与工程共用抽取列表，复制后只广播新物品 UUID 和条目 ID", () => {
  let pool = appendEffect([], { name: "斩", webm: video }, "custom-a");
  pool = appendEffect(pool, { name: "斩", json: "{}" }, "custom-b");
  pool = appendEffect(pool, { name: "模板", presetId: "slash-1" }, "preset-c");
  const item = { uuid: "Item.copy", system: { vfxProjects: structuredClone(pool) } };
  assert.deepEqual(effectRef(item, () => 0), { id: "custom-a", uuid: item.uuid });
  assert.deepEqual(effectRef(item, () => 0.5), { id: "custom-b", uuid: item.uuid });
  assert.deepEqual(effectRef(item, () => 0.99), { id: "slash-1" });
  assert.equal(pool[1].name, "斩 (2)");
});

test("技能视频路径不接受临时对象、嵌入数据和其他格式", () => {
  for (const src of [video.src, "/videos/特效.WEBM?v=2", "https://example.test/a.webm"]) checkVideoPath(src);
  for (const src of ["blob:foo.webm", "data:video/webm;base64,xx", "x.gif", "x.png?t=y.webm", null]) {
    assert.throws(() => checkVideoPath(src));
  }
});

test("WebM 保持宽高比，缩放不改变对齐目标的偏移量", () => {
  const draws = [];
  const ctx = { drawImage: (...args) => draws.push(args.slice(1)) };
  const sprite = { videoWidth: 800, videoHeight: 400, readyState: 4 };
  drawSkillVideo(ctx, sprite, video);
  drawSkillVideo(ctx, sprite, { ...video, scale: 100 });
  drawSkillVideo(ctx, { ...sprite, readyState: 0 }, video);
  assert.deepEqual(draws, [[-280, -240, 640, 320], [-120, -160, 320, 160]]);
});

test("连击独立播放，命中和片长按素材速度折算，TOTAL 节奏只乘一次", async t => {
  const item = { system: { vfxProjects: [{ id: "custom-a", webm: video }] } };
  globalThis.fromUuidSync = () => item;
  globalThis.document = {
    createElement: () => ({
      duration: 4, videoWidth: 960, videoHeight: 540,
      set src(v) { this.url = v; queueMicrotask(() => this.onloadeddata()); },
      async play() { this.paused = false; },
      pause() { this.paused = true; },
      removeAttribute() { this.url = ""; },
      load() {},
    }),
  };
  t.after(() => { delete globalThis.document; delete globalThis.fromUuidSync; });
  const ref = { uuid: "Item.original", id: "custom-a" };
  const [a, b] = await Promise.all([loadEffect(ref, "slash"), loadEffect(ref, "slash", item)]);
  assert.notEqual(a.video, b.video);
  assert.equal(a.hit, 300);
  assert.equal(a.duration, 4000 / 1.5);
  assert.ok(!a.video.loop && a.video.muted);
  await a.play(3);
  await b.play(1);
  assert.equal(a.video.playbackRate, 4.5);
  assert.equal(b.video.playbackRate, 1.5);
  a.dispose();
  assert.ok(a.video.paused && !a.video.url);
  assert.equal(b.video.url, video.src);
  b.dispose();
});

test("连击定位不叠加刀光错位，清场后释放未出手的视频", async t => {
  globalThis.canvas = { ready: true, grid: { size: 100 } };
  t.after(() => { delete globalThis.canvas; });
  const played = [], disposed = [];
  t.mock.method(VfxStage, "_resolve", async id => ({ video: {}, dispose: () => disposed.push(id) }));
  t.mock.method(VfxStage, "_play", (_, sin, cat, x, y) => {
    played.push([x, y]);
    return { hit: 160 };
  });
  t.mock.method(VfxStage, "_wait", async () => { globalThis.canvas.ready = false; });
  await VfxStage.strike({ x: 120, y: 100, fx: [1, 2, 3], swings: 3 });
  assert.deepEqual(played, [[120, 100]]);
  assert.deepEqual(disposed, [2, 3]);
});
