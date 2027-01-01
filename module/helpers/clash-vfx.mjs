import { viewedLevelId } from "./scene-level.mjs";
/**
 * clash-vfx.mjs — 拼点小特效（破币 / 瞬移）
 *
 * 两种特效，都是纯 DOM + CSS，不依赖任何图片素材：
 *   ① 破币：两圈空心圆由小扩大淡出，上层再炸一圈火花。
 *      炸在场上两个 token 的正中间——刀剑相击的那一点，画在 #hud 层。
 *   ② 瞬移：沿"起点 → 终点"拉一束风线，起点留一个残影圆环。
 *      画在 #hud 层（画布坐标），跟着画布平移缩放走。
 *
 * 三者都由某一台机器（多数时候是 GM）驱动，需要广播给所有人。
 */

import { currentTempo } from "./clash-tempo.mjs";
import { TokenActions } from "./token-actions.mjs";
import { VfxStage } from "./vfx/vfx-stage.mjs";

export class ClashVFX {

  /** 系统 socket 频道（与 ClashManager 共用同一条） */
  static SOCKET = "system.limbusCompany_FVTT";

  /** 总开关 */
  static ENABLED = true;

  static _emit(payload) {
    const levelId = viewedLevelId();
    if (levelId) payload = { ...payload, sceneId: canvas.scene?.id, levelId };
    try { game.socket?.emit?.(this.SOCKET, payload); } catch (err) { /* 单机或断线时忽略 */ }
  }

  /* ─── 图层 ────────────────────────────────────────────────────────────── */

  /** 画布坐标层（瞬移用，挂进 #hud，由 canvas.hud.align() 带着走） */
  static _canvasLayer = null;
  static _hudLayer() {
    if (this._canvasLayer?.isConnected) return this._canvasLayer;
    const hud = document.getElementById("hud");
    if (!hud) return null;
    const el = document.createElement("div");
    el.id = "limbus-clash-vfx-canvas";
    el.className = "lcvfx-layer";
    hud.appendChild(el);
    this._canvasLayer = el;
    return el;
  }

  /** 屏幕坐标层（角色卡 / 快捷 HUD 上的特效用，挂在 body 上） */
  static _screenLayer = null;
  static _uiLayer() {
    if (this._screenLayer?.isConnected) return this._screenLayer;
    const el = document.createElement("div");
    el.id = "limbus-clash-vfx-screen";
    el.className = "lcvfx-layer";
    document.body.appendChild(el);
    this._screenLayer = el;
    return el;
  }

  static _autoRemove(el, extraMs = 400) {
    el.addEventListener("animationend", () => el.remove());
    setTimeout(() => el.remove(), extraMs + 2000);
  }

  /* ─── ① 破币：空心圆 + 火花 ──────────────────────────────────────────── */

  /**
   * 在画布坐标处炸一朵（两个 token 的正中间）。
   * @param {{x: number, y: number}} point 画布坐标
   */
  static burst(point) {
    if (!this.ENABLED || !point) return;
    const layer = this._hudLayer();
    if (!layer) return;
    const { x, y } = point;
    // 尺寸跟着格子走，缩放画布时不会忽大忽小
    const size = (canvas?.grid?.size ?? 100) * this.BURST_SCALE;

    for (const cls of ["lcvfx-ring", "lcvfx-ring lcvfx-ring--inner"]) {
      const ring = document.createElement("div");
      ring.className = cls;
      ring.style.left = `${x}px`;
      ring.style.top  = `${y}px`;
      ring.style.width = ring.style.height = `${size}px`;
      this._autoRemove(ring);
      layer.appendChild(ring);
    }

    const n = this.SPARK_COUNT;
    if (n <= 0) return;
    const box = document.createElement("div");
    box.className = "lcvfx-sparks";
    box.style.left = `${x}px`;
    box.style.top  = `${y}px`;
    for (let i = 0; i < n; i++) {
      const s = document.createElement("div");
      s.className = "lcvfx-spark";
      // 均匀分布再加一点随机，免得看着像时钟刻度
      s.style.setProperty("--a", `${(360 / n) * i + (Math.random() * 20 - 10)}deg`);
      s.style.setProperty("--d", `${size * 0.5 * (0.7 + Math.random() * 0.6)}px`);
      s.style.width = `${size * 0.32}px`;
      s.style.animationDelay = `${Math.random() * 60}ms`;
      box.appendChild(s);
    }
    layer.appendChild(box);
    setTimeout(() => box.remove(), 1600);
  }

