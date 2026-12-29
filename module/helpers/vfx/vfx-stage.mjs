/**
 * vfx-stage.mjs —— 攻击特效在 Foundry 里的舞台
 *
 * 一块铺满视口的 canvas，**每帧**按 canvas.stage 的世界变换重投影，
 * 所以特效存的是世界坐标、跟着地图平移缩放走，放大时也不糊
 *（挂进 #hud 让 Foundry 用 CSS 缩放的话，位图会被拉花）。
 *
 * 【为什么按罪孽分成好几块画布】
 * 罪孽色靠色相旋转实现，而 CSS filter 是**整块画布**的属性。攻守两方同时
 * 在中点对撞时要各染各的色，就必须分开画。所以按罪孽各留一块，用到才建。
 *
 * 【为什么不动镜头】
 * 震动只作用在特效自己身上（见 attack-vfx.mjs 的 draw）。接 canvas.stage.pivot
 * 会跟玩家的平移打架，异常一次就永久偏，而且每个客户端视野不同、震幅不一。
 *
 * 对外三个入口，都由 ClashVFX 广播后在各客户端调用：
 *   VfxStage.strike(...)  一次攻击（可连挥）
 *   VfxStage.clash(...)   一次交锋对撞
 *   VfxStage.clear()      清场（脱战 / 关闭演出）
 */

import { ClashTotalFX } from "../clash-total-fx.mjs";
import { currentTempo } from "../clash-tempo.mjs";
import { TokenActions } from "../token-actions.mjs";
import { loadEffect } from "./lab-library.mjs";
import { AttackVFX, sinFilter } from "./attack-vfx.mjs";

const NS = "limbusCompany_FVTT";

export class VfxStage {

  /** 罪孽 → { canvas, engine }；用到哪个罪孽才建哪块 */
  static _decks = new Map();
  static _root = null;
  static _generation = 0; // 清场时作废待解码的工程和延迟挥击

  /* ─── 设置读取 ─────────────────────────────────────────────────────────── */

  /** 世界设定【演出特效】：full / lite / off */
  static get level() {
    try { return game.settings.get(NS, "vfxLevel") ?? "full"; }
    catch { return "full"; }
  }

  /** 客户端设定【特效震动】：只抖特效自己，不动镜头 */
  static get shakeOn() {
    try { return game.settings.get(NS, "vfxShake") !== false; }
    catch { return true; }
  }

  /**
   * 特效整体缩放。招式是按「一格 100px」画的，所以跟着场景格子走——
   * 不然一格 50px 的场景里，一刀能扫掉半张地图。
   */
  static get scale() {
    let k = 1;
    try { k = game.settings.get(NS, "vfxScale") ?? 1; } catch { /* 用默认 */ }
    const grid = canvas?.grid?.size ?? 100;
    return (grid / 100) * k;
  }

  static get enabled() { return this.level !== "off" && !!canvas?.ready; }

  /* ─── 图层 ─────────────────────────────────────────────────────────────── */

  static _mount() {
    if (this._root?.isConnected) return this._root;
    const el = document.createElement("div");
    el.id = "limbus-vfx-stage";
    // 盖在画布之上、界面之下；一律不吃鼠标
    Object.assign(el.style, {
      position: "fixed", inset: "0", pointerEvents: "none", zIndex: "60",
    });
    document.body.appendChild(el);
    this._root = el;
    this._decks.clear();
    return el;
  }

  /** 取（或建）某个罪孽的那块画布 */
  static _deck(sin) {
    const key = sin || "default";
    const hit = this._decks.get(key);
    if (hit?.canvas?.isConnected) return hit;

    const root = this._mount();
    const cv = document.createElement("canvas");
    Object.assign(cv.style, {
      position: "absolute", inset: "0", width: "100%", height: "100%",
      pointerEvents: "none",
    });
    // 色相旋转：白色芯不受影响，所以高光始终是白的
    if (sin) cv.style.filter = sinFilter(sin);
    root.appendChild(cv);

    const engine = new WorldAttackVFX(cv);
    engine.scale = this.scale;
    engine.garnishOn = true;
    const deck = { canvas: cv, engine };
    this._decks.set(key, deck);
    return deck;
  }

