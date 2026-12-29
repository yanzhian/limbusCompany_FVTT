import { figureSource } from "../../tools/knockback-preview/figures.mjs";
import { unloadVideo } from "../helpers/buff-media.mjs";
import { webmFrameTimes } from "../helpers/webm-frames.mjs";
import { checkVideoPath, drawSkillVideo, openSkillVideo, TARGET_SIZE } from "../helpers/vfx/skill-video.mjs";

const layout = `
  <div class="lc-item-ui">
    <div class="sv-head">
      <strong>技能特效</strong><span class="vfx-format video">WebM</span>
      <span class="sv-name"></span><button class="sv-close" aria-label="关闭">×</button>
    </div>
    <div class="sv-body">
      <div class="sv-stage">
        <div class="sv-scene">
          <canvas width="960" height="540"></canvas>
          <span class="sv-info"></span>
          <span class="sv-hint">拖动定位　滚轮缩放</span>
        </div>
        <div class="sv-track">
          <input class="sv-scrub" type="range" min="1" step="1" aria-label="预览帧">
          <i></i>
        </div>
        <div class="sv-transport">
          <button class="sv-start">从头试播</button>
          <button class="sv-play">播放</button>
          <button class="sv-prev" title="上一帧" aria-label="上一帧">‹</button>
          <button class="sv-next" title="下一帧" aria-label="下一帧">›</button>
          <span class="sv-frame"></span>
          <button class="sv-mark">设为命中帧</button>
        </div>
      </div>
      <div class="sv-tools">
        <div class="sv-title">命中位置 <button class="sv-center">居中</button></div>
        <div class="sv-pos">
          <label>X <input type="number" data-key="x" min="-500" max="500" step="1"> %</label>
          <label>Y <input type="number" data-key="y" min="-500" max="500" step="1"> %</label>
        </div>
        <small>以目标宽度为 100%，向右、向下为正</small>
        <label>大小 <input type="number" data-key="scale" min="10" max="800" step="1"> %</label>
        <input type="range" data-key="scale" min="10" max="800" step="1" aria-label="大小">
        <label>速度 <input type="number" data-key="speed" min="0.25" max="4" step="0.05"> ×</label>
        <input type="range" data-key="speed" min="0.25" max="4" step="0.05" aria-label="速度">
        <div class="sv-hit">
          <div class="sv-title">命中帧 <button class="sv-jump">定位</button></div>
          <strong></strong><small></small>
          <small>拖动时间轴，选好画面后点「设为命中帧」。蓝色菱形标记命中时刻。</small>
        </div>
      </div>
    </div>
    <div class="sv-footer">
      <label><input type="checkbox" checked> 显示目标</label>
      <span class="sv-message" role="status"></span>
      <button class="sv-cancel">取消</button>
      <button class="sv-save main-action">保存特效</button>
    </div>
  </div>`;

// 素材在编辑时只读一次。上传和写卡均由保存按钮触发。
export async function editSkillVideo(source, row, save) {
  let blob = source;
  if (typeof source === "string") {
    checkVideoPath(source);
    const response = await fetch(source, { signal: AbortSignal.timeout(20000) });
    if (!response.ok) throw Error("无法读取服务器视频");
    blob = await response.blob();
  }
  const times = webmFrameTimes(await blob.arrayBuffer());
  const url = URL.createObjectURL(blob);
  let video;
  const dialog = document.createElement("dialog");
  dialog.className = "lc-skill-video";
  dialog.setAttribute("aria-label", "调整技能特效");
  try {
    video = await openSkillVideo(url);
    dialog.innerHTML = layout;
    dialog.querySelector(".sv-name").textContent = row.name;
    if (typeof source !== "string") dialog.querySelector(".sv-save").textContent = "上传并保存";
    document.body.append(dialog);
    dialog.showModal();
    await setup(dialog, video, times, row.webm, save);
  } finally {
    dialog.remove();
    unloadVideo(video);
    URL.revokeObjectURL(url);
  }
}

