import test from "node:test";
import assert from "node:assert/strict";
import { loadActionGif } from "../module/helpers/action-gif.mjs";

// 100 ms red, then 200 ms blue.
const sample =
  "data:image/gif;base64,R0lGODlhKAAoAPAAAP8AAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQACgAAACwAAAAAKAAoAAACJ4SPqcvtD6OctNqLs968+w+G4kiW5omm6sq27gvH8kzX9o3n+s4jBQAh+QQAFAAAACwAAAAAKAAoAIAAAP8AAAACJ4SPqcvtD6OctNqLs968+w+G4kiW5omm6sq27gvH8kzX9o3n+s4jBQA7";
test("GIF 按原始帧时长变速，循环和并行播放独立", async (t) => {
  globalThis.document = {
    createElement: () => ({
      getContext() {
        return {
          createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
          putImageData: ({ data }) => (this.pixel = Array.from(data.slice(0, 4))),
        };
      },
    }),
  };
  t.after(() => delete globalThis.document);
  const gif = await loadActionGif(sample);
  const fast = gif.create(),
    normal = gif.create();
  assert.equal(gif.duration, 300);
  assert.equal(fast.seek(49, 2), false);
  assert.equal(fast.seek(50, 2), true);
  assert.deepEqual(fast.canvas.pixel, [0, 0, 255, 255]);
  assert.deepEqual(normal.canvas.pixel, [255, 0, 0, 255]);
  assert.equal(fast.seek(150, 2), true);
  assert.deepEqual(fast.canvas.pixel, normal.canvas.pixel);

  const tail = gif.create();
  assert.deepEqual(tail.times, [0, 100]);
  assert.equal(tail.seek(49, 2, 2), false);
  assert.equal(tail.seek(50, 2, 2), true);
  assert.equal(tail.seek(150, 2, 2), false);
  assert.equal(tail.seek(900, 2, 2), false);
  assert.deepEqual(tail.canvas.pixel, [0, 0, 255, 255]);
});
