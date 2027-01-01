import { onViewedLevel } from "./scene-level.mjs";
import { clearAllBuffEffects, clearBuffEffects, placeBuffEffects, syncBuffEffects } from "./token-buff-effects.mjs";
import { isWebm, openWebmVideo, unloadVideo } from "./buff-media.mjs";
import { isUnit } from "./actor-types.mjs";
import { gifSpeed, isActionGif, loadActionGif } from "./action-gif.mjs";
import { ClashTotalFX } from "./clash-total-fx.mjs";
import { currentTempo } from "./clash-tempo.mjs";

const NS = "limbusCompany_FVTT";
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const smooth = (t) => t * t * (3 - 2 * t);
const loaded = new WeakMap();
const running = new Map();

// 立绘统一朝右。只镜像 Token 的图像层，生命环、状态文字和文档坐标不跟着翻转。
// 动作结束后仍保留面对对手的闲置姿势，下一场交锋重新计算左右。
const facings = new Map();
const lastX = new WeakMap();

function horizontalFacing(token, dx) {
  // 正上、正下没有水平分量，沿用上一次朝向（包括原图已有的水平镜像）。
  return Math.sign(dx) || facings.get(token)?.direction || Math.sign(token.mesh?.scale?.x) || 1;
}

// 读取原生移动每一段的横坐标，不使用位移演出临时移动的 mesh，也不修改文档。
function trackMovement(token) {
  const x = token.document?.x;
  if (!Number.isFinite(x)) return;
  const previous = lastX.get(token);
  if (previous === x) return;
  lastX.set(token, x);
  // 击退时文档会先落到终点，朝向仍由对抗动作控制。
  if (previous === undefined || running.has(token) || !isUnit(token.actor) || !TokenActions.enabled) return;
  faceIdle(token, horizontalFacing(token, x - previous));
}

function faceIdle(token, direction) {
  const mesh = token?.mesh;
  if (!direction || token.visible === false || mesh?.destroyed || !mesh?.scale?.x) return;
  const previous = facings.get(token);
  if (previous?.mesh !== mesh) {
    facings.set(token, { mesh, original: Math.sign(mesh.scale.x), direction });
  } else previous.direction = direction;
  mesh.scale.x = Math.abs(mesh.scale.x) * direction;
}

function resetFacing(token) {
  const entry = facings.get(token);
  if (!entry) return;
  facings.delete(token);
  const { mesh, original } = entry;
  if (!mesh.destroyed && mesh === token.mesh) mesh.scale.x = Math.abs(mesh.scale.x) * original;
}

export function actionSet(doc) {
  return doc?.flags?.[NS]?.tokenActions ?? doc?.actor?.prototypeToken?.flags?.[NS]?.tokenActions ?? {};
}

// null 表示使用 Token 原本的纹理，保留其缩放、翻转、动态环和第三方模块效果。
export function actionSlot(set, kind, index = 0) {
  if (kind === "attack") {
    const rows = Array.isArray(set.attacks) ? set.attacks.filter((r) => r?.src) : [];
    return rows.length ? rows[index % rows.length] : null;
  }
  return set[kind]?.src ? set[kind] : null;
}

// 每个 Token 独立预载，复用自己的解码器。同源的两个 Token 不会互相倒带。
const clips = new Map();
function clipFor(token, src) {
  let cache = clips.get(token);
  if (!cache) clips.set(token, (cache = new Map()));
  if (!cache.has(src)) {
    const entry = { controller: new AbortController() };
    cache.set(src, entry);
    const { signal } = entry.controller;
    openWebmVideo(src, signal).then(video => {
      if (signal.aborted) return unloadVideo(video);
      entry.video = video;
      entry.duration = video.duration * 1000;
    }).catch(error => {
      if (!signal.aborted) console.warn("Token WebM 加载失败，沿用闲置", error);
    });
  }
  const entry = cache.get(src);
  return entry.video ? entry : null;
}

function rewind(state) {
  const video = state.video;
  if (!video) return;
  state.video = null;
  video.pause();
  video.currentTime = 0;
}

function clearClips(token) {
  const entries = clips.get(token);
  if (!entries) return;
  clips.delete(token);
  for (const entry of entries.values()) {
    entry.controller.abort();
    entry.texture?.destroy(true);
    unloadVideo(entry.video);
  }
}

