import { isWebm, openWebmVideo, unloadVideo } from '../../module/helpers/buff-media.mjs';
import { isActionGif, loadActionGif } from '../../module/helpers/action-gif.mjs';
import { selectSlot, sampleSet, readSet } from './actions.mjs';
import { figureSource } from './figures.mjs';

// 用透明轮廓定位躯干和落脚点。刀尖很长时按整张图居中会把身体挤到一侧。
// 仅计算显示变换，保留导入的原图。
function measureSprite(img) {
  const f = Math.min(1, 360 / Math.max(img.width, img.height));
  const small = surface(Math.max(1, Math.round(img.width * f)), Math.max(1, Math.round(img.height * f)));
  const c = small.getContext('2d');
  const { width: w, height: h } = small;
  c.drawImage(img, 0, 0, w, h);
  const rgba = c.getImageData(0, 0, w, h).data;
  let top = h,
    bottom = -1,
    weight = 0,
    center = 0;
  for (let x = 0; x < w; x++) {
    let count = 0;
    for (let y = 0; y < h; y++)
      if (rgba[(y * w + x) * 4 + 3] > 48) {
        count++;
        top = Math.min(y, top);
        bottom = Math.max(y, bottom);
      }
    center += x * count ** 2;
    weight += count ** 2;
  }
  if (!weight) throw Error('图片完全透明，请换一张图');
  const factor = Math.min(202 / (bottom - top + 1), 400 / w);
  return { ox: (center / weight) * factor, oy: (bottom + 1) * factor, w: w * factor, h: h * factor };
}
export async function makeSprite(source, side, token = false) {
  if (!source) return null;
  if (isWebm(source)) {
    const video = await openWebmVideo(source);
    const w = 200 * video.videoWidth / video.videoHeight;
    return { sprite: video, video, ox: w / 2, oy: 200, w, h: 200 };
  }
  const builtIn = source.startsWith('sample:');
  const src = builtIn
    ? 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(figureSource(side, Number(source.slice(7))))
    : source;
  const gif = isActionGif(src) ? (await loadActionGif(src)).create() : null;
  const img = gif?.canvas ?? new Image();
  if (!gif) {
    img.src = src;
    await img.decode();
  }
  if (token || gif) {
    const w = (200 * img.width) / img.height;
    return { sprite: img, gif, ox: w / 2, oy: 200, w, h: 200 };
  }
  const m = builtIn ? { ox: 305, oy: (375 * 610) / 900, w: 610, h: (480 * 610) / 900 } : measureSprite(img);
  const f = Math.min(1, 1350 / Math.max(img.width, img.height));
  const sprite = surface(Math.max(1, Math.round(img.width * f)), Math.max(1, Math.round(img.height * f)));
  sprite.getContext('2d').drawImage(img, 0, 0, sprite.width, sprite.height);
  return { ...m, sprite };
}

export function paintFigure(g, set, key, face = 1, elapsed = 0, unit = 1, exact = false) {
  const entry = set[exact ? key : selectSlot(set, key)];
  if (!entry?.image) return;
  const { sprite, ox, oy, w, h } = entry.image;
  entry.image.gif?.seek(elapsed, entry.speed);
  // 离线试播的时间轴可以暂停、倒拖；面板内由选中的播放器独立预览。
  const video = entry.image.video;
  if (video && !exact && video.paused && !video.seeking) {
    const time = Math.min(video.duration - 0.001, Math.max(0, elapsed * entry.speed / 1000));
    if (Math.abs(video.currentTime - time) > 0.015) video.currentTime = time;
  }
  g.save();
  g.scale(face, 1);
  g.translate(entry.x * unit, entry.y * unit);
  const z = entry.scale / 100;
  g.scale(entry.flip ? -z : z, z);
  g.drawImage(sprite, -ox, -oy, w, h);
  g.restore();
}

// 一个文件只描述一名 Token 的动作，内置示例使用短标识，外部立绘嵌入原始数据。
export const serializeSet = (set) => ({ version: 2, actions: set.map(({ image, ...slot }) => slot) });
export async function decodeSet(set, side, token = false) {
  const rows = [];
  try {
    for (const slot of set) rows.push({ ...slot, image: await makeSprite(slot.source, side, token) });
    return rows;
  } catch (error) {
    for (const row of rows) unloadVideo(row.image?.video);
    throw error;
  }
}
const storeName = 'limbus-clash-motion-poses';
let database;
export async function storedSets(put) {
  if (!database)
    database = await new Promise((resolve, reject) => {
      const request = indexedDB.open(storeName, 1);
      request.onupgradeneeded = () => request.result.createObjectStore('poses');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  return new Promise((resolve, reject) => {
    const tx = database.transaction('poses', put ? 'readwrite' : 'readonly');
    const store = tx.objectStore('poses');
    const r = put ? store.put(put, 'actors') : store.get('actors');
    tx.oncomplete = () => resolve(r.result);
    tx.onabort = () => reject(tx.error);
  });
}
export async function restoreFigures() {
  let saved;
  try {
    saved = await storedSets();
  } catch {}
  return Promise.all(
    [0, 1].map(async (i) => {
      if (saved?.[i])
        try {
          return await decodeSet(readSet(saved[i]), i);
        } catch {}
      return decodeSet(sampleSet(), i);
    }),
  );
}
