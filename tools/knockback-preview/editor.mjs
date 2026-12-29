import { setupBuffLoop } from './buff-loop.mjs';
import { isWebm, unloadVideo, isBuffSource, loadBuffMedia, releaseBuffMedia, readBuffEffects } from '../../module/helpers/buff-media.mjs';
import { baseSlot, actionName, sampleSet, readSet } from './actions.mjs';
import { paintFigure, serializeSet, storedSets, decodeSet } from './library.mjs';

function imageData(file, effect = false, allowVideo = false) {
  if (effect) {
    const type = /\.webm$/i.test(file.name) ? 'video/webm' : /\.gif$/i.test(file.name) ? 'image/gif' : '';
    if (!type) throw Error('请选择 WebM 或 GIF 特效');
    if (file.type !== type) file = file.slice(0, file.size, type);
  } else if (/\.webm$/i.test(file.name)) {
    if (!allowVideo) throw Error('WebM 动作请放入「命中」或「攻击」槽位');
    if (file.type !== 'video/webm') file = file.slice(0, file.size, 'video/webm');
  } else if (!['image/webp', 'image/png', 'image/jpeg', 'image/gif'].includes(file.type))
    throw Error('请选择 GIF、PNG、WebP 或 JPEG 立绘');
  return new Promise((resolve, reject) => {
    const input = new FileReader();
    input.onload = () => resolve(input.result);
    input.onerror = () => reject(Error('无法读取图片'));
    input.readAsDataURL(file);
  });
}