  /**
   * 在屏幕坐标处炸一朵（界面元素用，比如 6bag 里被丢弃的技能）。
   * @param {number} x  clientX
   * @param {number} y  clientY
   * @param {number} size 圆环直径（px）
   */
  static burstAt(x, y, size = 90) {
    if (!this.ENABLED) return;
    const layer = this._uiLayer();
    if (!layer) return;

    for (const cls of ["lcvfx-ring", "lcvfx-ring lcvfx-ring--inner"]) {
      const ring = document.createElement("div");
      ring.className = cls;
      ring.style.left = `${x}px`;
      ring.style.top  = `${y}px`;
      ring.style.width = ring.style.height = `${size}px`;
      this._autoRemove(ring);
      layer.appendChild(ring);
    }

    const n = this.SPARK_COUNT;
    if (n <= 0) return;
    const box = document.createElement("div");
    box.className = "lcvfx-sparks";
    box.style.left = `${x}px`;
    box.style.top  = `${y}px`;
    for (let i = 0; i < n; i++) {
      const sp = document.createElement("div");
      sp.className = "lcvfx-spark";
      sp.style.setProperty("--a", `${(360 / n) * i + (Math.random() * 20 - 10)}deg`);
      sp.style.setProperty("--d", `${size * 0.5 * (0.7 + Math.random() * 0.6)}px`);
      sp.style.width = `${size * 0.32}px`;
      sp.style.animationDelay = `${Math.random() * 60}ms`;
      box.appendChild(sp);
    }
    layer.appendChild(box);
    setTimeout(() => box.remove(), 1600);
  }

  /** 在某个 DOM 元素中心炸一朵（尺寸默认取元素外接尺寸的 1.4 倍） */
  static burstOnElement(el, scale = 1.4) {
    const node = el?.jquery ? el[0] : el;
    if (!node?.getBoundingClientRect) return;
    const r = node.getBoundingClientRect();
    if (!r.width && !r.height) return;
    this.burstAt(r.left + r.width / 2, r.top + r.height / 2, Math.max(r.width, r.height) * scale);
  }

  /** 火花数量 / 整体尺寸相对格子的倍数（其余参数在 CSS 变量里） */
  static SPARK_COUNT = 10;
  static BURST_SCALE = 1.5;

  /** 破币特效 + 广播给其他客户端 */
  static broadcastBurst(point) {
    this.burst(point);
    this._emit({ type: "clashVfx", kind: "burst", point });
  }

  /** 两个 Actor 的 token 连线中点——刀剑相击的那一点 */
  static midPoint(a, b) {
    const pa = this.centerOf(a), pb = this.centerOf(b);
    if (!pa || !pb) return null;
    return { x: (pa.x + pb.x) / 2, y: (pa.y + pb.y) / 2 };
  }

  /* ─── ② 瞬移：风线 + 残影 ────────────────────────────────────────────── */

