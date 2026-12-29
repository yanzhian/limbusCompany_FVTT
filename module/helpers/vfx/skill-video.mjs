import { openWebmVideo, unloadVideo } from "../buff-media.mjs";

// 视频中心相对命中点的偏移和视频高度均以目标直径为 100%。
export const TARGET_SIZE = 160;

export function checkVideoPath(src) {
  if (typeof src !== "string" || !/^(?:https?:\/\/[^/?#]+\/|(?!\/\/))[^:?#]+\.webm(?:[?#].*)?$/i.test(src)) {
    throw Error("请选择服务器上的 WebM 文件");
  }
}

export async function openSkillVideo(url, signal) {
  const video = await openWebmVideo(url, signal);
  if (!video.videoWidth || !Number.isFinite(video.duration) || video.duration <= 0) {
    unloadVideo(video);
    throw Error("无法读取 WebM 画面或时长");
  }
  return video;
}

export function drawSkillVideo(ctx, video, { x, y, scale }) {
  if (video.readyState < 2 || !video.videoHeight) return;
  const unit = TARGET_SIZE / 100;
  const h = scale * unit, w = h * video.videoWidth / video.videoHeight;
  ctx.drawImage(video, x * unit - w / 2, y * unit - h / 2, w, h);
}

// 保存素材原始时间轴上的毫秒数，不依赖固定帧率。实战无需重复下载、解析帧表。
export async function loadVideoEffect(settings) {
  const { src, hitMs, speed } = settings;
  checkVideoPath(src);
  const video = await openSkillVideo(src, AbortSignal.timeout(5000));
  const duration = video.duration * 1000 / speed;
  const hit = Math.min(duration, hitMs / speed);
  return {
    hit, duration, size: TARGET_SIZE, video,
    play(rate = 1) {
      video.playbackRate = speed * rate;
      return video.play();
    },
    render(ctx) { drawSkillVideo(ctx, video, settings); },
    dispose() { unloadVideo(video); },
  };
}