  static clear() {
    TokenActions.clear();
    this._generation++;
    for (const { engine } of this._decks.values()) {
      engine.clear();
      engine.sparksList = [];
    }
  }

  static destroy() {
    TokenActions.clear();
    this._generation++;
    for (const { engine } of this._decks.values()) engine.destroy();
    this._decks.clear();
    this._root?.remove();
    this._root = null;
  }

  /* ─── 播放 ─────────────────────────────────────────────────────────────── */

  // 简化档继续使用原有的轻量命中效果，完整档才解码工程。
  static async _resolve(ref, category) {
    if (this.level !== "full") return null;
    try {
      return await loadEffect(ref, category);
    } catch (err) {
      console.warn("技能特效读取失败，使用原版演出", err);
      return null;
    }
  }

  static _play(project, sin, category, x, y, aim, tokenScale = 1, roll) {
    // 自定义特效保留作者配色，避开罪孽画布的整层色相旋转。
    const { engine } = this._deck(project ? "" : sin);
    engine.scale = this.scale;
    engine.aim = aim;
    engine.speed = 1 / currentTempo();
    engine.vfxLevel = this.level;
    engine.g.shake.amp = this.shakeOn ? 7 : 0;
    if (project) engine.playProject(project, x, y, aim, tokenScale);
    else engine.play(category, x, y, roll);
    return { engine, hit: project?.hit ?? this._contactMs(engine) };
  }

  /** 在目标世界坐标连挥，编辑器圆形 Token 的直径对应目标宽度。 */
  static async strike({ sin, category = "slash", x, y, aim = 0, swings = 1, fx, tokenScale = 1, motion, onContact }) {
    if (!this.enabled) return;
    const generation = this._generation;
    const n = Math.max(1, Math.min(8, swings | 0));
    // 兼容旧版单个引用。新版每次挥击单独抽取，所有客户端按相同顺序播放。
    const refs = Array.from({ length: n }, (_, j) => Array.isArray(fx) ? fx[j] : fx);
    // 多骰的斩击特效逐道播放，但独立命中动作属于整次伤害结算。
    const singleHit = motion && TokenActions.hasHit(motion.a);
    const projects = await Promise.all(refs.map(ref => this._resolve(ref, category)));
    const tempo = currentTempo();
    const spacing = this.level === "lite" ? 90 : 135;
    let finish = 0;
    for (let j = 0; j < n; j++) {
      if (j) await this._wait(spacing * tempo);
      if (generation !== this._generation || !this.enabled) {
        for (const fx of projects.slice(j)) fx?.dispose?.();
        return;
      }
      // 手动定位的视频每击对准同一个锚点，原版刀光保留错开效果。
      const k = projects[j]?.video ? 0 : (j - (n - 1) / 2) * 13 * this.scale;
      const {hit} = this._play(projects[j], sin, category, x + Math.sin(aim) * k,
        y - Math.cos(aim) * k, aim, tokenScale, refs[j]?.roll);
      if (motion && (!singleHit || j === 0)) {
        TokenActions.pair({...motion, attack: (motion.attack ?? 0) + j}, hit, tempo);
      }
      finish = Math.max(finish, j * spacing + hit);
    }
    if (motion) {
      await this._wait((finish - (n - 1) * spacing) * tempo);
      if (generation !== this._generation || !this.enabled) return;
      onContact?.();
      await this._wait(160 * tempo);
    }
  }

  static _wait(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }

  /** 双方同时起手，按各自工程中的命中时间安排火花与破币。 */
  static async clash({ sinA, sinD, catA = "slash", catD = "slash", fxA, fxD, x, y, aim = 0, coin = false, motion, onContact }) {
    if (!this.enabled) return;
    const generation = this._generation;
    const [atk, def] = await Promise.all([this._resolve(fxA, catA), this._resolve(fxD, catD)]);
    if (generation !== this._generation || !this.enabled) {
      atk?.dispose?.();
      def?.dispose?.();
      return;
    }
    const a = this._play(atk, sinA, catA, x, y, aim, 1, fxA?.roll);
    const d = this._play(def, sinD, catD, x, y, aim + Math.PI, 1, fxD?.roll);
    const tempo = currentTempo();
    const hit = Math.max(a.hit, d.hit);
    if (motion) {
      ClashTotalFX.holdForMotion((hit + 160) * tempo);
      TokenActions.pair(motion, hit, tempo, true);
    }
    await this._wait(hit * tempo);
    if (generation !== this._generation || !this.enabled) return;
    onContact?.();
    a.engine.clashAt(x, y, aim, { side: -1, power: 1.05 });
    d.engine.clashAt(x, y, aim, { side: 1, coin, power: 0.95 });
    if (motion) await this._wait(160 * tempo);
  }

