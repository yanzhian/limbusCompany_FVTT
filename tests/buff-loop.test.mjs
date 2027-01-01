import test from "node:test";
import assert from "node:assert/strict";
import { webmFrameTimes } from "../module/helpers/webm-frames.mjs";
import { readBuffEffects, releaseBuffMedia, setBuffLoop } from "../module/helpers/buff-media.mjs";

// 最小容器夹具。视频帧间距不固定，包含音轨、透明附加块与负的相对时间。
test("WebM 只取主视频帧，使用实际时间戳、时间单位和簇偏移", () => {
  const element = (tag, ...payload) => {
    const data = payload.flat();
    return [...Buffer.from(tag, "hex"), 128 + data.length, ...data];
  };
  const file = element("18538067",
    element("1549a966", element("2ad7b1", 0x07, 0xa1, 0x20)), // 0.5 ms
    element("1654ae6b",
      element("ae", element("d7", 1), element("83", 2)),
      element("ae", element("d7", 2), element("83", 1))),
    element("1f43b675",
      element("e7", 0),
      element("a3", 129, 0, 0, 128, 1),
      element("a3", 130, 0, 0, 128, 2),
      element("a3", 130, 0, 30, 8, 3),
      element("a0", element("a1", 130, 0, 66, 0, 4), element("75a1", 1, 2, 3))),
    element("1f43b675", element("e7", 200), element("a3", 130, 255, 236, 0, 5)));
  assert.deepEqual(webmFrameTimes(Uint8Array.from(file).buffer), [0, 33, 90]);
  assert.throws(() => webmFrameTimes(Uint8Array.from(file.slice(0, -2)).buffer));
  assert.throws(() => webmFrameTimes(new Uint8Array([0, 0]).buffer));
});

test("每条特效独立保存循环起始帧，未设置沿用原生整段循环", () => {
  const row = { source: "fx.webm", buff: "charge", stacks: 5 };
  const fx = readBuffEffects([row, { ...row, loopFrame: 53 }, { ...row, loopFrame: 41 }]);
  assert.deepEqual(fx.map(v => v.loopFrame ?? 1), [1, 53, 41]);
  assert.deepEqual(readBuffEffects(JSON.parse(JSON.stringify(fx))), fx);
  for (const n of [0, -1, 3.5, "12", NaN]) {
    assert.throws(() => readBuffEffects([{ ...row, loopFrame: n }]), /循环起始帧/);
  }
});

test("WebM 首轮不截断，预先定位下一轮，交换时继承速度，结束时释放两个播放器", async (t) => {
  function mockVideo() {
    return { src: "effect.webm", playbackRate: 1.5, readyState: 4, currentTime: 0,
      async play() { this.paused = false; },
      pause() { this.paused = true; },
      removeAttribute() { this.src = ""; },
      load() {},
    };
  }
  globalThis.document = { createElement: mockVideo };
  t.after(() => delete globalThis.document);
  const video = mockVideo();
  let swaps = 0;
  const media = { video, sprite: video, times: [0, 67, 120, 220], onSwap: () => swaps++ };
  setBuffLoop(media);
  assert.ok(video.loop && !media.next);
  setBuffLoop(media, 3);
  const next = media.next;
  assert.equal(video.currentTime, 0);
  assert.equal(next.currentTime, 0.12);
  assert.equal(video.loop, false);
  video.currentTime = 0.25;
  video.onended();
  assert.equal(media.sprite, next);
  assert.equal(media.video.playbackRate, 1.5);
  assert.equal(video.currentTime, 0.12);
  next.playbackRate = 2;
  next.onended();
  assert.equal(media.sprite, video);
  assert.equal(video.playbackRate, 2);
  assert.equal(swaps, 2);
  releaseBuffMedia(media);
  for (const v of [video, next]) {
    assert.ok(v.paused && !v.src && !v.onended);
  }
});

test("起点在末帧时停留在末帧，可恢复从头循环", () => {
  const video = {};
  const media = { video, times: [0, 250] };
  setBuffLoop(media, 20);
  assert.equal(video.loop, false);
  assert.equal(video.onended, null);
  setBuffLoop(media, 1);
  assert.equal(video.loop, true);
});
