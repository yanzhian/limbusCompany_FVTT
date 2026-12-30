import { onViewedLevel } from "./scene-level.mjs";
import { isUnit } from "./actor-types.mjs";
import { SANITY, clampSanity, sanityColors } from "./sanity.mjs";
/**
 * token-ring-hud.mjs — Token 脚下的生命环 + HUD
 *
 * 原型见 tools/token-ring-preview，这里是它的 Foundry 实装。
 *
 * **只对战斗追踪器里的参战单位、且战斗已开始时显示**——平时满屏的环与
 * BUFF 是噪音，没参战的路人也不该顶着血环。
 *
 * 画的东西（跟着 Token 移动/缩放）：
 *   · 多边形生命环：只占 [arcStart, arcEnd] 那一段，扣血时空缺从段首长出
 *   · 混乱阈值刻度：越过的变灰（对应 chaosThresholds[i].triggered）
 *   · 生命值数字 / 理智圆形徽章 / BUFF 图标行（每行 6 个，不足一行居中）
 *
 * 环是平躺在地面上的正多边形，按**真实透视**投影到屏幕（与原型同一套公式），
 * 所以近处自然变粗、远处变细——这一半是拉伸椭圆做不出来的。
 * tilt = 0 就是正俯视的正多边形。
 *
 * 所有尺寸以 100px 网格为基准（原型里 token 边长＝一格＝100px），
 * 实际按 canvas.grid.size / 100 缩放，换网格大小不用重调。
 */

/** 原型基准网格：一格 100px。CFG 里所有长度都是这个基准下的像素 */
const BASE_CELL = 100;

const BUFF_ICON_BASE = "systems/limbusCompany_FVTT/assets/icons/Buff_icon/";

/** 内置 BUFF 的图标文件名（与快捷 HUD 同一份表） */
const BUFF_ICON_MAP = {
  strong: "强壮.webp",   weak: "虚弱.webp",   endure: "忍耐.webp",  breach: "破绽.webp",
  swift: "迅捷.webp",    bind: "束缚.webp",   guard: "守护.webp",   fragile: "易损.webp",
  clashPowerUp: "拼点威力提升.webp", clashPowerDown: "拼点威力降低.webp",
  atkLevelUp: "攻击等级提升.webp",   atkLevelDown: "攻击等级降低.webp",
  defLevelUp: "防御等级提升.webp",   defLevelDown: "防御等级降低.webp",
  burn: "烧伤.webp",     bleed: "流血.webp",  tremor: "震颤.webp",  rupture: "破裂.webp",
  sinking: "沉沦.webp",  breathing: "呼吸法.webp", charge: "充能.webp",
  chaos: "陷入混乱.webp", panic: "陷入恐慌.webp",
};

export class TokenRingHUD {
  /* ─── 配置（原型面板导出的那份） ──────────────────────────────────────── */

  static CFG = {
    // 长度单位＝「一格 100px 时的像素」，实际按 grid.size/100 缩放。
    // 环是平躺在地面上的**正多边形**，用真实透视投影压成扁的：
    // 半径与线宽都是地面平面内的尺寸，投影后近处自然变粗、远处变细。
    sides: 7, radius: 40, thickness: 16, tilt: 71, persp: 520,
    startDeg: 192.85714285714286, ccw: true,
    arcStart: 5, arcEnd: 52.142857142857146,
    showThres: true,
    // 各元素相对 Token 中心的偏移（基准网格下的 px）；ring 是环自己的位置
    pos: {
      ring: { x: 0, y: 45 }, hp: { x: -40, y: 36 },
      san: { x: 40, y: 34.5 }, buff: { x: 0, y: 77 },
    },
    lowAt: 0.3,
    hpFont: 16, sanSize: 24, sanFont: 14,
    buffIcon: 22, buffGap: 6, buffPerRow: 6,
  };

  static _enabled = true;

  /* ─── 注册 ────────────────────────────────────────────────────────────── */

  static init() {
    game.settings.register("limbusCompany_FVTT", "tokenRingHud", {
      name: "Token 生命环 HUD",
      hint: "遭遇战期间，为参战单位在 Token 脚下显示生命环、生命值、理智与 BUFF 图标。",
      scope: "client", config: true, type: Boolean, default: true,
      onChange: (v) => { TokenRingHUD._enabled = v; TokenRingHUD.refreshAll(); },
    });
  }