  /** 这一发实际打中的时刻（毫秒）。招式各不相同，火花必须踩在那一帧上 */
  static _contactMs(fx) {
    const h = fx.effects.at(-1)?.hits?.[0];
    if (!h) return 90;
    return (h.at ?? 0) + (h.family === "slash" ? fx.contact(h) : (h.contactAt ?? 60));
  }
}

/**
 * 世界坐标版：每帧把画布的基础变换换成 canvas.stage 的世界变换，
 * 于是 effects 里存的 x/y 直接就是世界坐标，平移缩放全自动跟随。
 */
class WorldAttackVFX extends AttackVFX {

  /**
   * fit 原本按画布尺寸算（调参台是固定舞台）。到了场景里应该跟着格子走，
   * 否则同一招在不同缩放的场景里大小乱跳。
   */
  get fit() { return this.scale; }

  // 复用 AttackVFX 的帧循环、清场和世界坐标变换。每一击独立保存朝向。
  playProject(project, x, y, aim, tokenScale) {
    if (this.effects.length >= 12) this.effects.shift().project?.dispose?.();
    project.play?.(this.speed).catch(err => {
      if (err.name !== "AbortError") console.warn("技能视频播放失败", err);
    });
    this.effects.push({
      project, x, y, aim, start: this.time, duration: project.duration ?? 1000,
      scale: this.scale * 100 * tokenScale / project.size,
    });
    if (!this.raf) {
      this.last = performance.now();
      this.raf = requestAnimationFrame(this.tick);
    }
  }

  drawSequence(e, age, preview) {
    if (!e.project) return super.drawSequence(e, age, preview);
    const c = this.ctx;
    c.save();
    c.translate(e.x, e.y);
    // WebM 默认向右，反向时只水平镜像，保持画面直立。
    if (e.project.video) c.scale(Math.cos(e.aim) < -1e-6 ? -1 : 1, 1);
    else c.rotate(e.aim);
    c.scale(e.scale, e.scale);
    const transform = c.getTransform();
    e.project.render(c, age, Math.hypot(transform.a, transform.b), this.g.shake.amp > 0);
    c.restore();
  }

  draw() {
    const c = this.ctx;
    if (!c) return;
    // 先用单位变换清干净整块位图，再换成世界变换
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, this.canvas.width, this.canvas.height);

    const t = canvas?.stage?.worldTransform;
    if (!t) return;
    const k = this.dpr;
    c.setTransform(t.a * k, t.b * k, t.c * k, t.d * k, t.tx * k, t.ty * k);

    // LAB 自带命中图层，沿用震动开关，避免再次生成原版光环与粒子。
    for (const e of this.effects) {
      if (!e.project || e.project.ownShake || e.contacted || this.time - e.start < e.project.hit) continue;
      e.contacted = true;
      this.shake = Math.max(this.shake, this.g.shake.amp / 10);
    }
    const ready = !!this.g;
    c.save();
    if (ready && this.garnishOn && this.shake > 0.004) {
      // 只抖特效自己：这一层平移在世界变换之内，镜头一动不动
      const n = performance.now(), s = this.shake;
      const inv = 1 / (canvas?.stage?.scale?.x || 1);   // 抖动幅度按屏幕像素算
      c.translate(Math.sin(n * 0.091) * this.g.shake.amp * 1.5 * s * inv,
                  Math.cos(n * 0.139) * this.g.shake.amp * s * inv);
    }
    for (const e of this.effects) this.drawSequence(e, this.time - e.start, false);
    if (ready && this.garnishOn) this.drawGarnish();
    c.restore();
  }
}