function textureFor(token, slot) {
  if (!slot?.src) return null;
  if (isWebm(slot.src)) return clipFor(token, slot.src);
  let cache = loaded.get(token);
  if (!cache) loaded.set(token, (cache = new Map()));
  if (!cache.has(slot.src)) {
    const loader = globalThis.foundry?.canvas?.loadTexture ?? globalThis.loadTexture;
    cache.set(slot.src, null);
    if (isActionGif(slot.src)) {
      loadActionGif(slot.src)
        .then((gif) => cache.set(slot.src, gif))
        .catch((error) => console.warn("Token GIF 加载失败", error));
      return null;
    }
    // 解码不阻塞判定。加载失败或这次出手已结束时绝不覆盖当前立绘。
    Promise.resolve()
      .then(() => (loader ? loader(slot.src) : PIXI.Assets.load(slot.src)))
      .then((tex) => {
        if (tex?.width && tex?.height) cache.set(slot.src, tex);
      })
      .catch(() => {});
  }
  return cache.get(slot.src);
}

function tokenById(id) {
  const tokens = globalThis.canvas?.tokens;
  const token = tokens?.get?.(id) ?? tokens?.placeables?.find(t => t.id === id);
  return token && onViewedLevel(token) ? token : null;
}

function refreshEffects(token) {
  const rows = actionSet(token.document).buffEffects;
  if (!rows?.length || !token.mesh || !isUnit(token.actor) || !TokenActions.enabled) return clearBuffEffects(token);
  const position = running.get(token)?.position ?? token.center;
  syncBuffEffects(token, rows, position.x, position.y);
}

function stop(token) {
  const state = running.get(token);
  if (!state) return;
  running.delete(token);
  clearTimeout(state.timeout);
  cancelAnimationFrame(state.raf);
  const { mesh, sprite, anchor, rendered } = state;
  if (sprite && !sprite.destroyed) {
    sprite.parent?.removeChild(sprite);
    sprite.destroy({ texture: false, baseTexture: false });
  }
  rewind(state);
  state.gifTexture?.destroy(true);
  if (!mesh.destroyed) {
    if (state.hidden) mesh.renderable = rendered;
    if (!token.destroyed && token.mesh === mesh) {
      const c = token.center;
      mesh.position.set(c.x + anchor.x, c.y + anchor.y);
      placeBuffEffects(token, c.x, c.y);
      const ring = token._limbusRing;
      if (ring?._inPrimary && !ring.destroyed) ring.position.set(c.x, c.y);
    }
  }
}