  static ready() {
    TokenRingHUD._enabled = game.settings.get("limbusCompany_FVTT", "tokenRingHud") ?? true;

    Hooks.on("drawToken",    (token) => TokenRingHUD.draw(token));
    Hooks.on("refreshToken", (token) => TokenRingHUD.draw(token));
    Hooks.on("destroyToken", (token) => TokenRingHUD._destroy(token));
    // 遭遇战开始/结束 → 整场重画（开战才显示，脱战即收起）
    Hooks.on("combatStart",  () => TokenRingHUD.refreshAll());
    Hooks.on("createCombat", () => TokenRingHUD.refreshAll());
    Hooks.on("updateCombat", () => TokenRingHUD.refreshAll());
    Hooks.on("deleteCombat", () => TokenRingHUD.refreshAll());
    // 参战名单增删 → 该 Token 的环要跟着出现/收起
    Hooks.on("createCombatant", () => TokenRingHUD.refreshAll());
    Hooks.on("deleteCombatant", () => TokenRingHUD.refreshAll());
    Hooks.on("canvasReady",  () => TokenRingHUD.refreshAll());
    // 选中/取消选中 → 只改层级，不用整个重画
    Hooks.on("controlToken", (token) => TokenRingHUD._applySort(token));
    Hooks.on("hoverToken",   (token) => TokenRingHUD._applySort(token));
    // 血量/理智/BUFF/混乱阈值变化 → 重画该角色的所有 Token
    Hooks.on("updateActor",  (actor) => TokenRingHUD.refreshActor(actor));

    TokenRingHUD.refreshAll();
  }

  // 常态紧贴本体前方；选中、悬停时仍优先显示。
  static _applySort(token) {
    const box = token?._limbusRing;
    if (!box || box.destroyed) return;
    const doc = token.document;
    const on  = token.controlled || token.hover;
    box.elevation = doc?.elevation ?? 0;
    box.sort      = on ? 1e6 : (token.mesh?.sort ?? doc?.sort ?? 0) + 0.5;
    if (canvas?.primary) canvas.primary.sortDirty = true;
  }

  /**
   * 这个 Token 现在该不该显示生命环：**战斗已开始** 且 **它本人在战斗追踪器里**。
   *
   * · 判 `started` 而不是「战斗文档存在」：GM 把人拖进追踪器、还没点
   *   【开始战斗】的布置阶段不显示。
   * · 再按 tokenId 核对参战名单：同场景里的路人、场景装饰用的角色 Token
   *   没被拉进这场遭遇战，就不该顶着一圈血环。
   */
  static _showsFor(token) {
    const combat = game.combat;
    if (!combat?.started) return false;
    const id = token?.document?.id ?? token?.id;
    if (!id) return false;
    return (combat.combatants ?? []).some(c => c.tokenId === id);
  }

  static refreshAll() {
    for (const token of (canvas?.tokens?.placeables ?? [])) TokenRingHUD.draw(token);
  }

  static refreshActor(actor) {
    if (!actor) return;
    for (const token of (canvas?.tokens?.placeables ?? [])) {
      if (token.actor?.id === actor.id) TokenRingHUD.draw(token);
    }
  }

  /* ─── 几何 ────────────────────────────────────────────────────────────── */

  /* 地面平面内的正多边形顶点（半径 r，已按 scale 缩放） */
  static _polyAt(r, scale) {
    const c = TokenRingHUD.CFG;
    const rr = r * scale;
    const a0 = c.startDeg * Math.PI / 180;
    const step = (2 * Math.PI / c.sides) * (c.ccw ? -1 : 1);
    const pts = [];
    for (let i = 0; i < c.sides; i++) {
      const a = a0 + i * step;
      pts.push({ x: rr * Math.cos(a), y: rr * Math.sin(a) });
    }
    pts.push({ ...pts[0] });
    return pts;
  }