  /**
   * 从 from 疾驰到 to（均为画布坐标）。
   */
  static dash(from, to) {
    if (!this.ENABLED) return;
    const layer = this._hudLayer();
    if (!layer || !from || !to) return;

    // 起点残影
    const ghost = document.createElement("div");
    ghost.className = "lcvfx-ghost";
    ghost.style.left = `${from.x}px`;
    ghost.style.top  = `${from.y}px`;
    const size = canvas?.grid?.size ?? 100;
    ghost.style.width = ghost.style.height = `${size}px`;
    this._autoRemove(ghost);
    layer.appendChild(ghost);

    // 风线
    const dx = to.x - from.x, dy = to.y - from.y;
    const len = Math.hypot(dx, dy);
    if (len < 1) return;
    const dash = document.createElement("div");
    dash.className = "lcvfx-dash";
    dash.style.left = `${from.x}px`;
    dash.style.top  = `${from.y}px`;
    dash.style.width = `${len}px`;
    dash.style.transform = `rotate(${Math.atan2(dy, dx) * 180 / Math.PI}deg)`;

    const n = this.WIND_LINES;
    for (let i = 0; i < n; i++) {
      const w = document.createElement("div");
      w.className = "lcvfx-wind";
      const off = (i / Math.max(1, n - 1) - 0.5) * this.WIND_SPREAD;
      const seg = len * (0.55 + Math.random() * 0.45);
      w.style.top   = `${off}px`;
      w.style.width = `${seg}px`;
      w.style.left  = `${Math.random() * (len - seg)}px`;
      w.style.animationDelay = `${Math.random() * 90}ms`;
      dash.appendChild(w);
    }
    layer.appendChild(dash);
    setTimeout(() => dash.remove(), 1600);
  }

  /** 风线条数与散布范围（其余参数在 CSS 变量里） */
  static WIND_LINES  = 9;
  static WIND_SPREAD = 46;

  /** 瞬移特效 + 广播给其他客户端 */
  static broadcastDash(from, to) {
    this.dash(from, to);
    this._emit({ type: "clashVfx", kind: "dash", sceneId: canvas.scene?.id, from, to });
  }

  /* ─── 容量扩散：累计 TOTAL 与 +N ────────────────────────────────────── */

  // 注：累计 TOTAL 改用 ClashTotalFX 的左下角黑条（与拼点演出同一套），此处不再重复实现。

  /** 目标处飘出 +N（画布坐标） */
  static plus(point, value) {
    if (!this.ENABLED || !point) return;
    const layer = this._hudLayer();
    if (!layer) return;
    const el = document.createElement("div");
    el.className = "lcvfx-plus";
    el.style.left = `${point.x}px`;
    el.style.top  = `${point.y}px`;
    el.textContent = `+${value}`;
    layer.appendChild(el);
    setTimeout(() => el.remove(), 700);
  }

  /* 广播版本：容量扩散由发起方驱动，其他客户端跟着演 */
  static broadcastPlus(point, value) {
    this.plus(point, value);
    this._emit({ type: "clashVfx", kind: "plus", point, value });
  }

  /* ─── 镜头 ────────────────────────────────────────────────────────────── */

  /** 把镜头推到某个画布坐标（缩放保持不变） */
  static panTo(point) {
    if (!point || !canvas?.ready) return;
    canvas.animatePan({ x: point.x, y: point.y, duration: this.PAN_MS });
  }
  static PAN_MS = 420;

  /** 镜头推移 + 广播（拼点开场把镜头给进攻方） */
  static broadcastPan(point) {
    this.panTo(point);
    this._emit({ type: "clashVfx", kind: "pan", point });
  }

  /* ─── ③ 攻击特效（招式本体，见 vfx/attack-vfx.mjs）──────────────────── */

  static _motion(a, b, opt) {
    const source = this._tokenOf(a), target = this._tokenOf(b);
    if (!source || !target) return;
    return {
      a: source.id, b: target.id, attack: opt.attack ?? 0,
      loser: opt.loser === "atk" ? source.id : opt.loser === "def" ? target.id : null,
      defense: opt.defense, rangedA: !!opt.rangedA, rangedB: !!opt.rangedB,
    };
  }

  // 网络只传场景和 Token ID、动作序号与已经算好的位移。动作图由各端读取本地文档。
  static _broadcast(kind, data) {
    const msg = { type: "clashVfx", sceneId: canvas.scene?.id, kind, data };
    this._emit(msg);
    return this._play(msg);
  }

