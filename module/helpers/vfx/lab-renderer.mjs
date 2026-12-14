// 移植自 VFX-Lab-Offline-v2.html。仅保留蒙版生成和逐帧绘制，画布原点为虚拟 Token 中心。
import { point } from "./lab-project.mjs";
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)),
  rng = (s) => () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296,
  make = (w, h) => Object.assign(document.createElement("canvas"), { width: w, height: h }),
  PI = Math.PI;
function texture(i) {
  let w = i < 4 ? 1200 : 400,
    h = i < 4 ? 180 : 400,
    a = make(w, h),
    c = a.getContext("2d"),
    r = rng(393 + i);
  c.fillStyle = "white";
  if (i < 4) {
    for (let j = 0; j < [170, 12, 360, 65][i]; j++) {
      let x0 = j === 0 ? 0 : r() ** 2 * 0.58,
        x1 = j === 0 ? 1 : 1 - r() ** 2 * 0.49,
        offset = (r() - 0.5) * [0.86, 0.18, 1.12, 0.95][i],
        th = [0.035, 0.024, 0.055, 0.009][i] * (0.1 + r()),
        slope = r() - 0.5;
      if (!j) {
        offset = 0;
        th = [0.27, 0.13, 0.29, 0.02][i];
        slope = 0;
      }
      c.globalAlpha = j ? 0.15 + r() * 0.85 : 1;
      c.beginPath();
      for (let n = 0; n <= 180; n++) {
        let t = n / 180,
          u = x0 + (x1 - x0) * (1 - Math.abs(2 * t - 1)),
          q = Math.sin(PI * u) ** 0.72,
          y = (offset + slope * (u - 0.5) * 0.7) * q + Math.sin(PI * t * 2) * th * (1 + i * 0.15 * r());
        c.lineTo(u * w, h * (0.5 + y));
      }
      c.fill();
    }
    if (i === 0 || i === 2 || i === 3) {
      c.globalCompositeOperation = "destination-out";
      for (let n = 0; n < (i === 2 ? 240 : 130); n++) {
        let x = r() * w,
          y = r() * h,
          q = r() * w * 0.3,
          t = r() ** 3 * (i === 2 ? 11 : 6);
        c.globalAlpha = 0.4 + r() * 0.6;
        c.beginPath();
        c.moveTo(x, y);
        c.lineTo(x - q, y + r() * 8 - 4);
        c.lineTo(x + q * 0.3, y + t);
        c.fill();
      }
      c.globalCompositeOperation = "source-over";
      c.globalAlpha = 1;
      for (let n = 0; n < 110; n++) {
        let x = r() * w,
          y = r() * h;
        c.beginPath();
        c.moveTo(x, y);
        c.lineTo(x - 100 * r(), y + r() * 7);
        c.lineTo(x + 16, y + 3 * r());
        c.fill();
      }
    }
  } else {
    c.translate(200, 200);
    if (i === 4 || i === 7) {
      let g = c.createRadialGradient(0, 0, 0, 0, 0, 200);
      g.addColorStop(0, "white");
      g.addColorStop(0.22, "#ffffff70");
      g.addColorStop(1, "#fff0");
      c.fillStyle = g;
      c.fillRect(-200, -200, 400, 400);
    }
    c.fillStyle = "white";
    if (i === 4 || i === 5)
      for (let j = 0; j < (i === 4 ? 16 : 2); j++) {
        let v = j < 2 ? 199 : j < 4 ? 188 : 20 + r() * 120,
          d = i === 5 ? 22 : j < 4 ? 7 : 3;
        c.beginPath();
        c.moveTo(0, -d);
        c.lineTo(v, 0);
        c.lineTo(0, d);
        c.fill();
        c.rotate(j % 2 === 0 ? PI : j === 1 ? PI / 2 : r() * PI);
      }
    if (i === 6)
      for (let j = 0; j < 46; j++) {
        let x = (r() - 0.5) * 310;
        c.beginPath();
        c.arc(x, (r() - 0.5) * 190, r() ** 3 * 20 + 2, 0, PI * 2);
        c.fill();
      }
  }
  return a;
}
// Built-in texture masks: rough radial burst, fractured ring and tapered streak.
function extraTexture(i) {
  const a = make(i === 10 ? 1200 : 640, i === 10 ? 160 : 640),
    c = a.getContext("2d"),
    r = rng(17 + i);
  c.fillStyle = c.strokeStyle = "#fff";
  if (i === 10) {
    for (let j = 0; j < 77; j++) {
      let x = j ? r() * 840 : 0,
        y = j ? (r() - 0.5) * 150 : 0,
        h = j ? 1 + r() * 8 : 35;
      c.globalAlpha = j ? 0.24 + r() * 0.66 : 1;
      c.beginPath();
      c.moveTo(x, 80 + y);
      c.lineTo(850, 80 + y * 0.3 - h);
      c.lineTo(1200 - r() * 30, 80);
      c.lineTo(850, 80 + y * 0.3 + h);
      c.fill();
    }
  } else {
    c.translate(320, 320);
    for (let j = 0; j < 140; j++) {
      c.rotate((PI * 2) / 140);
      if (i === 8) {
        let z = 76 + r() ** 3 * 235,
          w = 2 + r() * 19;
        c.beginPath();
        c.moveTo(0, 0);
        c.lineTo(60, -w);
        c.lineTo(z, 0);
        c.lineTo(68, w * 0.6);
        c.fill();
      } else {
        c.lineWidth = 1 + r() ** 3 * 13;
        c.globalAlpha = 0.3 + r() * 0.7;
        c.beginPath();
        c.arc(0, 0, 238 + (r() - 0.5) * 44, 0, 0.02 + r() ** 3 * 0.48);
        c.stroke();
      }
    }
  }
  return a;
}