  /**
   * 地面 → 屏幕。就是旧原型那段 CSS 干的事：
   * rotateX(tilt) 得到 (x, y·cos, y·sin)，再按透视距离做除法。
   * 射影变换保直线，所以多边形的边投影后仍是直线，无需密集采样。
   */
  static _project(p, scale) {
    const c = TokenRingHUD.CFG;
    const t = c.tilt * Math.PI / 180;
    const P = c.persp * scale;
    const z = p.y * Math.sin(t);
    const k = P / Math.max(1, P - z);
    return { x: p.x * k, y: p.y * Math.cos(t) * k };
  }

  /** 折线各段长度与总长 */
  static _measure(pts) {
    const segs = [];
    let total = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const d = Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
      segs.push(d); total += d;
    }
    return { segs, total };
  }

  /** 沿中心线走 dist：点、法线、落在第几条边上 */
  static _walk(pts, segs, dist) {
    let d = Math.max(0, dist);
    for (let i = 0; i < segs.length; i++) {
      if (d <= segs[i] || i === segs.length - 1) {
        const t = segs[i] ? Math.min(1, d / segs[i]) : 0;
        const p0 = pts[i], p1 = pts[i + 1];
        const dx = p1.x - p0.x, dy = p1.y - p0.y;
        const m = Math.hypot(dx, dy) || 1;
        return { x: p0.x + dx * t, y: p0.y + dy * t, nx: -dy / m, ny: dx / m, seg: i };
      }
      d -= segs[i];
    }
    const l = pts[pts.length - 1];
    return { x: l.x, y: l.y, nx: 0, ny: 1, seg: segs.length - 1 };
  }

  /**
   * [d0,d1] 这一段的环带，返回投影后的多边形点列。
   * 环带必须**填充**而不是描边——描边的粗细是屏幕空间的，不会跟着透视变，
   * 近粗远细就没了（上一版就是栽在这儿）。
   * 正多边形整体外扩/内缩 t，得到的仍是同心正多边形，
   * 半径变化量 = t / cos(π/n)（顶点沿角平分线走），顶点可以直接取。
   */
  static _ribbon(d0, d1, scale) {
    const c = TokenRingHUD.CFG;
    if (!(d1 > d0)) return [];
    const half = c.thickness * scale / 2;
    const bump = half / Math.cos(Math.PI / c.sides);
    const mid   = TokenRingHUD._polyAt(c.radius, scale);
    const outer = TokenRingHUD._polyAt(c.radius + bump / scale, scale);
    const inner = TokenRingHUD._polyAt(c.radius - bump / scale, scale);
    const { segs } = TokenRingHUD._measure(mid);

    const s = TokenRingHUD._walk(mid, segs, d0);
    const e = TokenRingHUD._walk(mid, segs, d1);
    const O = [{ x: s.x + s.nx * half, y: s.y + s.ny * half }];
    const I = [{ x: s.x - s.nx * half, y: s.y - s.ny * half }];
    for (let v = s.seg + 1; v <= e.seg; v++) { O.push(outer[v]); I.push(inner[v]); }
    O.push({ x: e.x + e.nx * half, y: e.y + e.ny * half });
    I.push({ x: e.x - e.nx * half, y: e.y - e.ny * half });

    return [...O, ...I.reverse()].map(p => TokenRingHUD._project(p, scale));
  }

  /* ─── 绘制 ────────────────────────────────────────────────────────────── */

  static draw(token) {
    if (!token || token.destroyed) return;
    const actor = token.actor;
    if (!TokenRingHUD._enabled || !onViewedLevel(token) || !TokenRingHUD._showsFor(token) || !isUnit(actor)) {
      TokenRingHUD._destroy(token);
      return;
    }

    const c = TokenRingHUD.CFG;
    const scale = (canvas?.grid?.size ?? BASE_CELL) / BASE_CELL;

    let box = token._limbusRing;
    if (!box || box.destroyed) {
      box = new PIXI.Container();
      box.eventMode = "none";
      box.sortLayer = token.mesh?.sortLayer ?? 700;   // PrimaryCanvasObject 的 TOKENS 层
      token._limbusRing = box;
      // 优先挂进 primary（立绘所在的组），这样才可能被别的立绘遮住；
      // 拿不到就退回挂在 Token 上（行为同旧版：永远画在最上层）
      if (canvas?.primary) { box._inPrimary = true; canvas.primary.addChild(box); }
      else                 { box._inPrimary = false; token.addChild(box); }
    }
    box.scale.set(scale);
    // 不要反向旋转：Foundry 里 Token 的朝向作用在 token.mesh 上，
    // 这个容器本身从不旋转——反向转反而会让整套 HUD 跟着角色朝向甩。
    box.rotation = 0;
    // 挂在 primary 时用世界坐标（Token 的中心），挂在 Token 上时用局部坐标
    if (box._inPrimary) box.position.set(token.center?.x ?? 0, token.center?.y ?? 0);
    else                box.position.set((token.w ?? 0) / 2, (token.h ?? 0) / 2);
    box.visible = token.visible !== false;
    TokenRingHUD._applySort(token);

    const sys = actor.system;
    const state = {
      hp: Math.round(sys.hp?.value ?? 0),
      max: sys.hp?.max ?? 1,
      san: actor.hasSanity === false ? null : clampSanity(sys.sanity?.value),
    };
    const thresholds = (sys.chaosThresholds ?? []).map(t => ({
      percent: Math.max(0, Math.min(100, t.percent ?? 0)), triggered: !!t.triggered,
    })).sort((a,b) => b.percent - a.percent);
    const buffs = (sys.buffs ?? []).filter(b => b?.type).map(b => ({
      pending: b.whenAdded === "下回合",
      path: TokenRingHUD._buffIconPath(b), stacks: b.stacks ?? 0, intensity: b.intensity ?? 0,
    }));
    // refreshToken 在拖动中逐帧触发。位置、缩放、排序独立于内容，不重建纹理。
    const key = JSON.stringify([state, thresholds, buffs]);
    if (box._hudKey === key) return;
    box._hudKey = null;
    box.removeChildren().forEach(child => child.destroy({ children: true }));
    TokenRingHUD._paint(box, state, thresholds, buffs);
    box._hudKey = key;
  }

  // 一张透明画布叠在状态图标上，数字与环共用纹理；不销毁 PIXI 的共享状态图标。
  static _paint(box, state, thresholds, buffs) {
    const c = TokenRingHUD.CFG;
    const step = c.buffIcon + c.buffGap;
    const res = 4;
    const rows = Math.ceil(buffs.length / c.buffPerRow);
    const half = Math.max(66, Math.min(buffs.length, c.buffPerRow) * step / 2 + 10);
    const top = 14;
    const surface = document.createElement("canvas");
    surface.width = 2 * half * res;
    surface.height = (rows ? c.pos.buff.y + (rows - 1) * step + 16 - top : 72 - top) * res;
    const ctx = surface.getContext("2d");
    ctx.scale(res, res);
    ctx.translate(half, -top);
    const paint = ringPainter(ctx, res);
    paint.ring(state, thresholds, (strip, low) => {
      ctx.clearRect(-c.radius * 2, -c.radius * 2, c.radius * 4, c.radius * 4);
      TokenRingHUD._addBloodFlow(box, strip, low);
    });
    paint.vitals(state);

    buffs.forEach(({path, stacks, intensity, pending}, i) => {
      const row = Math.floor(i / c.buffPerRow);
      const count = Math.min(c.buffPerRow, buffs.length - row * c.buffPerRow);
      const x = c.pos.buff.x + (i % c.buffPerRow - (count - 1) / 2) * step;
      const y = c.pos.buff.y + row * step;
      const icon = PIXI.Sprite.from(path);
      icon.alpha = pending ? 0.5 : 1;
      icon.anchor.set(0.5);
      icon.width = icon.height = c.buffIcon;
      icon.position.set(x, y);
      box.addChild(icon);
      ctx.save();
      ctx.globalAlpha = icon.alpha;
      if (intensity > 0) paint.badge(intensity, x, y, -1);
      if (stacks > 0) paint.badge(stacks, x, y, 1);
      ctx.restore();
    });
    const texture = PIXI.Texture.from(surface);
    const sprite = new PIXI.Sprite(texture);
    sprite.position.set(-half, top);
    sprite.scale.set(1 / res);
    sprite.once("destroyed", () => texture.destroy(true));
    box.addChild(sprite);
    if (isSanityLimit(state.san)) TokenRingHUD._addSanityPulse(box, state.san, res);
  }

  // 各 Token 共用两张可平铺的纹理。移动纹理坐标，生命值和刻度变化时才重建 HUD。
  static _addBloodFlow(box, strip, low) {
    const ticker = canvas.app?.ticker ?? PIXI.Ticker.shared;
    const positions = new Float32Array(strip.flatMap(({ outer, inner }) =>
      [outer.x, outer.y, inner.x, inner.y]));
    const indices = new Uint16Array(strip.slice(1).flatMap((_, i) => {
      const j = 2 * i;
      return [j, j + 1, j + 2, j + 1, j + 3, j + 2];
    }));
    const layers = bloodLayers().map(layer => {
      const texture = PIXI.Texture.from(layer.image);
      const uv = new Float32Array(strip.flatMap(() => [0, 1, 0, 0]));
      const mesh = new PIXI.SimpleMesh(texture, positions, uv, indices);
      mesh.autoUpdate = false;
      if (low) mesh.tint = 0xff7474;
      mesh.position.set(TokenRingHUD.CFG.pos.ring.x, TokenRingHUD.CFG.pos.ring.y);
      box.addChild(mesh);
      return { mesh, layer, uv };
    });
    const tick = () => {
      if (!box.visible) return;
      const now = performance.now();
      for (const { mesh, layer, uv } of layers) {
        const shift = bloodShift(layer, now);
        for (let i = 0; i < strip.length; i++) {
          uv[4 * i] = uv[4 * i + 2] = (strip[i].u + shift) / 2;
        }
        mesh.uvBuffer.update();
      }
    };
    tick();
    ticker.add(tick);
    layers[0].mesh.once("destroyed", () => ticker.remove(tick));
  }

  // 仅极值生成一张独立光圈纹理。随数字重绘或 Token 移除自动注销回调。
  static _addSanityPulse(box, value, res) {
    const ticker = canvas.app?.ticker ?? PIXI.Ticker.shared;
    const surface = document.createElement("canvas");
    surface.width = surface.height = 48 * res;
    const ctx = surface.getContext("2d");
    ctx.scale(res, res);
    ctx.translate(24, 24);
    paintSanityPulse(ctx, value, res);
    const texture = PIXI.Texture.from(surface);
    const glow = new PIXI.Sprite(texture);
    const { x, y } = TokenRingHUD.CFG.pos.san;
    glow.anchor.set(0.5);
    glow.position.set(x, y);
    const tick = () => {
      const frame = sanityPulseFrame(value, performance.now());
      glow.alpha = frame.alpha;
      glow.rotation = frame.rotation;
      glow.scale.set(frame.scale / res);
    };
    tick();
    ticker.add(tick);
    glow.once("destroyed", () => {
      ticker.remove(tick);
      texture.destroy(true);
    });
    box.addChild(glow);
  }

  static _buffIconPath(buff) {
    if (buff?.icon) return buff.icon;
    if (BUFF_ICON_MAP[buff?.type]) return BUFF_ICON_BASE + BUFF_ICON_MAP[buff.type];
    const name = buff?.name || buff?.type;
    return name ? `${BUFF_ICON_BASE}Custom_buffs/${name}.webp` : "";
  }

  static _destroy(token) {
    const box = token?._limbusRing;
    if (!box) return;
    if (!box.destroyed) {
      box.parent?.removeChild(box);      // 挂在 primary 时不会随 Token 一起销毁
      box.destroy({ children: true });
    }
    delete token._limbusRing;
  }
}

