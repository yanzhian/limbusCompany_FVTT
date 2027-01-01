import { onViewedLevel } from "./scene-level.mjs";
import { resolveBuffMeta } from "./buff-display.mjs";
import { loadBuffMedia, releaseBuffMedia, setBuffLoop } from "./buff-media.mjs";
import { gifSpeed } from "./action-gif.mjs";

// 按本回合实际层数判断，不把下回合预存层数、强度或同名的其他 Token 加进来。
function stackIndex(buffs) {
  const counts = new Map();
  for (const buff of buffs ?? []) {
    if (!buff || buff.whenAdded === "下回合") continue;
    const { type, label } = resolveBuffMeta(buff);
    const stacks = Number(buff.stacks) || 0;
    for (const key of [type, label]) {
      if (key && stacks > (counts.get(key) ?? 0)) counts.set(key, stacks);
    }
  }
  return counts;
}

function countFor(counts, key) {
  if (!key || !counts.size) return 0;
  return counts.get(key) ?? counts.get(resolveBuffMeta({ type: key }).type) ?? 0;
}

export function currentBuffStacks(buffs, key) {
  return countFor(stackIndex(buffs), key);
}

const layers = new Map();

function visible(token) {
  return !token.destroyed && onViewedLevel(token) && token.visible !== false && token.mesh && !token.mesh.destroyed &&
    token.mesh.visible !== false;
}

function dispose(entry) {
  if (entry.controller.signal.aborted) return;
  entry.controller.abort();
  if (entry.raf != null) cancelAnimationFrame(entry.raf);
  if (entry.sprite && !entry.sprite.destroyed) {
    entry.sprite.parent?.removeChild(entry.sprite);
    entry.sprite.destroy({ texture: false, baseTexture: false });
  }
  entry.texture?.destroy(true);
  entry.spareTexture?.destroy(true);
  releaseBuffMedia(entry.media);
  entry.sprite = entry.texture = entry.spareTexture = entry.media = null;
}

export function clearBuffEffects(token) {
  const map = layers.get(token);
  if (!map) return;
  layers.delete(token);
  for (const entry of map.values()) dispose(entry);
}

export function clearAllBuffEffects() {
  for (const token of layers.keys()) clearBuffEffects(token);
}

// 位置以 Token 中心为原点。特效与角色贴图分别绘制，动作替换 mesh 时仍能跟随。
export function placeBuffEffects(token, x, y) {
  const map = layers.get(token);
  if (!map) return;
  const mesh = token.mesh;
  for (const entry of map.values()) {
    const { sprite, row, media } = entry;
    entry.position[0] = x;
    entry.position[1] = y;
    if (!sprite || sprite.destroyed) continue;
    const height = token.h * (Math.abs(token.document.texture?.scaleY) || 1) * (row.scale ?? 100) / 100;
    const scale = height / (media.video?.videoHeight ?? media.sprite.height);
    sprite.scale.set(row.flip ? -scale : scale, scale);
    sprite.position.set(x + token.w * (row.x ?? 0) / 100, y + token.h * (row.y ?? 0) / 100);
    sprite.alpha = mesh.alpha;
    sprite.visible = visible(token);
    const sort = (mesh.sort ?? token.document.sort ?? 0) + (row.behind === false ? 0.25 : -0.25);
    const elevation = token.document.elevation ?? 0;
    const layer = mesh.sortLayer ?? 700;
    if (sprite.sort !== sort || sprite.elevation !== elevation || sprite.sortLayer !== layer) {
      sprite.sortLayer = layer;
      sprite.sort = sort;
      sprite.elevation = elevation;
      canvas.primary.sortDirty = true;
    }
  }
}

async function start(token, entry) {
  const { controller } = entry;
  try {
    const media = await loadBuffMedia(entry.row.src, controller.signal, entry.row.loopFrame > 1);
    if (controller.signal.aborted) return releaseBuffMedia(media);
    entry.media = media;
    if (media.video) {
      setBuffLoop(media, entry.row.loopFrame);
      media.video.playbackRate = gifSpeed(entry.row.speed);
      await media.video.play();
      if (controller.signal.aborted) return;
    }
    if (!globalThis.canvas?.ready || !visible(token)) return clearBuffEffects(token);
    const tex = entry.texture = PIXI.Texture.from(media.sprite);
    const sprite = entry.sprite = new PIXI.Sprite(tex);
    sprite.anchor.set(0.5, 0.5);
    sprite.eventMode = "none";
    canvas.primary.addChild(sprite);
    placeBuffEffects(token, ...entry.position);
    if (media.video) {
      media.onSwap = () => {
        if (controller.signal.aborted || sprite.destroyed) return;
        const next = entry.spareTexture ?? PIXI.Texture.from(media.video);
        entry.spareTexture = entry.texture;
        sprite.texture = entry.texture = next;
      };
    }
    if (media.gif) {
      const since = performance.now();
      function tick(now) {
        if (controller.signal.aborted || sprite.destroyed) return;
        if (media.gif.seek(now - since, entry.row.speed, entry.row.loopFrame)) (tex.source ?? tex.baseTexture).update();
        entry.raf = requestAnimationFrame(tick);
      }
      entry.raf = requestAnimationFrame(tick);
    }
  } catch (error) {
    if (controller.signal.aborted) return;
    dispose(entry);
    console.warn("Token BUFF 特效加载失败", entry.row.src, error);
  }
}

// 仅在跨过门槛、更换素材或修改循环范围时创建/释放播放器。普通刷新、移动与层数继续增加不重播。
export function syncBuffEffects(token, rows, x, y) {
  if (!Array.isArray(rows) || !rows.length || !visible(token) || !globalThis.canvas?.primary)
    return clearBuffEffects(token);
  const counts = stackIndex(token.actor?.system?.buffs);
  if (!counts.size) return clearBuffEffects(token);
  const map = layers.get(token) ?? new Map();
  const wanted = new Set();
  for (const [index, row] of rows.entries()) {
    if (!row?.src || !row.buff || !Number.isSafeInteger(row.stacks) || row.stacks < 1 ||
        countFor(counts, row.buff) < row.stacks) continue;
    wanted.add(index);
    let entry = map.get(index);
    if (!entry || entry.row.src !== row.src || (entry.row.loopFrame ?? 1) !== (row.loopFrame ?? 1)) {
      if (entry) dispose(entry);
      entry = { row, controller: new AbortController(), position: [x, y] };
      map.set(index, entry);
      layers.set(token, map);
      void start(token, entry);
    } else {
      entry.row = row;
      if (entry.media?.video && entry.media.video.playbackRate !== gifSpeed(row.speed))
        entry.media.video.playbackRate = gifSpeed(row.speed);
    }
  }
  for (const [index, entry] of map) {
    if (wanted.has(index)) continue;
    dispose(entry);
    map.delete(index);
  }
  if (!map.size) layers.delete(token);
  else placeBuffEffects(token, x, y);
}
