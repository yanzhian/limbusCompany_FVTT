import { webmFrameTimes } from "./webm-frames.mjs";
import { isActionGif, loadActionGif } from "./action-gif.mjs";

export const isWebm = (src) => /^data:video\/webm;|\.webm(?:[?#]|$)/i.test(src);

export const isBuffVideo = isWebm;

export function isBuffSource(source) {
  if (typeof source !== "string") return false;
  if (source.startsWith("data:")) return /^data:(?:video\/webm|image\/gif);base64,[a-zA-Z0-9+/]+=*$/.test(source);
  return /^(?:https?:\/\/[^/?#]+\/|(?!\/\/))[^:?#]*\.(?:gif|webm)(?:[?#].*)?$/i.test(source);
}

// 特效使用独立轨道，旧配置的固定动作与攻击序号不变。
export function readBuffEffects(rows = []) {
  if (!Array.isArray(rows)) throw Error("BUFF 特效列表无效");
  return rows.map((row, i) => {
    const { source, buff, stacks, behind = true, scale = 100, x = 0, y = 0, flip = false, speed = 1 } = row ?? {};
    const fail = (msg) => { throw Error("BUFF 特效 " + (i + 1) + " " + msg); };
    if (typeof buff !== "string" || !buff.trim()) fail("请选择或输入 BUFF");
    if (!Number.isSafeInteger(stacks) || stacks < 1) fail("层数必须是正整数");
    const { loopFrame = 1 } = row;
    if (!Number.isSafeInteger(loopFrame) || loopFrame < 1) fail("循环起始帧必须是正整数");
    if (!isBuffSource(source)) fail("请选择 WebM 或 GIF");
    if (![scale, x, y, speed].every(Number.isFinite) || scale < 10 || scale > 350 ||
        Math.abs(x) > 300 || Math.abs(y) > 300 || speed < 0.1 || speed > 4 ||
        typeof flip !== "boolean" || typeof behind !== "boolean") fail("位置、图层或速度无效");
    return { source, buff: buff.trim(), stacks, behind, scale, x, y, flip, speed, ...(loopFrame > 1 ? { loopFrame } : {}) };
  });
}

export function unloadVideo(video) {
  if (!video) return;
  video.onended = video.onseeked = video.onloadedmetadata = null;
  video.pause();
  video.removeAttribute("src");
  video.load();
}

// 帧号从 1 开始。仅自定义起点预备第二个播放器，共用同一个 Blob。
// 解码从上一个关键帧开始，提前定位可避免播完后才寻址导致的停顿。
export function setBuffLoop(media, frame = 1) {
  const { video, times } = media;
  if (!video) return;
  const index = Math.min(frame, times?.length ?? 1) - 1;
  video.loop = index <= 0;
  video.onended = null;
  // 选择末帧时直接停留在该帧。
  if (video.loop || index === times.length - 1) {
    unloadVideo(media.next);
    media.next = null;
    return;
  }
  const start = times[index] / 1000;
  function prepare(next) {
    if (next.readyState < 1) {
      next.onloadedmetadata = () => prepare(next);
      return;
    }
    next.onloadedmetadata = null;
    if (next.currentTime !== start) next.currentTime = start;
  }
  function repeat() {
    const current = media.video, next = media.next;
    if (this !== current || !next) return;
    current.onended = null;
    next.onended = repeat;
    next.playbackRate = current.playbackRate;
    media.video = media.sprite = next;
    media.next = current;
    next.play().catch(error => {
      if (error.name !== "AbortError") console.warn("BUFF 特效循环播放失败", error);
    });
    media.onSwap?.();
    prepare(current);
  }
  if (!media.next) {
    const next = media.next = document.createElement("video");
    next.muted = next.playsInline = true;
    next.preload = "auto";
    next.src = video.src;
  }
  prepare(media.next);
  video.onended = repeat;
}

export function releaseBuffMedia(media) {
  if (!media?.video) return;
  media.onSwap = null;
  unloadVideo(media.video);
  unloadVideo(media.next);
  if (media.objectURL) URL.revokeObjectURL(media.objectURL);
}

// 预览与场景共用原始透明素材。每个实例独立播放，改速度和卸载不会影响其他 Token。
export async function loadBuffMedia(src, signal, indexFrames = false) {
  if (isActionGif(src)) {
    const gif = (await loadActionGif(src, signal)).create();
    return { sprite: gif.canvas, gif, times: gif.times, w: 200 * gif.canvas.width / gif.canvas.height, h: 200 };
  }
  if (!isWebm(src)) throw Error("请选择 WebM 或 GIF 特效");
  // 仅在编辑或自定义循环时索引 WebM，播放器复用同一次下载的内容。
  let times, url = src;
  if (indexFrames) {
    try {
      const response = await fetch(src, { signal });
      if (!response.ok) throw Error("无法读取 WebM");
      const data = await response.arrayBuffer();
      signal?.throwIfAborted();
      url = URL.createObjectURL(new Blob([data], { type: "video/webm" }));
      times = webmFrameTimes(data);
    } catch (error) {
      if (signal?.aborted) throw error;
      console.warn("无法读取特效帧时间，将从头循环", error);
    }
  }
  const objectURL = url === src ? null : url;
  try {
    const video = await openWebmVideo(url, signal, true);
    return { sprite: video, video, times, objectURL, w: 200 * video.videoWidth / video.videoHeight, h: 200 };
  } catch (err) {
    if (objectURL) URL.revokeObjectURL(objectURL);
    throw err;
  }
}

// 技能与 BUFF 共用解码、超时和清理逻辑，各自决定是否循环。
export async function openWebmVideo(url, signal, loop = false) {
  const video = document.createElement("video");
  video.muted = video.playsInline = true;
  video.loop = loop;
  video.crossOrigin = "anonymous";
  video.preload = "auto";
  await new Promise((resolve, reject) => {
    const finish = (error) => {
      clearTimeout(timeout);
      signal?.removeEventListener("abort", abort);
      video.onloadeddata = video.onerror = null;
      if (error) {
        unloadVideo(video);
        reject(error);
      } else resolve();
    };
    const abort = () => finish(new DOMException("取消加载", "AbortError"));
    const timeout = setTimeout(() => finish(Error("WebM 加载超时")), 20000);
    if (signal?.aborted) return abort();
    signal?.addEventListener("abort", abort, { once: true });
    video.onloadeddata = () => finish();
    video.onerror = () => finish(Error("无法读取 WebM，请检查路径和视频编码"));
    video.src = url;
  });
  if (!loop && (!video.videoWidth || !video.videoHeight || !Number.isFinite(video.duration) || video.duration <= 0)) {
    unloadVideo(video);
    throw Error("无法读取 WebM 画面或时长");
  }
  return video;
}
