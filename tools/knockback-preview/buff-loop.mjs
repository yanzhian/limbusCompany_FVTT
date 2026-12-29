import { setBuffLoop } from '../../module/helpers/buff-media.mjs';

// 只在调整起点时暂停预览。末帧副本只留在编辑器，不写入 Token。
export function setupBuffLoop({ by, row, signal, pause, play, redraw }) {
  const { gif, times } = row.image;
  if (!times?.length) return null;
  const duration = gif?.duration ?? row.image.video.duration * 1000;
  const count = times.length;
  const slider = by('loop-frame'), number = by('loop-number'), ghost = by('loop-ghost');
  const note = by('loop-note');
  const state = { inspecting: false, overlay: null };
  let reference, capturing = false, overlay = true;
  by('loop-tools').hidden = false;
  by('loop-total').textContent = '/ ' + count;
  slider.max = number.max = count;
  const clamp = (value) => Math.max(1, Math.min(count, Math.round(value) || 1));
  function sync() {
    row.loopFrame = clamp(row.loopFrame);
    slider.value = number.value = row.loopFrame;
    const time = (times[row.loopFrame - 1] / 1000).toFixed(3) + ' 秒';
    slider.setAttribute('aria-valuetext', '第 ' + row.loopFrame + ' 帧，' + time);
    slider.title = time;
    ghost.setAttribute('aria-pressed', state.inspecting && overlay);
    note.hidden = !state.inspecting;
    note.textContent = '起点 ' + time + (overlay ? '　青色 · 末帧 ' + count : '');
    state.overlay = state.inspecting && overlay ? reference : null;
  }
  function still(index, done) {
    if (gif) {
      gif.seek(times[index], 1);
      done();
      return;
    }
    // 定位到帧区间内部，避免在时间戳边界上取到上一帧。
    const { video } = row.image;
    const at = (times[index] + (times[index + 1] ?? duration)) / 2000;
    video.onseeked = () => {
      if (video.seeking) return;
      video.onseeked = null;
      if (!signal.aborted && state.inspecting) done();
    };
    video.currentTime = at;
  }
  function inspect() {
    if (!state.inspecting) {
      state.inspecting = true;
      pause();
      if (row.image.video) row.image.video.onended = null;
    }
    sync();
    if (capturing) return;
    if (overlay && !reference) {
      capturing = true;
      still(count - 1, () => {
        const { video, sprite } = row.image;
        reference = document.createElement('canvas');
        reference.width = video?.videoWidth ?? sprite.width;
        reference.height = video?.videoHeight ?? sprite.height;
        const ctx = reference.getContext('2d');
        ctx.drawImage(sprite, 0, 0);
        ctx.globalCompositeOperation = 'source-in';
        ctx.fillStyle = '#5eeaff';
        ctx.fillRect(0, 0, reference.width, reference.height);
        capturing = false;
        inspect();
      });
    } else still(row.loopFrame - 1, redraw);
  }
  function resume(seam) {
    if (row.image.video) row.image.video.onseeked = null;
    state.inspecting = capturing = false;
    sync();
    setBuffLoop(row.image, row.loopFrame);
    // 即使循环区很短，也保留一小段片尾供检查衔接。
    play(seam ? Math.max(0, duration - row.speed * 600) : 0);
  }
  slider.addEventListener('input', () => {
    row.loopFrame = slider.valueAsNumber;
    inspect();
  }, { signal });
  number.addEventListener('input', () => {
    if (!number.validity.valid || !number.value) return;
    row.loopFrame = number.valueAsNumber;
    inspect();
  }, { signal });
  number.addEventListener('change', () => {
    row.loopFrame = clamp(number.valueAsNumber);
    inspect();
  }, { signal });
  ghost.addEventListener('click', () => {
    overlay = !state.inspecting || !overlay;
    inspect();
  }, { signal });
  by('loop-test').addEventListener('click', () => resume(true), { signal });
  by('loop-restart').addEventListener('click', () => resume(false), { signal });
  sync();
  setBuffLoop(row.image, row.loopFrame);
  return state;
}