// 用投影前的弧长映射纹理，流速在七边形拐角处保持连续。
function bloodStrip(outline, a, b, side) {
  const strip = [];
  for (let i = 0; i < outline.length / 2; i++) {
    const d = i === 0 ? a : i === outline.length / 2 - 1 ? b : (Math.floor(a / side) + i) * side;
    strip.push({ outer: outline[i], inner: outline.at(-1 - i), u: (d - a) / (b - a) });
  }
  return strip;
}

// 暗红底纹缓慢起伏，细亮纹向另一侧滑动。每张图横向重复两次，取其中连续的一半。
let bloodTiles;
function bloodLayers() {
  if (bloodTiles) return bloodTiles;
  const width = 512, height = 48;
  bloodTiles = [8400, -4700].map((period, fine) => {
    const image = document.createElement("canvas");
    image.width = width * 2;
    image.height = height;
    const ctx = image.getContext("2d");
    const pixels = ctx.createImageData(width, height);
    const { sin, cos, PI } = Math;
    let seed = 379;
    for (let y = 0; y < height; y++) {
      const v = (y + 0.5) / height;
      for (let x = 0; x < width; x++) {
        const u = 2 * PI * x / width;
        // 波形沿横向首尾相接，细纹在纵向扭曲，避免整段看起来像平移的直线。
        const w = v + 0.12 * sin(3 * u + 3 * v) + 0.055 * cos(7 * u - 5 * v);
        const curl = sin(2 * u + 8 * w + 0.8 * cos(6 * u - 4 * w));
        const streak = sin(13 * w + 2 * u + curl) + 0.4 * sin(21 * w - 4 * u);
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        const grain = seed / 4294967296;
        const i = 4 * (y * width + x);
        if (fine) {
          const light = Math.max(0, 0.21 + 0.42 * cos(2 * u - 2 * w) + 0.24 * streak + 0.09 * curl);
          pixels.data.set([255, 139, 72, 165 * light + (grain > 0.994 ? 100 : 0)], i);
        } else {
          const wave = 0.27 * sin(2 * u + w) + 0.13 * cos(4 * u - w) + 0.12 * streak;
          const heat = 0.42 + 0.22 * sin(PI * v) + wave + 0.10 * (grain - 0.5);
          pixels.data.set([67 + 214 * heat, 7 + 75 * heat, 7 + 44 * heat, 255], i);
        }
      }
    }
    ctx.putImageData(pixels, 0, 0);
    ctx.putImageData(pixels, width, 0);
    return { image, period };
  });
  return bloodTiles;
}