// 仅驱动显示层，不改 TokenDocument 的图像、碰撞中心、视野或触发区域。
// 每个 Token 最多持有一个动作；被下一招打断时同步清掉旧图，防止延迟回写。
function animate(token, duration, sample) {
  if (!token?.mesh?.position || token.destroyed || !globalThis.requestAnimationFrame) return;
  stop(token);
  if (token.visible === false || token.mesh.renderable === false) return;
  const mesh = token.mesh,
    start = performance.now(),
    set = actionSet(token.document);
  const state = {
    mesh,
    rendered: mesh.renderable,
    anchor: { x: mesh.position.x - token.center.x, y: mesh.position.y - token.center.y },
  };
  running.set(token, state);
  function draw() {
    if (running.get(token) !== state) return;
    try {
      if (
        !canvas.ready ||
        token.destroyed ||
        mesh.destroyed ||
        token.mesh !== mesh ||
        !onViewedLevel(token) ||
        token.visible === false ||
        mesh.visible === false
      )
        return stop(token);
      const elapsed = Math.max(0, performance.now() - start);
      const { x, y, kind, attack = 0, face = 1 } = sample(Math.min(duration, elapsed));
      if (elapsed >= duration) {
        const atRest = Math.hypot(token.center.x - x, token.center.y - y) < 1;
        if (state.hitEnd ? !atRest || elapsed >= state.hitEnd : atRest) return stop(token);
      }
      const slot = actionSlot(set, kind, attack);
      let texture = textureFor(token, slot);
      if (state.slot !== slot) {
        rewind(state);
        state.slot = slot;
        state.since = elapsed;
      }
      if (texture && (texture.video || isActionGif(slot.src))) {
        // 命中只播一轮，可在前探结束后继续播放，不阻塞结算。新动作优先。
        if (kind === "hit" && !state.hitEnd) {
          state.since = elapsed;
          state.hitEnd = elapsed + texture.duration / gifSpeed(slot.speed);
          clearTimeout(state.timeout);
          state.timeout = setTimeout(
            () => {
              if (running.get(token) === state) stop(token);
            },
            Math.max(duration, state.hitEnd) - elapsed + 450,
          );
        }
      }
      if (texture?.video) {
        const clip = texture;
        if (state.video !== clip.video) {
          state.video = clip.video;
          clip.video.playbackRate = gifSpeed(slot.speed);
          clip.texture ??= PIXI.Texture.from(clip.video);
          clip.video.play().catch(error => {
            if (state.video === clip.video && running.get(token) === state && error.name !== "AbortError") {
              console.warn("Token WebM 播放失败，沿用闲置", error);
              stop(token);
            }
          });
        }
        texture = clip.texture;
      } else if (texture && isActionGif(slot.src)) {
        if (state.gif !== texture) {
          state.gifTexture?.destroy(true);
          state.gif = texture;
          state.player = texture.create();
          state.gifTexture = PIXI.Texture.from(state.player.canvas);
        }
        texture = state.gifTexture;
        if (
          state.player.seek(Math.min(elapsed, (state.hitEnd ?? Infinity) - 0.01) - state.since, slot.speed)
        ) {
          (texture.source ?? texture.baseTexture).update();
        }
      }
      mesh.position.set(x + state.anchor.x, y + state.anchor.y);
      state.position = { x, y };
      placeBuffEffects(token, x, y);
      const ring = token._limbusRing;
      if (ring?._inPrimary && !ring.destroyed) ring.position.set(x, y);
      if (texture && canvas.primary && globalThis.PIXI?.Sprite) {
        if (!state.sprite) {
          const sprite = (state.sprite = new PIXI.Sprite(texture));
          sprite.anchor.set(0.5, 1);
          sprite.eventMode = "none";
          sprite.sortLayer = mesh.sortLayer ?? 700;
          sprite.sort = mesh.sort ?? 0;
          sprite.elevation = token.document.elevation ?? 0;
          canvas.primary.addChild(sprite);
        }
        const sprite = state.sprite;
        sprite.texture = texture;
        const scale =
          (token.h *
            (Math.abs(token.document.texture?.scaleY) || 1) *
            clamp(Number(slot.scale) || 100, 10, 350)) /
          100 /
          texture.height;
        sprite.scale.set((slot.flip ? -face : face) * scale, scale);
        sprite.position.set(
          x + (face * token.w * (Number(slot.x) || 0)) / 100,
          y + token.h * (0.5 + (Number(slot.y) || 0) / 100),
        );
        sprite.alpha = mesh.alpha;
        sprite.visible = true;
        state.hidden = true;
        mesh.renderable = false;
      } else if (state.hidden) {
        state.sprite.visible = false;
        mesh.renderable = state.rendered;
        state.hidden = false;
      }
      state.raf = requestAnimationFrame(draw);
    } catch (error) {
      stop(token);
      console.warn("Token 动作已恢复闲置", error);
    }
  }
  // 后台标签页不一定刷新画面。即使 GM 的坐标更新失败，也要恢复真实位置。
  state.refresh = () => {
    cancelAnimationFrame(state.raf);
    draw();
  };
  state.timeout = setTimeout(() => {
    if (running.get(token) === state) stop(token);
  }, duration + 450);
  draw();
}

export class TokenActions {
  static tokenOf(actor) {
    if (!actor || !globalThis.canvas?.ready) return null;
    // 同一 NPC 拖出多个未链接副本时，优先使用合成 Actor 对应的那一个。
    if (actor.token && !onViewedLevel(actor.token)) return null;
    const tokens = canvas.tokens?.placeables?.filter((t) => t.actor?.id === actor.id && onViewedLevel(t)) ?? [];
    return (
      tokens.find((t) => t.document === actor.token) ?? tokens.find((t) => t.controlled) ?? tokens[0] ?? null
    );
  }

  static init() {
    Hooks.on("drawToken", (token) => {
      trackMovement(token);
      refreshEffects(token);
    });
    Hooks.on("canvasReady", () => this.refreshEffects());
    Hooks.on("updateActor", (actor) => this.refreshEffects(actor));
    Hooks.on("destroyToken", (t) => {
      clearBuffEffects(t);
      lastX.delete(t);
      stop(t);
      resetFacing(t);
      clearClips(t);
      loaded.delete(t);
    });
    // 文档落点可能先于下一帧到达；在原生刷新中立即重新对齐，避免闪到终点。
    Hooks.on("refreshToken", (t) => {
      trackMovement(t);
      faceIdle(t, facings.get(t)?.direction);
      running.get(t)?.refresh();
      refreshEffects(t);
    });
    Hooks.on("canvasTearDown", () => {
      clearAllBuffEffects();
      this.clear();
    });
    Hooks.on("updateToken", (doc, changes) => {
      if (changes.texture && doc.object) resetFacing(doc.object);
      if (changes.x !== undefined && doc.object) trackMovement(doc.object);
      if (changes.flags && doc.object) {
        loaded.delete(doc.object);
        const flags = changes.flags[NS];
        if (flags && ("tokenActions" in flags || "-=tokenActions" in flags)) {
          stop(doc.object);
          clearClips(doc.object);
        }
      }
      if (doc.object) refreshEffects(doc.object);
    });
  }