  static async _play({kind, data}) {
    try {
      if (kind === "face") TokenActions.preparePair(data);
      else if (kind === "slide") TokenActions.slide(data);
      else if (kind === "reaction" && VfxStage.enabled) {
        const tempo = currentTempo();
        TokenActions.pair(data, 145, tempo);
        await VfxStage._wait((data.defense === "dodge" ? 405 : 305) * tempo);
      }
      else if (kind === "clashHit" || kind === "strike") {
        const onContact = data.burst ? () => this.burst(data.burst) : null;
        if (kind === "clashHit") await VfxStage.clash({...data, onContact});
        else await VfxStage.strike({...data, onContact});
      }
    } catch (err) {
      console.warn("Token 演出失败，继续结算", err);
    }
  }

  static broadcastFacing(first, second) {
    if (!first || !second || !VfxStage.enabled) return;
    return this._broadcast("face", { a: first.id, b: second.id });
  }

  static broadcastMove(token, to, kind, ms) {
    return this._broadcast("slide", {id:token.id, from:{x:token.center.x,y:token.center.y},to,kind,ms});
  }

  static broadcastReaction(attacker, defender, defense, rangedA) {
    if (!VfxStage.enabled) return;
    const data = this._motion(attacker,defender,{defense,rangedA});
    if (data) return this._broadcast("reaction", data);
  }

  /**
   * 一次交锋：攻守双方同时朝中点挥出，兵器在那里撞上。
   * 破币默认只在对抗**结束**那一次——规则书里赢家是在对抗结束时才砸掉输家一枚币。
   */
  static broadcastClash(atkActor, defActor, opt = {}) {
    const point = this.midPoint(atkActor, defActor);
    if (!point) return;
    const payload = {
      x: point.x, y: point.y,
      aim: this.angleBetween(atkActor, defActor),
      sinA: opt.sinA ?? "", sinD: opt.sinD ?? "",
      catA: opt.catA ?? "slash", catD: opt.catD ?? "slash",
      fxA: opt.fxA, fxD: opt.fxD,
      coin: !!opt.coin,
    };
    if (opt.burst) payload.burst = point;
    payload.motion = this._motion(atkActor, defActor, opt);
    return this._broadcast("clashHit", payload);
  }

  /**
   * 最后一击：朝目标挥 swings 次（= 骰式里的骰子数量）。
   * @param {Actor} atkActor @param {Actor} tgtActor
   */
  static broadcastStrike(atkActor, tgtActor, opt = {}) {
    const to = this._tokenOf(tgtActor);
    if (!to) return;
    const payload = {
      x: to.center.x, y: to.center.y,
      aim: this.angleBetween(atkActor, tgtActor),
      sin: opt.sin ?? "", category: opt.category ?? "slash",
      swings: opt.swings ?? 1, fx: opt.fx,
      tokenScale: (to.w || canvas.grid.size) / canvas.grid.size,
    };
    if (opt.burst) payload.burst = this.midPoint(atkActor,tgtActor);
    payload.motion = this._motion(atkActor, tgtActor, {...opt, loser: "def"});
    return this._broadcast("strike", payload);
  }

  /** 攻方 → 目标的朝向；取不到 token 时朝右，至少不会画反 */
  static angleBetween(from, to) {
    const a = this.centerOf(from), b = this.centerOf(to);
    if (!a || !b) return 0;
    return Math.atan2(b.y - a.y, b.x - a.x);
  }

  /** 取某个 Actor 在当前场景 token 的中心点 */
  static centerOf(actor) {
    const tok = this._tokenOf(actor);
    return tok ? { x: tok.center.x, y: tok.center.y } : null;
  }

  static _tokenOf(actor) {
    if (!actor || !canvas?.ready) return null;
    return TokenActions.tokenOf(actor);
  }

  /* ─── socket ──────────────────────────────────────────────────────────── */

  static handleSocketMsg(msg) {
    if (msg?.type !== "clashVfx" || (msg.sceneId && msg.sceneId !== globalThis.canvas?.scene?.id)) return;
    if (msg.levelId && msg.levelId !== viewedLevelId()) return;
    if (msg.kind === "burst") this.burst(msg.point);
    else if (msg.kind === "dash") this.dash(msg.from, msg.to);
    else if (msg.kind === "pan") this.panTo(msg.point);
    else if (msg.kind === "plus") this.plus(msg.point, msg.value);
    else if (msg.data) return this._play(msg);
  }
}