function bloodShift({ period }, ms) {
  const cycles = ms / period;
  return cycles - Math.floor(cycles);
}

function isSanityLimit(value) {
  return value === SANITY.min || value === SANITY.max;
}

// 负端短促红闪，正端较慢蓝闪。扩散后留一段暗场，数字始终可读。
function sanityPulseFrame(value, ms) {
  const red = value < 0;
  const t = (ms / (red ? 600 : 1100)) % 1;
  const peak = red ? 0.1 : 0.22;
  const alpha = t < peak ? Math.sin(t / peak * Math.PI / 2)
    : Math.pow((1 - t) / (1 - peak), red ? 2 : 1.7);
  return { alpha, scale: 0.94 + 0.52 * t, rotation: t * Math.PI * 0.8 };
}

function paintSanityPulse(g, value, unit) {
  const red = value < 0;
  const hue = red ? "#ff1016" : "#319dff";
  const radius = TokenRingHUD.CFG.sanSize / 2 + 1;
  const light = g.createRadialGradient(0, 0, 0, 0, 0, radius * 1.8);
  for (const [offset, opacity] of [[0,"00"], [0.36,"18"], [0.55,"b0"], [0.68,"38"], [1,"00"]]) {
    light.addColorStop(offset, hue + opacity);
  }
  g.save();
  g.fillStyle = light;
  g.fillRect(-24, -24, 48, 48);
  g.shadowBlur = 3 * unit;
  g.shadowColor = hue;
  g.strokeStyle = red ? "#ff3830" : "#81e4ff";
  g.lineWidth = 1.15;
  for (const angle of [0, Math.PI]) {
    g.beginPath();
    g.arc(0, 0, radius, angle, angle + 2.85);
    g.stroke();
  }
  g.restore();
}