  static refreshEffects(actor) {
    for (const t of globalThis.canvas?.tokens?.placeables ?? []) {
      if (!actor || t.actor === actor || t.actor?.id === actor.id) refreshEffects(t);
    }
  }

  static clear() {
    for (const token of running.keys()) stop(token);
    for (const token of clips.keys()) clearClips(token);
    for (const token of facings.keys()) resetFacing(token);
  }

  static hasHit(id) {
    return !!actionSet(tokenById(id)?.document).hit?.src;
  }

  static preparePair({ a, b }) {
    if (!this.enabled) return;
    const first = tokenById(a), second = tokenById(b);
    if (!first || !second || first === second) return;
    this.warm(first);
    this.warm(second);
    if (first.visible === false || second.visible === false) return;
    const dx = second.center.x - first.center.x;
    faceIdle(first, horizontalFacing(first, dx));
    faceIdle(second, horizontalFacing(second, -dx));
  }

  static warm(token) {
    if (!token || token.visible === false || !this.enabled) return;
    const set = actionSet(token.document);
    for (const kind of ["move", "hurt", "dodge", "guard", "hit"]) textureFor(token, set[kind]);
    if (Array.isArray(set.attacks)) for (const slot of set.attacks) textureFor(token, slot);
  }

  static get enabled() {
    return globalThis.canvas?.ready && game.settings?.get?.(NS, "vfxLevel") !== "off";
  }

  // from、to 均由结算端的墙体/占位检查产生，接收端只做平移。
  static slide({ id, from, to, kind, ms }) {
    if (!this.enabled || ![from?.x, from?.y, to?.x, to?.y, ms].every(Number.isFinite)) return;
    const token = tokenById(id);
    if (!token) return;
    const hurt = kind === "hurt";
    const duration = clamp(ms, 1, 600) * currentTempo();
    ClashTotalFX.holdForMotion(duration);
    const face = horizontalFacing(token, hurt ? from.x - to.x : to.x - from.x);
    faceIdle(token, face);
    animate(token, duration, (t) => {
      const f = hurt ? 1 - (1 - t / duration) ** 2.25 : smooth(t / duration);
      return {
        x: from.x + (to.x - from.x) * f,
        y: from.y + (to.y - from.y) * f,
        kind: hurt ? "hurt" : "move",
        face,
      };
    });
  }

  // 以实际招式的接触时刻切图。只沿两枚 Token 的连线前探，脚底无抛物线。
  static pair({ a, b, attack = 0, defense, loser, rangedA, rangedB }, hit, tempo, clash = false) {
    if (!this.enabled) return;
    const left = tokenById(a),
      right = tokenById(b);
    if (!left || !right || left === right) return;
    this.preparePair({ a, b });
    const dx = right.center.x - left.center.x,
      dy = right.center.y - left.center.y;
    const dist = Math.hypot(dx, dy) || 1,
      grid = canvas.grid.size;
    // 伤害结算一开始就播命中，防御成功的 reaction 没有 loser，拼点仍轮换攻击。
    const directHit = !clash && loser === b && this.hasHit(a);
    const canMove = game.settings.get(NS, "knockbackMode") !== false;
    const near = dist <= grid * 1.6 && canMove;
    for (const [i, token] of [left, right].entries()) {
      const { x, y } = token.center;
      const sign = i ? -1 : 1,
        face = horizontalFacing(token, dx * sign);
      const defending = i === 1 && (!clash || defense === "guard");
      const dodge = defending && defense === "dodge" && token.id !== loser && canMove;
      const hurt = token.id === loser;
      const reach = near && !(i ? rangedB : rangedA) ? (clash ? 0.15 : 0.26) * grid : 0;
      const duration = (hit + (dodge ? 260 : 160)) * tempo;
      animate(token, duration, (t) => {
        const age = t / tempo - hit;
        const pre = smooth(clamp(1 + age / Math.max(1, hit), 0, 1));
        const release = 1 - smooth(clamp((age - 48) / (dodge ? 212 : 112), 0, 1));
        const offset = defending ? (dodge ? -grid * 0.5 : 0) : reach;
        let kind = defending ? defense || "idle" : "attack";
        if (hurt && age >= 0) kind = "hurt";
        if (directHit && !defending) kind = "hit";
        const k = (sign * offset * pre * release) / dist;
        return { x: x + dx * k, y: y + dy * k, face, kind, attack };
      });
    }
  }
}
