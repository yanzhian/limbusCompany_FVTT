import { isActionGif, loadActionGif } from "./action-gif.mjs";

export const isBuffVideo = (src) => /^data:video\/webm;|\.webm(?:[?#]|$)/i.test(src);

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
    if (!isBuffSource(source)) fail("请选择 WebM 或 GIF");
    if (![scale, x, y, speed].every(Number.isFinite) || scale < 10 || scale > 350 ||
        Math.abs(x) > 300 || Math.abs(y) > 300 || speed < 0.1 || speed > 4 ||
        typeof flip !== "boolean" || typeof behind !== "boolean") fail("位置、图层或速度无效");
    return { source, buff: buff.trim(), stacks, behind, scale, x, y, flip, speed };
  });
}

export function releaseBuffMedia(media) {
  const video = media?.video;
  if (!video) return;
  video.pause();
  video.removeAttribute("src");
  video.load();
}

// 预览与场景共用原始透明素材。每个实例独立播放，改速度和卸载不会影响其他 Token。
export async function loadBuffMedia(src, signal) {
  if (isActionGif(src)) {
    const gif = (await loadActionGif(src, signal)).create();
    return { sprite: gif.canvas, gif, w: 200 * gif.canvas.width / gif.canvas.height, h: 200 };
  }
  if (!isBuffVideo(src)) throw Error("请选择 WebM 或 GIF 特效");
  const video = document.createElement("video");
  video.muted = video.loop = video.playsInline = true;
  video.crossOrigin = "anonymous";
  video.preload = "auto";
  await new Promise((resolve, reject) => {
    const finish = (error) => {
      clearTimeout(timeout);
      signal?.removeEventListener("abort", abort);
      video.onloadeddata = video.onerror = null;
      if (error) {
        releaseBuffMedia({ video });
        reject(error);
      } else resolve();
    };
    const abort = () => finish(new DOMException("取消加载", "AbortError"));
    const timeout = setTimeout(() => finish(Error("WebM 加载超时")), 20000);
    if (signal?.aborted) return abort();
    signal?.addEventListener("abort", abort, { once: true });
    video.onloadeddata = () => finish();
    video.onerror = () => finish(Error("无法读取 WebM，请检查路径和视频编码"));
    video.src = src;
  });
  return { sprite: video, video, w: 200 * video.videoWidth / video.videoHeight, h: 200 };
}
