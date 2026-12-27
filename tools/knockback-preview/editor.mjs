import { baseSlot, actionName, sampleSet, readSet } from './actions.mjs';
import { paintFigure, makeSprite, serializeSet, storedSets, decodeSet } from './library.mjs';

function imageData(file) {
  if (!['image/webp', 'image/png', 'image/jpeg', 'image/gif'].includes(file.type))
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
  const active = () => sets[side][selected];
  const indicate = (msg, bad = false) => {
    by('pose-status').textContent = msg;
    by('pose-status').classList.toggle('alert', bad);
  };
  const snapValue = (n, lo = -300, hi = 300) => Math.max(lo, Math.min(hi, Math.round(n)));
  let started, raf;
  function animateGif() {
    if (!box.open || !active()?.image?.gif) return;
    if (active().image.gif.seek(performance.now() - started, active().speed)) showPose();
    raf = requestAnimationFrame(animateGif);
  }
  function speedLabel() {
    const { speed, image } = active();
    by('gif-tools').hidden = !image?.gif || (!!host && !selected);
    if (!image?.gif) return;
    by('gif-speed').value = speed;
    by('gif-rate').textContent = speed.toFixed(1) + '×';
    by('gif-info').textContent = image.gif.count + ' 帧 · ' + Math.round(image.gif.duration / speed) + ' ms';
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
    by('ghost').setAttribute('aria-pressed', compare);
    for (const o of by('transform').querySelectorAll('input,button'))
      o.disabled = !e.source || (!!host && selected === 0);
  }
  function showPose() {
    if (!box.open) return;
    const w = view.clientWidth,
      h = view.clientHeight;
    if (!w || !h) return;
    const d = Math.min(2, window.devicePixelRatio || 1);
    view.width = Math.round(w * d);
    view.height = Math.round(h * d);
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
    if (compare && selected !== 0) {
      ctx.globalAlpha = 0.27;
      paintFigure(ctx, set, 0, face);
      ctx.globalAlpha = 1;
    }
    if (active().source) paintFigure(ctx, set, selected, face, performance.now() - started, unit, true);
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
    thumb(list.children[selected].firstElementChild, selected);
  }
  function pick(index, scroll = true) {
    selected = index;
    cancelAnimationFrame(raf);
    started = performance.now();
    speedLabel();
    if (active().image?.gif) raf = requestAnimationFrame(animateGif);
    if (host) by('local-image').disabled = by('replace-image').disabled = !index;
    Array.from(list.children).forEach((btn, i) => btn.setAttribute('aria-pressed', i === index));
    if (scroll) list.children[selected].scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const attack = index >= 6;
    by('attack-tools').hidden = !attack;
    by('earlier').disabled = index <= 6;
    by('later').disabled = index === sets[side].length - 1;
    by('remove-image').disabled = index === 0 || !active().source;
    by('ghost').disabled = index === 0;
    by('empty-pose').hidden = !!active().source;
    by('current-pose').textContent = actionName(index);
    indicate(
      index === 5
        ? '实际命中时由攻击者播放，目标播放受伤。留空继续当前攻击。'
        : attack
          ? '攻击按列表顺序循环，跳过空位。拖入多张图片可继续追加。'
          : host
            ? '闲置沿用 Token 图像。批量导入顺序为移动、闪避、受伤、防御、命中、攻击…'
            : '批量导入顺序为闲置、移动、闪避、受伤、防御、命中、攻击 1、攻击 2……',
    );
    sync();
    showPose();
  }
  function rebuildList(index = 0) {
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
            : '已设置'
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
    pick(index);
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
  function put(files, index, bulk = false) {
    if (!files.length || (host && !index && !bulk)) return;
    return run(async () => {
      indicate('正在读取立绘…');
      const rows = [];
      for (const file of files) {
        const source = typeof file === 'string' ? file : await imageData(file);
        rows.push({ ...baseSlot(), source, image: await makeSprite(source, side, !!host) });
      }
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
          ? '已按文件顺序载入 ' + files.length + ' 张立绘。请核对动作列表，再保存。'
          : index === 0
            ? '已替换闲置立绘，未配置的动作将沿用此图。'
            : '已载入 ' + files.length + ' 张立绘。',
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
  drop(by('add-attack'), (files) => put(files, sets[side].length));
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
      host.pick(active().source, (path) => put([path], index));
    };
  fileButton('bulk', 'image-many', (files) => put(files, 0, true));
  fileButton('load-set', 'set-json', (files) =>
    run(async () => {
      const contents = readSet(JSON.parse(await files[0].text()), !!host);
      if (host) {
        contents[0] = sets[side][0];
        if (contents.some((r) => r.source?.startsWith('sample:'))) throw Error('请先替换离线示例图片');
      }
      sets[side] = await decodeSet(contents, side, !!host);
      rebuildList();
      indicate('已导入动作配置，保存后生效。');
    }),
  );
  by('export-set').onclick = () => {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(
      new Blob([JSON.stringify(serializeSet(sets[side]))], { type: 'application/json' }),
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
      sets[side][selected] = baseSlot();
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
    compare = !compare;
    sync();
    showPose();
  };
  by('recenter').onclick = () => {
    Object.assign(active(), { scale: 100, x: 0, y: 0, flip: false });
    change();
  };
  by('restore-set').onclick = () =>
    run(async () => {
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
    cancelAnimationFrame(raf);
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
        await host.save(sets[0]);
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
    compare = false;
    sets = stage.art.map((role) => role.set.map((slot) => ({ ...slot })));
    if (host) box.show();
    else box.showModal();
    rebuildList();
    if (!host) by('role-switch').querySelectorAll('button')[side].focus();
  };
}
