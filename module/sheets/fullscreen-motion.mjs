/** 角色卡的开合与镜头都只在当前客户端播放。 */
export const OPEN_MS = 600;
export const CLOSE_MS = 420;

/** 在 Foundry 开始渲染前复制坐标值。PIXI 的 pivot、scale 会被平移操作原地修改。 */
export function captureSheetView(actor, token, view = globalThis.canvas, layout = actor.type) {
  if (!view?.ready || !view.scene || !view.stage) return null;
  let target = token;
  if (!target) {
    const tokens = actor.getActiveTokens?.(false) ?? [];
    target = tokens.find(t => t.controlled && t.visible) ?? tokens.find(t => t.visible);
  }
  if (!target?.visible || !target.center) return null;
  if (target.document?.parent && target.document.parent.id !== view.scene.id) return null;

  const center = view.stage.pivot ?? view.scene._viewPosition;
  const scale = view.stage.scale?.x ?? view.scene._viewPosition?.scale;
  if (![center?.x, center?.y, scale, target.center.x, target.center.y].every(Number.isFinite) || scale <= 0) return null;
  const width = view.app?.screen?.width || window.innerWidth;
  const height = view.app?.screen?.height || window.innerHeight;
  const w = target.w || view.dimensions?.size || 100;
  const h = target.h || view.dimensions?.size || 100;
  const maxZoom = globalThis.CONFIG?.Canvas?.maxZoom || 3;
  // 普通 Token 约占屏高三成。大体型留出边距，已经放大的镜头不再拉远。
  const desired = Math.max(scale * 1.6, Math.min(width * .25 / w, height * .30 / h));
  const zoom = Math.max(scale, Math.min(maxZoom, desired, width * .38 / w, height * .46 / h));
  return {
    sceneId: view.scene.id,
    before: { x: center.x, y: center.y, scale },
    // NPC 场景位于右上，战利品位于左下，玩家与商人位于左上。
    focus: { x: target.center.x + width * (layout === "npc" ? -.25 : .25) / zoom, y: target.center.y + height * (layout === "loot" ? -.28 : .18) / zoom, scale: zoom },
  };
}

export function panSheetView(snapshot, restoring, duration, view = globalThis.canvas) {
  if (!snapshot || !view?.ready || view.scene?.id !== snapshot.sceneId) return;
  const position = restoring ? snapshot.before : snapshot.focus;
  // 不阻塞窗口关闭。切场景或用户打断镜头时，仍允许继续操作角色卡。
  const warn = error => console.warn("limbusCompany_FVTT | 角色卡镜头移动中断", error);
  try {
    if (!duration && view.pan) view.pan({ ...position });
    else Promise.resolve(view.animatePan({ ...position, duration })).catch(warn);
  } catch (error) {
    warn(error);
  }
}

/**
 * 进度保存在窗口上。重绘替换表单时接着画，打开途中关闭时从当前帧退回。
 * 只改两栏的 transform / opacity，不跟随 V1 外壳的淡入淡出。
 */
export function playSheetMotion(sheet, opening, animate = true) {
  const from = sheet._motion?.progress ?? (opening ? 0 : 1);
  sheet._motion?.cancel();
  const root = sheet._fullscreenRoot;
  if (!animate || !root?.isConnected || !root.querySelector(".lc-right")) {
    if (!opening) panSheetView(sheet._sheetView, true, 0);
    return;
  }
  const to = opening ? 1 : 0;
  // 途中关闭时让镜头与面板同步退回。至少用一帧打断尚未结束的 animatePan。
  const duration = Math.max(1, (opening ? OPEN_MS : CLOSE_MS) * Math.abs(to - from));
  panSheetView(sheet._sheetView, !opening, duration);
  const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  let start, frame, timer;
  return new Promise(resolve => {
    const motion = {
      progress: from,
      paint(root) {
        const p = this.progress;
        const left = root.querySelector(".lc-left");
        const right = root.querySelector(".lc-right");
        const travel = Math.min(1, p / .66);
        const bounce = Math.max(0, (p - .66) / .34);
        const offset = (sheet.mirrored ? -1 : 1) * Math.cos(travel * Math.PI / 2) * (reduced ? 24 : 100);
        const shake = reduced ? 0 : Math.min(16, window.innerWidth * .009) *
          Math.sin(bounce * Math.PI * 4) * (1 - bounce) ** 2;
        root.dataset.motion = opening ? "opening" : "closing";
        left.style.opacity = Math.min(1, p * 1.4);
        right.style.opacity = Math.min(1, travel * 1.65);
        right.style.transform = `translate3d(calc(${offset}% + ${shake}px),0,0)`;
      },
      cancel() {
        clearTimeout(timer);
        cancelAnimationFrame(frame);
        sheet._motion = null;
        resolve();
      },
    };
    function finish() {
      const root = sheet._fullscreenRoot;
      if (opening) {
        delete root.dataset.motion;
        root.querySelector(".lc-left").style.removeProperty("opacity");
        const right = root.querySelector(".lc-right");
        right.style.removeProperty("opacity");
        right.style.removeProperty("transform");
      } else {
        motion.progress = 0;
        motion.paint(root);
      }
      motion.cancel();
    }
    function tick(now) {
      start ??= now;
      const t = (now - start) / duration;
      if (t >= 1) return finish();
      motion.progress = from + (to - from) * t;
      motion.paint(sheet._fullscreenRoot);
      frame = requestAnimationFrame(tick);
    }
    sheet._motion = motion;
    motion.paint(sheet._fullscreenRoot);
    frame = requestAnimationFrame(tick);
    // 后台标签页会暂停 rAF，不能因此卡在关闭中。
    timer = setTimeout(finish, duration + 180);
  });
}