export function setupEditor(stage, player, host) {
  const unit = host?.unit ?? 1;
  const box = host?.box ?? document.getElementById('wardrobe');
  const by = (id) => box.querySelector('#' + id);
  const list = by('pose-list'),
    view = by('pose-preview'),
    ctx = view.getContext('2d');
  let side = 0,
    selected = 0,
    sets = [],
    compare = false,
    busy = false,
    drag,
    ratio = 1,
    resume = false;
  // 特效在列表末尾单独编号，绝不进入攻击轮换或批量立绘替换。
  let effects = [], preview, loop, hideIdle = false;
  const effectIndex = (index) => index - sets[side].length;
  const isEffect = (index = selected) => effectIndex(index) >= 0;
  const active = () => isEffect() ? effects[effectIndex(selected)] : sets[side][selected];
  const buffMeta = (key) => host.buffs.find((b) => b.key === key || b.label === key);
  const buffTitle = (key) => buffMeta(key)?.label || key || '未选择 BUFF';
  const newEffect = () => ({ ...baseSlot(), buff: '', stacks: 1, behind: true });
  const indicate = (msg, bad = false) => {
    by('pose-status').textContent = msg;
    by('pose-status').classList.toggle('alert', bad);
  };
  const snapValue = (n, lo = -300, hi = 300) => Math.max(lo, Math.min(hi, Math.round(n)));
  let started, raf, playingVideo;
  // 撤销仍需原始素材，替换或关闭后释放无引用的视频。
  const videos = new Set();
  function releaseUnused(closing = false) {
    const keep = new Set();
    if (!closing) for (const rows of sets) {
      for (const row of rows) if (row.image?.video) keep.add(row.image.video);
    }
    if (!host || !closing) for (const role of stage.art) {
      for (const row of role.set) if (row.image?.video) keep.add(row.image.video);
    }
    for (const video of keep) videos.add(video);
    for (const video of videos) {
      if (keep.has(video)) continue;
      unloadVideo(video);
      videos.delete(video);
    }
  }
  function animateGif() {
    if (!box.open || !active()?.image || loop?.inspecting) return;
    const { video, gif } = active().image;
    if (video || gif?.seek(performance.now() - started, active().speed, active().loopFrame)) showPose();
    raf = requestAnimationFrame(animateGif);
  }
  function speedLabel() {
    const { speed, image } = active();
    by('gif-tools').hidden = (!image?.gif && !image?.video) || (!!host && !selected);
    if (by('gif-tools').hidden) return;
    by('gif-tools').querySelector('label').textContent = image.video ? '播放速度' : 'GIF 帧速';
    by('gif-speed').value = speed;
    by('gif-rate').textContent = speed.toFixed(1) + '×';
    if (image.video) {
      image.video.playbackRate = speed;
      by('gif-info').textContent = 'WebM · ' + (image.video.duration / speed).toFixed(2) + ' 秒';
    } else by('gif-info').textContent = image.gif.count + ' 帧 · ' + Math.round(image.gif.duration / speed) + ' ms';
  }
  by('gif-speed').oninput = (e) => {
    const now = performance.now();
    started = now - ((now - started) * active().speed) / +e.target.value;
    active().speed = +e.target.value;
    speedLabel();
  };
  by('gif-reset').onclick = () => {
    by('gif-speed').value = 1;
    by('gif-speed').oninput({ target: by('gif-speed') });
  };
  function sync() {
    const e = active();
    by('pose-x').value = e.x;
    by('pose-y').value = e.y;
    by('pose-size').value = e.scale;
    by('scale-read').textContent = e.scale + '%';
    by('flip').setAttribute('aria-pressed', e.flip);
    by('ghost').setAttribute('aria-pressed', isEffect() ? !hideIdle : compare);
    for (const o of by('transform').querySelectorAll('input,button'))
      o.disabled = !e.source || (!!host && selected === 0);
  }
  function showPose() {
    if (!box.open) return;
    const w = view.clientWidth,
      h = view.clientHeight;
    if (!w || !h) return;
    const d = Math.min(2, window.devicePixelRatio || 1);
    if (view.width !== Math.round(w * d)) view.width = Math.round(w * d);
    if (view.height !== Math.round(h * d)) view.height = Math.round(h * d);
    ctx.resetTransform();
    ctx.clearRect(0, 0, view.width, view.height);
    const cx = w * 0.5,
      ground = h * 0.81;
    ratio = Math.min(w / 459, h / 298);
    ctx.setTransform(d, 0, 0, d, 0, 0);
    ctx.translate(cx, ground);
    ctx.scale(ratio, ratio);
    ctx.beginPath();
    for (let i = -25; i <= 25; i++) {
      ctx.moveTo(i * 25, -1000);
      ctx.lineTo(i * 25, 1000);
      ctx.moveTo(-1000, i * 25);
      ctx.lineTo(1000, i * 25);
    }
    ctx.lineWidth = 1 / ratio;
    ctx.strokeStyle = '#ddbb8d11';
    ctx.stroke();
    ctx.strokeStyle = '#d3a45961';
    ctx.setLineDash([4, 5]);
    ctx.beginPath();
    ctx.moveTo(0, -1000);
    ctx.lineTo(0, 1000);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = '#fdb3569f';
    ctx.fillRect(-800, 0, 1600, 1 / ratio / unit);
    ctx.save();
    ctx.fillStyle = '#0006';
    ctx.beginPath();
    ctx.ellipse(0, -1, 81, 7, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    const set = sets[side],
      face = side ? -1 : 1;
    if (isEffect()) {
      const { image, scale, x, y, flip, behind } = active();
      const layer = () => {
        if (!image) return;
        ctx.save();
        ctx.translate(x * unit, -100 + y * unit);
        ctx.scale((flip ? -1 : 1) * scale / 100, scale / 100);
        const draw = (source) => ctx.drawImage(source, -image.w / 2, -image.h / 2, image.w, image.h);
        draw(image.sprite);
        if (loop?.overlay) {
          ctx.globalAlpha = 0.52;
          draw(loop.overlay);
        }
        ctx.restore();
      };
      if (behind) layer();
      if (!hideIdle) {
        ctx.globalAlpha = loop?.inspecting ? 0.2 : 1;
        paintFigure(ctx, set, 0, face, performance.now() - started);
        ctx.globalAlpha = 1;
      }
      if (!behind) layer();
    } else {
      if (compare && selected !== 0) {
        ctx.globalAlpha = 0.27;
        paintFigure(ctx, set, 0, face);
        ctx.globalAlpha = 1;
      }
      if (active().source) paintFigure(ctx, set, selected, face, performance.now() - started, unit, true);
    }
    ctx.fillStyle = '#f8ca76';
    ctx.beginPath();
    ctx.moveTo(0, 1);
    ctx.lineTo(-5, 7);
    ctx.lineTo(5, 7);
    ctx.fill();
  }
  function thumb(canvas, key) {
    const c = canvas.getContext('2d');
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, canvas.width, canvas.height);
    if (!sets[side][key].source) {
      c.font = '34px sans-serif';
      c.fillStyle = '#96734b';
      c.fillText('＋', 44, 65);
      return;
    }
    c.translate(70, 94);
    c.scale(0.39, 0.39);
    paintFigure(c, sets[side], key, side ? -1 : 1, 0, unit, true);
  }
  function change() {
    sync();
    showPose();
    if (!isEffect()) thumb(list.children[selected].firstElementChild, selected);
  }
  function stopPreview() {
    cancelAnimationFrame(raf);
    if (playingVideo) {
      playingVideo.pause();
      playingVideo.loop = false;
      playingVideo = null;
    }
    preview?.abort();
    preview = loop = null;
    by('loop-tools').hidden = by('loop-note').hidden = true;
    for (const row of effects) {
      releaseBuffMedia(row.image);
      delete row.image;
    }
  }
  async function previewEffect(row, loaded) {
    const controller = preview = new AbortController();
    try {
      const media = loaded ?? await loadBuffMedia(row.source, controller.signal, true);
      if (controller.signal.aborted) return releaseBuffMedia(media);
      row.image = media;
      speedLabel();
      const pause = () => {
        cancelAnimationFrame(raf);
        media.video?.pause();
      };
      const play = (offset) => {
        cancelAnimationFrame(raf);
        started = performance.now() - offset / row.speed;
        if (media.video) {
          media.video.currentTime = offset / 1000;
          media.video.play().catch(error => {
            if (!controller.signal.aborted && error.name !== 'AbortError') indicate(error.message, true);
          });
        }
        raf = requestAnimationFrame(animateGif);
      };
      loop = setupBuffLoop({ by, row, signal: controller.signal, pause, play, redraw: showPose });
      if (!loop) indicate('无法读取帧时间，此素材将从头循环。', true);
      play(0);
    } catch (error) {
      if (!controller.signal.aborted) indicate(error.message, true);
    }
  }
  function effectLabel(btn, row) {
    const meta = buffMeta(row.buff);
    const mark = btn.querySelector('.effect-mark');
    mark.textContent = 'BUFF';
    if (meta?.icon) {
      const icon = new Image();
      icon.onerror = () => icon.replaceWith('BUFF');
      icon.src = meta.icon;
      mark.replaceChildren(icon);
    }
    btn.querySelector('b').textContent = buffTitle(row.buff);
    btn.querySelector('small').textContent = row.source ? '≥ ' + row.stacks + ' 层' : '待导入';
  }
  function effectStatus() {
    const row = active();
    const count = host.stacks(row.buff);
    const met = !!row.buff && count >= row.stacks;
    by('buff-state').textContent = !row.buff ? '特效预览' :
      '当前 ' + count + ' 层 · ' + (met ? '已达标' : '未达标，仅预览');
    by('buff-state').classList.toggle('ready', met);
    by('current-pose').textContent = 'BUFF 特效 ' + (effectIndex(selected) + 1);
    indicate(row.source
      ? '首次从头播放，之后回到起始帧。拖动滑杆可对照末帧，点「试播衔接」检查循环。'
      : '本回合达到门槛时循环播放，层数不足时隐藏。支持透明 WebM 和 GIF。');
  }
  function pick(index, loaded) {
    stopPreview();
    selected = index;
    started = performance.now();
    speedLabel();
    if (!isEffect() && active().image?.video) {
      const video = playingVideo = active().image.video;
      video.loop = true;
      video.currentTime = 0;
      video.play().catch(error => {
        if (video === playingVideo && error.name !== 'AbortError') indicate(error.message, true);
      });
    }
    if (active().image?.gif || playingVideo) raf = requestAnimationFrame(animateGif);
    if (host) by('local-image').disabled = by('replace-image').disabled = !index;
    Array.from(list.children).forEach((btn, i) => btn.setAttribute('aria-pressed', i === index));
    list.children[selected].scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const effect = isEffect();
    const attack = !effect && index >= 6;
    by('buff-tools').hidden = by('buff-state').hidden = !effect;
    const videoSlot = attack || index === 5;
    by('replace-image').textContent = effect ? '选择特效' : videoSlot ? '选择素材' : '选择图片';
    by('image-one').accept = effect ? '.webm,video/webm,image/gif' :
      'image/png,image/webp,image/jpeg,image/gif' + (videoSlot ? ',.webm,video/webm' : '');
    by('empty-pose').textContent = effect ? '拖入 WebM 或 GIF 特效' :
      videoSlot ? '拖入 WebM、GIF 或静态立绘' : '拖入立绘，或点击选择图片';
    by('attack-tools').hidden = !attack;
    by('earlier').disabled = index <= 6;
    by('later').disabled = index === sets[side].length - 1;
    by('remove-image').disabled = index === 0 || !active().source;
    by('ghost').disabled = index === 0;
    by('ghost').title = effect ? '显示或隐藏闲置立绘' : '半透明显示闲置立绘作参考';
    by('empty-pose').hidden = !!active().source;
    by('current-pose').textContent = actionName(index);
    indicate(
      index === 5
        ? '支持 WebM、GIF 和图片。结算时攻击者播放一次命中，目标播放受伤。留空沿用攻击。'
        : attack
          ? '支持 WebM、GIF 和图片。攻击按顺序轮换，跳过空位。可拖入多份素材追加。'
          : host
            ? '闲置沿用 Token 图像。批量导入顺序为移动、闪避、受伤、防御、命中、攻击…'
            : '批量导入顺序为闲置、移动、闪避、受伤、防御、命中、攻击 1、攻击 2……',
    );
    if (effect) {
      const row = active();
      by('buff-name').value = row.buff ? buffTitle(row.buff) : '';
      by('buff-stacks').value = row.stacks;
      by('buff-layer').value = row.behind ? 'back' : 'front';
      effectStatus();
      if (row.source) void previewEffect(row, loaded);
    }
    sync();
    showPose();
  }
  function rebuildList(index = 0, loaded) {
    list.replaceChildren();
    by('role-switch')
      .querySelectorAll('button')
      .forEach((btn, i) => btn.setAttribute('aria-pressed', side === i));
    sets[side].forEach(({ source }, i) => {
      const btn = document.createElement('button');
      btn.className = 'pose-pick' + (i === 6 ? ' first-strike' : '');
      btn.innerHTML =
        '<canvas width="140" height="106"></canvas>' +
        actionName(i) +
        '<small>' +
        (source
          ? source.startsWith('sample:')
            ? '示例'
            : isWebm(source) ? 'WebM' : '已设置'
          : i === 5
            ? '沿用攻击'
            : i >= 6
              ? '跳过'
              : '沿用闲置') +
        '</small>';
      btn.onclick = () => pick(i);
      btn.ondblclick = () => by('replace-image').click();
      drop(btn, (files) => put(files, i));
      list.append(btn);
      thumb(btn.firstElementChild, i);
    });
    effects.forEach((row, n) => {
      const i = sets[side].length + n;
      const btn = document.createElement('button');
      btn.className = 'pose-pick effect-pick' + (n === 0 ? ' first-strike' : '');
      btn.innerHTML = '<span class="effect-mark"></span><b></b><small></small>';
      effectLabel(btn, row);
      btn.onclick = () => pick(i);
      btn.ondblclick = () => by('replace-image').click();
      drop(btn, (files) => put(files, i));
      list.append(btn);
    });
    pick(index, loaded);
    releaseUnused();
  }
  if (host?.buffs) {
    by('add-buff').hidden = false;
    for (const buff of host.buffs) by('buff-options').append(new Option(buff.label, buff.label));
    by('add-buff').onclick = () => {
      effects.push(newEffect());
      rebuildList(sets[side].length + effects.length - 1);
      by('buff-name').focus();
    };
    by('delete-buff').onclick = () => {
      stopPreview();
      effects.splice(effectIndex(selected), 1);
      rebuildList(effects.length ? Math.min(selected, sets[side].length + effects.length - 1) : 0);
    };
    function conditions() {
      const name = by('buff-name').value.trim();
      const row = active();
      row.buff = buffMeta(name)?.key ?? name;
      row.stacks = +by('buff-stacks').value;
      row.behind = by('buff-layer').value === 'back';
      effectLabel(list.children[selected], row);
      effectStatus();
      showPose();
    }
    by('buff-name').oninput = by('buff-stacks').oninput = by('buff-layer').onchange = conditions;
  }
  async function run(task) {
    if (busy) return;
    busy = true;
    drag = null;
    box.inert = true;
    try {
      await task();
    } catch (error) {
      indicate(error.message || '导入失败，原配置已保留', true);
    } finally {
      busy = false;
      box.inert = false;
    }
  }
  function put(files, index, bulk = false, append = false) {
    if (!files.length || (host && !index && !bulk)) return;
    return run(async () => {
      if (!bulk && !append && isEffect(index) && effects[effectIndex(index)]) {
        if (files.length !== 1) throw Error('每条 BUFF 特效请选择一份素材');
        const source = typeof files[0] === 'string' ? files[0] : await imageData(files[0], true);
        const row = effects[effectIndex(index)];
        if (!isBuffSource(source)) throw Error('请选择 WebM 或 GIF 特效');
        // 先解码再替换，文件损坏时保留原素材。预览复用本次解码。
        indicate('正在读取特效…');
        const media = await loadBuffMedia(source, undefined, true);
        if (row.source !== source) row.loopFrame = 1;
        row.source = source;
        rebuildList(index, media);
        return;
      }
      indicate('正在读取动作素材…');
      const pending = [];
      for (const file of files) {
        const target = bulk ? pending.length + (host ? 1 : 0) : pending.length ? 6 : index;
        const source = typeof file === 'string' ? file : await imageData(file, false, target >= 5);
        if (isWebm(source) && (target < 5 || !isBuffSource(source)))
          throw Error('WebM 动作请放入「命中」或「攻击」槽位');
        pending.push({ ...baseSlot(), source });
      }
      const rows = await decodeSet(pending, side, !!host);
      if (bulk) {
        if (host) rows.unshift(sets[side][0]);
        while (rows.length < 6) rows.push(baseSlot());
        sets[side] = rows;
      } else {
        const current = sets[side];
        if (index === 0)
          for (let j = 1; j < current.length; j++)
            if (current[j].source?.startsWith('sample:')) current[j] = baseSlot();
        current[index] = rows[0];
        if (rows.length > 1) current.push(...rows.slice(1));
      }
      rebuildList(index);
      indicate(
        bulk
          ? '已按文件顺序载入 ' + files.length + ' 份素材。请核对动作列表，再保存。'
          : index === 0
            ? '已替换闲置立绘，未配置的动作将沿用此图。'
            : '已载入 ' + files.length + ' 份动作素材。',
      );
    });
  }
  function drop(node, handler) {
    node.ondragover = (e) => {
      e.preventDefault();
      node.classList.add('drop-target');
    };
    node.ondragleave = () => node.classList.remove('drop-target');
    node.ondrop = (e) => {
      e.preventDefault();
      node.classList.remove('drop-target');
      handler([...e.dataTransfer.files]);
    };
  }
  drop(view, (files) => put(files, selected));
  drop(by('bulk'), (files) => put(files, 0, true));
  drop(by('add-attack'), (files) => put(files, sets[side].length, false, true));
  function fileButton(btn, input, onFiles) {
    by(btn).onclick = () => by(input).click();
    by(input).onchange = (e) => {
      const files = [...e.target.files];
      e.target.value = '';
      if (files.length) onFiles(files);
    };
  }
  fileButton('replace-image', 'image-one', (files) => put(files, selected));
  if (host)
    by('replace-image').onclick = () => {
      const index = selected;
      host.pick(active().source, (path) => put([path], index), isEffect() || index >= 5);
    };
  fileButton('bulk', 'image-many', (files) => put(files, 0, true));
  fileButton('load-set', 'set-json', (files) =>
    run(async () => {
      const payload = JSON.parse(await files[0].text());
      const contents = readSet(payload, !!host);
      const imported = readBuffEffects(payload.buffEffects);
      if (!host && imported.length) throw Error('请在 FVTT 的 Token 动作面板导入包含 BUFF 特效的配置');
      if (host) {
        contents[0] = sets[side][0];
        if (contents.some((r) => r.source?.startsWith('sample:'))) throw Error('请先替换离线示例图片');
      }
      sets[side] = await decodeSet(contents, side, !!host);
      stopPreview();
      effects = imported;
      rebuildList();
      indicate('已导入动作配置，保存后生效。');
    }),
  );
  by('export-set').onclick = () => {
    const payload = serializeSet(sets[side]);
    try {
      if (effects.length) payload.buffEffects = readBuffEffects(effects);
    } catch (error) {
      return indicate(error.message, true);
    }
    const link = document.createElement('a');
    link.href = URL.createObjectURL(
      new Blob([JSON.stringify(payload)], { type: 'application/json' }),
    );
    link.download = (host?.name ?? (side ? '赤锋' : '夜巡')) + '-Token动作.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  };
  by('role-switch')
    .querySelectorAll('button')
    .forEach(
      (btn, i) =>
        (btn.onclick = () => {
          side = i;
          rebuildList();
        }),
    );
  by('remove-image').onclick = () => {
    if (selected > 0) {
      if (isEffect()) active().source = null;
      else sets[side][selected] = baseSlot();
      rebuildList(selected);
    }
  };
  by('add-attack').onclick = () => {
    sets[side].push(baseSlot());
    rebuildList(sets[side].length - 1);
  };
  by('delete-attack').onclick = () => {
    if (selected < 6) return;
    sets[side].splice(selected, 1);
    rebuildList(Math.min(selected, sets[side].length - 1));
  };
  function move(d) {
    const rows = sets[side],
      to = selected + d;
    if (to < 6 || to >= rows.length) return;
    [rows[selected], rows[to]] = [rows[to], rows[selected]];
    rebuildList(to);
  }
  by('earlier').onclick = () => move(-1);
  by('later').onclick = () => move(1);
  by('flip').onclick = () => {
    active().flip = !active().flip;
    change();
  };
  by('ghost').onclick = () => {
    if (isEffect()) hideIdle = !hideIdle;
    else compare = !compare;
    sync();
    showPose();
  };
  by('recenter').onclick = () => {
    Object.assign(active(), { scale: 100, x: 0, y: 0, flip: false });
    change();
  };
  by('restore-set').onclick = () =>
    run(async () => {
      stopPreview();
      effects = (host?.buffEffects ?? []).map(row => ({ ...row }));
      sets[side] = host ? stage.art[0].set.map((row) => ({ ...row })) : await decodeSet(sampleSet(), side);
      rebuildList();
    });
  by('pose-size').oninput = (e) => {
    active().scale = +e.target.value;
    change();
  };
  for (const key of ['x', 'y'])
    by('pose-' + key).onchange = (e) => {
      active()[key] = snapValue(+e.target.value);
      change();
    };
  view.onwheel = (e) => {
    if (host && !selected) return;
    if (!active().source) return;
    e.preventDefault();
    active().scale = snapValue(active().scale - Math.sign(e.deltaY) * 5, 10, 350);
    change();
  };
  view.onpointerdown = (e) => {
    if (host && !selected) return;
    if (!active().source) {
      by('replace-image').click();
      return;
    }
    if (e.button !== 0) return;
    view.setPointerCapture(e.pointerId);
    drag = { x: e.clientX, y: e.clientY, ox: active().x, oy: active().y };
  };
  view.onpointermove = (e) => {
    if (!drag) return;
    active().x = snapValue(drag.ox + ((side ? -1 : 1) * (e.clientX - drag.x)) / ratio / unit);
    active().y = snapValue(drag.oy + (e.clientY - drag.y) / ratio / unit);
    change();
  };
  view.onlostpointercapture =
    view.onpointercancel =
    view.onpointerup =
      () => {
        drag = null;
      };
  const observer = new ResizeObserver(showPose);
  observer.observe(view.parentElement);
  by('cancel-set').onclick = by('pose-close').onclick = () => box.close();
  box.oncancel = (e) => {
    if (busy) e.preventDefault();
  };
  box.onclose = () => {
    stopPreview();
    releaseUnused(true);
    if (host) {
      observer.disconnect();
      host.close();
    }
    sets = [];
    drag = null;
    list.replaceChildren();
    if (resume) player.play(true);
  };
  by('apply-set').onclick = () =>
    run(async () => {
      if (host) {
        await host.save(sets[0], readBuffEffects(effects));
        box.close();
        return;
      }
      let stored = true;
      try {
        await storedSets(sets.map(serializeSet));
      } catch {
        stored = false;
      }
      sets.forEach((rows, i) => (stage.art[i].set = rows));
      resume = false;
      box.close();
      player.preview(stored);
    });
  return (i = 0) => {
    if (box.open) return;
    resume = player.isPlaying();
    player.play(false);
    side = i;
    compare = hideIdle = false;
    effects = (host?.buffEffects ?? []).map(row => ({ ...row }));
    sets = stage.art.map((role) => role.set.map((slot) => ({ ...slot })));
    if (host) box.show();
    else box.showModal();
    rebuildList();
    if (!host) by('role-switch').querySelectorAll('button')[side].focus();
  };
}