function setup(dialog, video, times, initial, save) {
  const $ = selector => dialog.querySelector(selector);
  const cv = $("canvas"), ctx = cv.getContext("2d");
  const scrub = $(".sv-scrub"), toggle = $(".sv-play"), message = $(".sv-message");
  const target = new Image();
  const show = $("input[type=checkbox]");
  const options = { x: 0, y: 0, scale: 200, speed: 1, ...initial };
  const frameAt = ms => Math.max(0, times.findLastIndex(t => t <= ms + 0.01));
  let hit = frameAt(initial?.hitMs ?? 180);
  let frame = hit, raf = 0;
  const render = () => {
    ctx.setTransform(1, 0, 0, 1, cv.width / 2, cv.height / 2);
    ctx.clearRect(-480, -270, 960, 540);
    if (show.checked) {
      ctx.beginPath();
      ctx.arc(0, 0, TARGET_SIZE / 2, 0, 2 * Math.PI);
      ctx.fillStyle = "#19130ea0";
      ctx.fill();
      ctx.strokeStyle = "#e1c2849e";
      ctx.lineWidth = 1.5;
      ctx.stroke();
      if (target.naturalWidth) ctx.drawImage(target, -270, -149, 540, 288);
    }
    drawSkillVideo(ctx, video, options);
    // 十字是目标中心，不能随鼠标拖动。
    ctx.fillStyle = "#95ecff";
    ctx.fillRect(-10, -1, 20, 2);
    ctx.fillRect(-1, -10, 2, 20);
    scrub.value = frame + 1;
    $(".sv-frame").textContent = (frame + 1) + " / " + times.length + " 帧";
  };
  function refreshHit() {
    $(".sv-hit strong").textContent = "第 " + (hit + 1) + " 帧";
    $(".sv-hit small").textContent = "命中 " + Math.round(times[hit] / options.speed) + " ms　全长 " +
      (video.duration / options.speed).toFixed(2) + " s";
    $(".sv-track i").style.left = 100 * hit / Math.max(1, times.length - 1) + "%";
  }
  function seek(index) {
    video.pause();
    frame = Math.min(times.length - 1, Math.max(0, index));
    // 定位到这一帧的区间内部，避免落到前一帧。命中时间仍取帧首。
    video.currentTime = (times[frame] + (times[frame + 1] ?? video.duration * 1000)) / 2000;
    render();
  }
  function tick() {
    if (video.paused || !dialog.open) return;
    frame = frameAt(video.currentTime * 1000);
    render();
    raf = requestAnimationFrame(tick);
  }
  target.onload = show.onchange = video.onseeked = render;
  target.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(figureSource(1, 0));
  video.onplay = () => {
    toggle.textContent = "暂停";
    cancelAnimationFrame(raf);
    tick();
  };
  video.onpause = () => { toggle.textContent = "播放"; };
  video.onended = () => seek(hit);
  function play(fromStart) {
    if (fromStart || frame === times.length - 1) video.currentTime = 0;
    video.play().catch(err => { if (err.name !== "AbortError") message.textContent = err.message; });
  }
  $(".sv-start").onclick = () => play(true);
  toggle.onclick = () => video.paused ? play(false) : video.pause();
  scrub.max = times.length;
  scrub.oninput = () => seek(scrub.valueAsNumber - 1);
  $(".sv-prev").onclick = () => seek(frame - 1);
  $(".sv-next").onclick = () => seek(frame + 1);
  $(".sv-mark").onclick = () => { hit = frame; seek(hit); refreshHit(); };
  $(".sv-jump").onclick = () => seek(hit);
  $(".sv-info").textContent = video.videoWidth + " × " + video.videoHeight + "　" + times.length + " 帧";

  const fields = [...dialog.querySelectorAll("[data-key]")];
  function update(values, active) {
    Object.assign(options, values);
    for (const field of fields) if (field !== active) field.value = options[field.dataset.key];
    video.playbackRate = options.speed;
    refreshHit();
    render();
  }
  for (const input of fields) {
    input.oninput = () => {
      if (input.validity.valid && Number.isFinite(input.valueAsNumber)) {
        update({ [input.dataset.key]: input.valueAsNumber }, input);
      }
    };
    input.onchange = () => update({});
  }
  const clamp = n => Math.max(-500, Math.min(500, Math.round(n)));
  let drag;
  cv.onpointerdown = event => {
    if (event.button !== 0) return;
    cv.setPointerCapture(event.pointerId);
    drag = { x: event.clientX, y: event.clientY, ox: options.x, oy: options.y };
  };
  cv.onlostpointercapture = () => { drag = null; };
  cv.onpointermove = event => {
    if (!drag || !cv.hasPointerCapture(event.pointerId)) return;
    const factor = cv.width / cv.getBoundingClientRect().width * 100 / TARGET_SIZE;
    update({ x: clamp(drag.ox + (event.clientX - drag.x) * factor),
             y: clamp(drag.oy + (event.clientY - drag.y) * factor) });
  };
  cv.onwheel = event => {
    event.preventDefault();
    update({ scale: Math.min(800, Math.max(10, options.scale - 5 * Math.sign(event.deltaY))) });
  };
  $(".sv-center").onclick = () => update({ x: 0, y: 0 });
  $(".sv-close").onclick = $(".sv-cancel").onclick = () => dialog.close();
  dialog.onkeydown = event => event.stopPropagation();
  dialog.oncancel = event => { if (dialog.inert) event.preventDefault(); };
  $(".sv-save").onclick = async () => {
    video.pause();
    dialog.inert = true;
    message.textContent = "正在保存…";
    try {
      await save({ ...options, hitMs: times[hit] });
      dialog.close();
    } catch (err) {
      message.textContent = err.message;
      dialog.inert = false;
    }
  };
  update({});
  seek(hit);
  return new Promise(resolve => {
    dialog.onclose = () => {
      cancelAnimationFrame(raf);
      resolve();
    };
  });
}