// 同一帧的曲线逐层绘制、立即合成，可共用临时画布。
let scratch;
const masks = new Map();
function mask(id) {
  const i = Number(id.slice(1));
  if (!masks.has(id)) masks.set(id, i < 8 ? texture(i) : extraTexture(i));
  return masks.get(id);
}

async function decode(src) {
  const im = new Image();
  im.src = src;
  await im.decode();
  if (im.naturalWidth > 2048 || im.naturalHeight > 2048) throw Error("贴图最长边不能超过 2048 px");
  return im;
}

export async function prepareRenderer(P) {
  const textures = new Map();
  const tinted = new Map();
  let pixels = 0;
  const images = [];
  for (const l of P.layers) {
    if (!textures.has(l.tex)) {
      const im = l.tex.startsWith("t") ? mask(l.tex) : await decode(P.textures[l.tex].src);
      textures.set(l.tex, im);
      if (l.tex.startsWith("u")) pixels += im.width * im.height;
      if (pixels > 16777216) throw Error("贴图像素总量过大，请缩小贴图");
    }
    const im = textures.get(l.tex);
    if (!l.tint) {
      images.push(im);
      continue;
    }
    const key = l.tex + l.color;
    if (!tinted.has(key)) {
      pixels += im.width * im.height;
      if (pixels > 16777216) throw Error("贴图像素总量过大，请缩小贴图");
      const a = make(im.width, im.height),
        c = a.getContext("2d");
      c.drawImage(im, 0, 0);
      c.globalCompositeOperation = "source-in";
      c.fillStyle = l.color;
      c.fillRect(0, 0, a.width, a.height);
      tinted.set(key, a);
    }
    images.push(tinted.get(key));
  }
  scratch ??= make(1600, 960);
  const curve = (u) => point(P.path, u);
  function special(c, l, im, w, f, progress) {
    if (l.type === 3) {
      let z = w * (0.17 + 1.03 * (1 - (1 - clamp(f * 4)) ** 3) - 0.26 * f);
      c.rotate(0.15 * f);
      c.drawImage(im, -z / 2, -z / 2, z, z);
    } else if (l.type === 4) {
      let z = w * (l.inward ? 1 - f : 0.08 + 0.92 * (1 - (1 - f) ** 3));
      c.scale(1, l.aspect / 100);
      c.rotate(f * 0.35);
      c.drawImage(im, -z / 2, -z / 2, z, z);
    } else {
      let [hx, hy] = curve(0.64),
        [x, y] = P.path[0],
        [a, b] = P.path[2],
        len = l.length || Math.hypot(hx - x, hy - y),
        tail = l.pierce || Math.hypot(a - hx, b - hy);
      c.rotate(Math.atan2(b - y, a - x));
      let total = len + tail,
        end = total * progress,
        begin = total * clamp((f - 0.45) / 0.55) ** 1.5;
      if (end > begin) c.drawImage(im, -len + begin, -w / 2, end - begin, w);
    }
  }
  return function render(c, t, s = 1) {
    c.save();
    c.translate(P.offset[0] - P.token.pos[0], P.offset[1] - P.token.pos[1]);
    let [hx, hy] = curve(0.64);
    for (let j = P.layers.length - 1; j >= 0; j--) {
      let l = P.layers[j],
        f = (t - l.start) / l.duration;
      if (!l.show || f < 0 || f >= 1) continue;
      let im = images[j],
        w = l.w,
        fade = 1 - clamp((f - 0.43) / 0.57) ** 1.15,
        progress = clamp((f * 100) / l.reveal);
      c.save();
      c.globalAlpha = (l.alpha / 100) * fade * clamp(f * 18);
      c.globalCompositeOperation = ["source-over", "lighter", "screen", "multiply"][l.blend];
      c.translate(hx + l.x, hy + l.y);
      c.rotate((l.angle * PI) / 180);
      if (l.glow) {
        c.shadowBlur = Math.min(80, l.glow * s);
        c.shadowColor = l.color;
      }
      if (l.type === 0) {
        const sc = scratch.getContext("2d");
        c.translate(-hx, -hy);
        sc.setTransform(1, 0, 0, 1, 0, 0);
        sc.clearRect(0, 0, 1600, 960);
        const n = 240,
          from = clamp((f - 0.48) / 0.52) ** 2,
          to = 1 - (1 - progress) ** 2;
        for (let a = Math.floor(n * from); a < n * to; a++) {
          let u = a / n,
            v = (a + 1) / n,
            [x, y] = curve(u),
            [X, Y] = curve(v),
            dx = X - x,
            dy = Y - y,
            d = Math.hypot(dx, dy) || 1;
          sc.setTransform(
            (1.6 * dx) / d,
            (1.6 * dy) / d,
            (-1.6 * dy) / d,
            (1.6 * dx) / d,
            x * 1.6,
            (y + 50) * 1.6,
          );
          sc.drawImage(im, u * im.width, 0, im.width / n, im.height, 0, -w / 2, d + 0.75, w);
        }
        c.drawImage(scratch, 0, -50, 1000, 600);
      } else if (l.type >= 3) {
        special(c, l, im, w, f, progress);
      } else if (l.type === 1) {
        let z = w * (0.54 + 0.46 * clamp(f * 7) + 0.27 * f),
          h = (z * im.height) / im.width;
        c.drawImage(im, -z / 2, -h / 2, z, h);
      } else {
        let r = rng(l.tex === "t6" ? 529 : 943);
        for (let k = 0; k < l.count; k++) {
          let a = l.cone === 360 ? r() * PI * 2 : ((r() - 0.5) * PI * l.cone) / 180,
            d = l.spread * (0.16 + r() ** 2 * 1.8) * (1 - (1 - f) ** 4),
            z = w * (0.14 + r() ** 3) * (1 - f * 0.5),
            m = r(),
            h = (z * im.height) / im.width;
          c.save();
          c.translate(Math.cos(a) * d * 1.35, Math.sin(a) * d * 0.83 + f * f * 80);
          c.rotate(a);
          c.globalAlpha *= 0.43 + m * 0.57;
          c.drawImage(im, -z / 2, -h / 2, z, h);
          c.restore();
        }
      }
      c.restore();
    }
    c.restore();
  };
}