// 紧排的折角数字采用矢量路径，避免系统字体不同导致数字错位。
let glyphs;
export function digitPaths() {
  return glyphs ??= [
    "M1 0H6L7 1V15L6 16H1L0 15V1ZM2.6 2.6V13.4H4.4V2.6Z",
    "M0 2L4 0H5.5V16H2.5V4H0Z",
    "M0 1L1 0H6L7 1V7L2.7 10V13.4H7V16H0V9L4.3 6V2.6H2.7V5H0Z",
    "M0 0H6L7 1V7L6 8L7 9V15L6 16H0V13.4H4.3V9.3H1V6.7H4.3V2.6H0Z",
    "M1 0H3.6L2.5 9H4.3V4H7V16H4.3V11.6H0Z",
    "M0 0H7V2.6H2.7V6H6L7 7V15L6 16H1L0 15V12H2.7V13.4H4.3V8.6H0Z",
    "M0 1L1 0H6L7 1V4.7H4.3V2.6H2.7V6.4H6L7 7.4V15L6 16H1L0 15ZM2.7 9V13.4H4.3V9Z",
    "M0 0H7V3L3.5 16H.6L4.2 2.6H0Z",
    "M0 1L1 0H6L7 1V7L6 8L7 9V15L6 16H1L0 15V9L1 8L0 7ZM2.7 2.6V6.7H4.3V2.6ZM2.7 9.3V13.4H4.3V9.3Z",
    "M0 1L1 0H6L7 1V15L6 16H1L0 15V11H2.7V13.4H4.3V9.6H1L0 8.6ZM2.7 2.6V7H4.3V2.6Z",
    "M0 7H7V9.6H0Z",
  ].map((d) => new Path2D(d));
}

