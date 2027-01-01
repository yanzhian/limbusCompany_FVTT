import { GifReader } from "../vendor/omggif-reader.mjs";

export const isActionGif = (path) => /^(?:data:image\/gif;)|\.gif(?:[?#]|$)/i.test(path);
export function gifSpeed(value) {
  return Math.max(0.1, Math.min(4, Number(value) || 1));
}

// Keep only the composited frame and disposal buffer, even for long animations.
export async function loadActionGif(src, signal) {
  const response = await fetch(src, { signal });
  if (!response.ok) throw Error("无法读取 GIF");
  const reader = new GifReader(new Uint8Array(await response.arrayBuffer()));
  const { width, height } = reader;
  const count = reader.numFrames();
  if (!count || !width || !height || width * height > 16777216) throw Error("GIF 尺寸或帧数无效");
  let duration = 0;
  const ends = Array.from({ length: count }, (_, i) => {
    const f = reader.frameInfo(i);
    if (f.x + f.width > width || f.y + f.height > height) throw Error("GIF 帧超出画布");
    duration += f.delay < 2 ? 100 : f.delay * 10;
    return duration;
  });
  const times = [0, ...ends.slice(0, -1)];
  return {
    count,
    duration,
    create() {
      const canvas = Object.assign(document.createElement("canvas"), { width, height });
      const ctx = canvas.getContext("2d");
      const frame = ctx.createImageData(width, height);
      let previous,
        index = -1;
      function seek(ms, speed, loopFrame = 1) {
        const start = times[Math.min(loopFrame, count) - 1] ?? 0;
        const elapsed = ms * gifSpeed(speed);
        const t = elapsed < duration ? elapsed : start + (elapsed - duration) % (duration - start);
        const target = ends.findIndex((end) => t < end);
        if (index === target) return false;
        if (index > target) {
          frame.data.fill(0);
          index = -1;
        }
        while (index < target) {
          if (index >= 0) {
            const f = reader.frameInfo(index);
            if (f.disposal === 3) frame.data.set(previous);
            if (f.disposal === 2) {
              for (let y = f.y; y < f.y + f.height; y++) {
                const start = (y * width + f.x) * 4;
                frame.data.fill(0, start, start + f.width * 4);
              }
            }
          }
          if (reader.frameInfo(++index).disposal === 3) previous = frame.data.slice();
          reader.decodeAndBlitFrameRGBA(index, frame.data);
        }
        ctx.putImageData(frame, 0, 0);
        return true;
      }
      seek(0);
      return { canvas, seek, count, duration, times };
    },
  };
}