// 预览和实机共用同一套矢量路径与纹理，坐标始终相对于 100px 基准格。
function ringPainter(g, unit) {
  const H = TokenRingHUD, c = H.CFG;
  function path(points, close = true) {
    g.beginPath();
    points.forEach(({ x, y }, i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    if (close) g.closePath();
  }
  const poly = (arr, col) => {
    path(arr.map(([x, y]) => ({ x, y })));
    g.fillStyle = col;
    g.fill();
  };
  const circle = (x, y, r, col) => {
    g.fillStyle = col;
    g.beginPath();
    g.arc(x, y, r, 0, 2 * Math.PI);
    g.fill();
  };
  function line(x, y, X, Y, col, w) {
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(X, Y);
    g.lineWidth = w;
    g.strokeStyle = col;
    g.stroke();
  }
  function gradient(a, b, colors) {
    const grad = g.createLinearGradient(0, a, 0, b);
    colors.forEach((v, i) => grad.addColorStop(i / (colors.length - 1), v));
    return grad;
  }
  function random(seed) {
    let s = seed;
    return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
  }
  function halo(x, y, r, col) {
    const grad = g.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, col);
    grad.addColorStop(1, "transparent");
    circle(x, y, r, grad);
  }
  function ring(state, thresholds, drawFlow) {
    const pct = Math.max(0, Math.min(1, state.hp / Math.max(1, state.max)));
    const pts = H._polyAt(c.radius, 1),
      { segs, total } = H._measure(pts);
    const a = (total * c.arcStart) / 100,
      b = (total * c.arcEnd) / 100;
    g.save();
    g.translate(c.pos.ring.x, c.pos.ring.y);
    const outline = H._ribbon(a, b, 1);
    path(outline);
    g.strokeStyle = "#0b0606";
    g.lineWidth = 2;
    g.stroke();
    g.fillStyle = "#291114";
    g.fill();
    const low = pct <= c.lowAt;
    if (pct > 0) {
      g.save();
      path(H._ribbon(b - (b - a) * pct, b, 1));
      g.clip();
      // 静态 HUD 仅在剩余血量处开窗，空槽、外框、刻度和数字都盖在流动层上方。
      const strip = bloodStrip(outline, a, b, segs[0]);
      drawFlow(strip, low);
      g.restore();
    }
    path(outline);
    g.strokeStyle = "#ff7e3b88";
    g.lineWidth = 0.42;
    g.stroke();
    if (!c.showThres) return g.restore();
    for (const [i, {percent: threshold, triggered: done}] of thresholds.entries()) {
      const w = H._walk(pts, segs, b - ((b - a) * threshold) / 100);
      const mark = (d) => H._project({ x: w.x + w.nx * d, y: w.y + w.ny * d }, 1);
      const outer = mark(c.thickness / 2),
        inside = mark(-c.thickness / 2);
      const tint = done ? "#766472" : ["#ffdc64", "#ff736a", "#59f5f4"][Math.min(i, 2)];
      const bright = done ? tint : i >= 2 ? "#deffff" : "#fff8db";
      line(inside.x, inside.y, outer.x, outer.y, tint, 2);
      line(inside.x, inside.y, outer.x, outer.y, bright, 0.85);
      const x = outer.x,
        y = outer.y + 2,
        sign = x < -0.01 ? -1 : 1;
      if (!done) halo(x, y, 9, tint);
      poly(
        [
          [x, y - 1.6],
          [x + sign * 8, y + 0.55],
          [x + sign * 0.4, y + 1.5],
        ],
        bright,
      );
    }
    g.restore();
  }
  function digits(n, x, y, h, fill, stroke, glow) {
    const str = String(n),
      k = h / 16;
    g.save();
    g.translate(x, y);
    g.scale(k, k);
    g.translate(-(str.length * 8 - 1) / 2, -8);
    g.lineJoin = "round";
    g.lineWidth = 2;
    g.strokeStyle = stroke;
    g.fillStyle = fill;
    for (let pass = 0; pass < 2; pass++) {
      g.save();
      if (!pass) {
        g.shadowColor = glow;
        g.shadowBlur = 2.3 * unit;
      }
      for (const ch of str) {
        const shape = digitPaths()[ch === "-" ? 10 : Number(ch)];
        if (pass) g.fill(shape, "evenodd");
        else g.stroke(shape);
        g.translate(8, 0);
      }
      g.restore();
    }
    g.restore();
  }
  function sanity(state) {
    const { x, y } = c.pos.san,
      r = c.sanSize / 2;
    g.save();
    g.translate(x, y);
    circle(0, 0, r + 1.2, "#160d08");
    circle(
      0,
      0,
      r + 0.65,
      gradient(-r, r, ["#fff7cb", "#6c4e38", "#d8b66e", "#634833"]),
    );
    circle(0, 0, r, "#221b19");
    const { bg, border } = sanityColors(state.san);
    const glass = g.createRadialGradient(-r * 0.56, -r * 0.42, 0, 0, 0, r);
    glass.addColorStop(0, "#fff8e9");
    glass.addColorStop(0.22, bg);
    glass.addColorStop(0.7, border);
    glass.addColorStop(0.94, bg);
    glass.addColorStop(1, "#16121a");
    circle(0, 0, r - 0.6, glass);
    circle(0, 0, r - 0.8, gradient(-r, r, ["#0d071955", "#ffffff10", "#18051944"]));
    const rnd = random(17);
    for (let i = 0; i < 320; i++) {
      const a = rnd() * 6.283,
        d = Math.sqrt(rnd()) * (r - 1);
      circle(
        Math.cos(a) * d,
        Math.sin(a) * d,
        rnd() * 0.4,
        i % 2 ? "#fff7dd4a" : "#110d1157",
      );
    }
    for (let i = 0; i < 12; i++) {
      g.rotate(Math.PI / 6);
      line(0, -r, 0, -r + 1.3, "#f3dbb878", 0.35);
    }
    const red = state.san < 0;
    const extreme = isSanityLimit(state.san);
    digits(
      state.san,
      0,
      0,
      Math.min(c.sanFont, 39 / String(state.san).length),
      red ? (extreme ? "#ff3933" : "#ff9991") : (extreme ? "#ecfcff" : "#a5b9ff"),
      red ? "#420907" : "#132039",
      red ? "#ff3426" : "#47acff",
    );
    g.restore();
  }

  function vitals(state) {
    digits(
      state.hp,
      c.pos.hp.x,
      c.pos.hp.y,
      Math.min(c.hpFont, 56 / String(state.hp).length),
      "#ef4b20",
      "#260f08",
      "#ff542875",
    );
    if (state.san != null) sanity(state);
  }
  function badge(value, x, y, side) {
    const n = Math.round(value);
    const length = String(n).length;
    const height = Math.min(12, 21 / length);
    // 数字贴齐图标两侧，多位数向内延伸，避免与相邻状态连读。
    const dx = 12 - length * height / 4;
    digits(n, x + side * dx, y + 6, height, side < 0 ? "#fff0c7" : "#fff0d4", "#2a211c", "#fff2b466");
  }
  return { ring, vitals, badge, poly, circle, line, gradient, random, halo };
}
