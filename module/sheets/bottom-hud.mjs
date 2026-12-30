import { hideMissingBuffIcons } from "../helpers/buff-display.mjs";
import { QuickActionHUD } from "./quick-action-hud.mjs";
import { markup, buildSeal, progress, renderSegments, updateMarkup } from "./bottom-hud-art.mjs";
import { SinResourceHUD } from "../helpers/sin-resource-hud.mjs";
import { attachReadySparkle, clearReadySparkles, readySkillIds } from "../helpers/ready-sparkle.mjs";
import { attachHoverableTitleCard, buildBuffTitleCard, toggleTitleCardLock } from "./item-sheet.mjs";

const base = "systems/limbusCompany_FVTT/";
const icon = name => base + "assets/icons/Base_icon/" + name + ".webp";
const escape = value => foundry.utils.escapeHTML(String(value ?? ""));
const pct = (value, max) => Math.min(100, Math.max(0, 100 * value / (max || 1)));
const positions = [[-432,389],[-247,202],[0,119],[247,202],[432,389]];

// All points are in CSS pixels, including on scaled canvases and high-DPI displays.
export function pickToken(board, x, y, actor) {
  if (!board?.ready) return;
  const p = board.canvasCoordinatesFromClient?.({x,y}) ??
    board.clientCoordinatesToCanvas?.({x,y}) ?? board.stage?.worldTransform?.applyInverse({x,y});
  if (!p) return;
  const token = board.tokens.placeables.findLast(t => t.visible !== false && t.actor &&
    t.actor.id !== actor.id && p.x >= t.x && p.x <= t.x+t.w && p.y >= t.y && p.y <= t.y+t.h);
  if (!token) return;
  const screen = point => board.clientCoordinatesFromCanvas?.(point) ?? board.stage.worldTransform.apply(point);
  const center = screen(token.center);
  const edge = screen({x:token.center.x+token.w/2, y:token.center.y+token.h/2});
  return {id:token.actor.id, x:center.x, y:center.y,
    radius:Math.max(Math.abs(edge.x-center.x),Math.abs(edge.y-center.y))+5};
}

// Keep the existing HUD's actor, combat bag, clash dialog and turn delegation.
// A persistent shadow root isolates the bar from Foundry and module styles.
export class BottomHUD extends QuickActionHUD {
  _node = id => this._root.getElementById(id);
  _hoverAnchor(el) { return el; }

  _hoverCardInset(el) {
    if (!el.matches(".skill")) return 8;
    // 底框 SVG 在展开过程中也保持完整高度，按实际缩放后的高度留出间距。
    return this._node("base").querySelector(".frame").getBoundingClientRect().height + 12;
  }

  render() {
    if (!this._actor) return this;
    if (!this._root) {
      this._mount();
    } else if (!this._sameActor(this._bound, this._actor)) {
      this._resetActor();
      // 不重新加载样式。只有技能行需要隔离上个角色还在排队的动画。
      const tray = this._node("skills");
      const next = tray.cloneNode(false);
      next.classList.remove("busy");
      tray.replaceWith(next);
    }
    this._bound = this._actor;
    if (this._gesture) { this._pending = true; return this; }
    const current = ++this._revision;
    this.getData().then(data => {
      if (current === this._revision && this._bound) this._paint(data);
    }).catch(error => console.error("Limbus | 快捷 HUD", error));
    return this;
  }

  _revision = 0;
  _faceExpanded = false;
  _pendingDefense = null;

  _defenseSkill() {
    const id = this._actor?.system?.skills?.defense;
    const item = id && this._actor.items.get(id);
    return item?.type === "skill" && item.system?.type === "defense" ? item : null;
  }

  _syncLayout() {
    if (!this._root) return;
    const skill = this._defenseSkill();
    const category = skill?.system.category;
    // 换装、修改分类或删除技能后，原来的确认不能用于另一项守备。
    if (this._pendingDefense && (this._pendingDefense.id !== skill?.id || this._pendingDefense.category !== category)) {
      this._pendingDefense = null;
    }
    const active = this._inEncounter() || this._refill || this._egoMode || (this._gesture && !this._gesture.face);
    const keyboard = this._keyboardNav && this._root.activeElement?.matches(":focus-visible");
    // 悬停只提高不透明度，避免移向小头像时自动展开，第一次点击就误入守备。
    const expanded = !!(active || this._faceExpanded || this._pendingDefense ||
      (this._hasSelection && (this._pinned || keyboard)));
    const hud = this._node("hud");
    hud.classList.toggle("idle", !this._pinned && !this._hasSelection && !this._hovered);
    hud.classList.toggle("compact", !expanded);
    this._syncFace(expanded,skill);
  }

  _syncFace(expanded,skill) {
    const category = skill?.system.category;
    const face = this._node("face"), badge = this._node("defense");
    const label = skill && CONFIG.LIMBUSCOMPANY.CATEGORY_LABELS_ZH[category];
    const name = skill ? `【${skill.name}】${label ?? ""}` : "（未装备守备技能）";
    let action = "展开快捷栏";
    if (this._egoMode) action = "返回快捷栏";
    else if (this._pendingDefense) action = `激活${name}，右键取消守备`;
    else if (expanded) action = `预备守备${name}`;
    face.title = this._egoMode ? action : action + "，长按打开 E.G.O";
    face.setAttribute("aria-label",face.title);
    face.setAttribute("aria-expanded",expanded);
    face.setAttribute("aria-pressed",!!this._pendingDefense);
    badge.hidden = !this._pendingDefense;
    if (this._pendingDefense) {
      const src = CONFIG.LIMBUSCOMPANY.CATEGORY_ICON_PATHS[category];
      if (badge.getAttribute("src") !== src) badge.src = src;
    }
  }

  async _pressFace() {
    if (this._using || this._refill || this._casting) return;
    if (this._egoMode) return this._view("");
    if (this._node("hud").classList.contains("compact")) {
      this._faceExpanded = true;
      return this._syncLayout();
    }
    const actor = this._actor;
    const skill = this._defenseSkill();
    const category = skill?.system.category;
    const pending = this._pendingDefense;
    if (pending) {
      this._pendingDefense = null;
      this._syncLayout();
      if (pending.id !== skill?.id || pending.category !== category) return;
      // 走角色卡的次数检查和玩家委托 GM 结算，不进入对抗或抽牌流程。
      this._using = true;
      try { await actor.sheet._activateItem(skill); }
      finally { this._using = false; }
      return;
    }
    if (!skill) return ui.notifications.warn("请先在角色卡装备守备技能。");
    const cfg = CONFIG.LIMBUSCOMPANY;
    if (!Object.hasOwn(cfg.DEFENSE_CATEGORIES,category) || !cfg.CATEGORY_ICON_PATHS[category]) {
      return ui.notifications.warn(`请为【${skill.name}】选择守备分类。`);
    }
    this._pendingDefense = {id:skill.id,category};
    this._syncLayout();
  }

  _nearHud(x, y) {
    // Shadow DOM 会把内部事件的 target 改写成占满视口的宿主，只按实际可见区域判定。
    const near = (el, bottom = 0) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && x >= r.left-24 && x <= r.right+24 &&
        y >= r.top-24 && y <= Math.max(r.bottom, bottom)+24;
    };
    const q = this._node;
    const base = q("base");
    if (this._panel && near(q("pane"),base.getBoundingClientRect().top)) return true;
    return near(base) || near(q("portrait")) || near(q("statuses")) || near(q("coins"));
  }

  _setHovered(near) {
    if (near) {
      clearTimeout(this._leaveTimer);
      this._leaveTimer = null;
      if (this._hovered) return;
      this._hovered = true;
      this._syncLayout();
    } else if ((this._hovered || this._panel) && !this._leaveTimer) {
      this._leaveTimer = setTimeout(() => {
        this._leaveTimer = null;
        this._hovered = false;
        this._faceExpanded = false;
        if (this._panel && !this._keyboardNav && !this._inEncounter() && !(this._pinned && this._hasSelection)) {
          this._onHudItemHoverEnd(true);
          return this._view("");
        }
        this._syncLayout();
      }, 180);
    }
  }

  _setPinned(value) {
    this._pinned = value;
    const pin = this._node("pin");
    pin.setAttribute("aria-pressed", value);
    pin.title = value ? "解锁 HUD，恢复自动淡出" : "锁定 HUD，保持不透明，选中 Token 时保持展开";
    this._syncLayout();
  }

  setSimpleMotion(value) {
    this._simpleMotion = value;
    this._root?.getElementById("hud").classList.toggle("simple-motion", value);
  }

  _mount() {
    const host = this._host = document.createElement("div");
    host.id = "lc-bottom-hud";
    // Shadow DOM 的样式表异步加载。首帧就脱离 body 的 flex 布局，避免挤动侧栏。
    Object.assign(host.style, {position:"fixed", inset:"0", pointerEvents:"none", display:"none"});
    const root = this._root = host.attachShadow({mode:"open"});
    root.innerHTML = markup;
    this._buffCardCtrls = [];
    this.setSimpleMotion(game.settings.get("limbusCompany_FVTT","simpleHudMotion"));
    this._setPinned(game.settings.get("limbusCompany_FVTT","pinBottomHUD"));
    const link = document.createElement("link");
    link.rel = "stylesheet";
    // HUD 的样式表在 Shadow DOM 中单独加载，更新后需避开客户端缓存的旧版规则。
    link.href = base+"styles/bottom-hud.css?v=defense-1";
    link.onload = () => {
      host.style.display = "";
      if (this._host === host) this._syncReadyIcons();
    };
    link.onerror = () => ui.notifications.error("快捷 HUD 样式加载失败，请检查系统安装。");
    root.prepend(link);
    document.body.append(host);
    const q = this._node;
    this._element = $(q("hud"));
    root.addEventListener("focusin", () => this._syncLayout());
    root.addEventListener("focusout", () => queueMicrotask(() => this._syncLayout()));
    for (const img of root.querySelectorAll("[data-art]")) img.src = icon(img.dataset.art);
    buildSeal(q);
    const scale = () => {
      this._cancel();
      host.style.setProperty("--scale", Math.min(.64, innerWidth/2570, (innerHeight-6)/744));
    };
    scale();
    this._events = new AbortController();
    const listen = (type, fn) => window.addEventListener(type, fn, {signal:this._events.signal, capture:true});
    listen("resize",scale);
    // 监听画布上的指针，不用透明热区拦截 Token 的点击或框选。
    const trackPointer = e => {
      const wasKeyboard = this._keyboardNav;
      this._keyboardNav = false;
      const nearBottom = e.clientY >= innerHeight-210 || this._panel || e.target === host;
      this._setHovered((e.target === host && !this._gesture) || (nearBottom && this._nearHud(e.clientX,e.clientY)));
      if (wasKeyboard) this._syncLayout();
    };
    q("hud").addEventListener("pointerleave",e=>{
      if (e.relatedTarget) trackPointer(e);
      else this._setHovered(false);
    });
    listen("pointermove",trackPointer);
    listen("mousemove",trackPointer);
    listen("pointerup",trackPointer);
    listen("pointerout",e=>{ if (!e.relatedTarget) this._setHovered(false); });
    listen("blur",()=>{ this._keyboardNav=false; this._setHovered(false); this._cancel(); this._syncLayout(); });
    listen("keydown",e=>{
      if (e.key === "Tab") this._keyboardNav = true;
      if (e.key === "Enter" && e.repeat && this._root.activeElement === q("face")) e.preventDefault();
      if (e.key !== "Escape" || !(this._gesture || this._egoMode || this._panel || this._pendingDefense || this._faceExpanded)) return;
      e.stopPropagation();
      if (this._gesture) this._cancel();
      else if (this._egoMode || this._panel) this._view("");
      else {
        if (this._pendingDefense) this._pendingDefense = null;
        else this._faceExpanded = false;
        this._syncLayout();
      }
    });
    listen("pointerdown",e=>{
      trackPointer(e);
      if (this._gesture && e.button === 2) this._cancel();
      if (e.target !== host && (this._panel || this._egoMode)) this._view("");
    });
    root.addEventListener("contextmenu", e => {
      e.preventDefault();
      if (this._pendingDefense && e.target.closest("#face")) {
        this._pendingDefense = null;
        this._syncLayout();
      }
    });
    root.addEventListener("pointerdown", e=>this._start(e));
    root.addEventListener("pointermove", e=>this._move(e));
    root.addEventListener("pointerup", e=>this._release(e));
    for (const type of ["pointercancel","lostpointercapture"]) root.addEventListener(type,e=>{
      if (this._gesture?.id === e.pointerId) this._cancel();
    });
    root.addEventListener("click", e=>this._click(e));
    root.addEventListener("wheel", e=>e.stopPropagation(), {passive:true});
    root.addEventListener("mouseover", e=>{
      const el = e.target.closest("[data-item-id]");
      if (!el || el.contains(e.relatedTarget) || this._gesture) return;
      this._onHudItemHover({currentTarget:el});
    });
    root.addEventListener("mouseout", e=>{
      const el = e.target.closest("[data-item-id]");
      if (el && !el.contains(e.relatedTarget)) this._onHudItemHoverEnd();
    });
    this._soundIcon();
  }

  _resetActor() {
    ++this._revision;
    this._faceExpanded = false;
    this._pendingDefense = null;
    this._casting = null;
    this._pending = false;
    this._cancel();
    this._onHudItemHoverEnd(true);
    this._buffCardCtrls?.forEach(c=>c.close?.());
    this._buffCardCtrls = [];
    if (this._root) {
      clearReadySparkles(this._root);
      updateMarkup(this._node("statuses"),"");
    }
    this._bound = null;
    this._data = null;
    this._panel = "";
    this._egoMode = false;
    this._slideFromSlot = null;
    this._refill = null;
  }

  _unmount() {
    this._resetActor();
    clearTimeout(this._leaveTimer);
    this._leaveTimer = null;
    this._hovered = false;
    this._keyboardNav = false;
    this._events?.abort();
    this._host?.remove();
    this._element = this._host = this._root = null;
  }

  _hide() { this._unmount(); this._actor = null; }
  async close() { this._hide(); }

  _paint(data) {
    const q = this._node, sys = this._actor.system;
    const cfg = CONFIG.LIMBUSCOMPANY;
    this._data = data;
    q("level").textContent = sys.level;
    q("level").style.transform = sys.level > 99 ? "scaleX(.68)" : "scaleX(.92)";
    q("xp").firstElementChild.style.height = pct(sys.xp?.value,sys.xp?.next)+"%";
    q("xp").title = `经验 ${sys.xp?.value}/${sys.xp?.next}`;
    const avatar = q("avatar");
    if (avatar.getAttribute("src") !== data.actorImg) avatar.src = data.actorImg;
    q("hp").textContent = data.hpValue;
    q("red").style.setProperty("--angle",310*data.hpPct+"deg");
    const marks = q("ring").querySelectorAll("i");
    for (const [index,line] of data.chaosLines.entries()) {
      const mark = marks[index] ?? q("ring").appendChild(document.createElement("i"));
      mark.classList.toggle("spent",line.triggered);
      mark.style.transform = "rotate("+line.angle+"deg)";
    }
    for (let i=data.chaosLines.length;i<marks.length;i++) marks[i].remove();
    for (const key of ["sp", "resolve", "panic"]) q(key).toggleAttribute("hidden", !!data.noSanity);
    updateMarkup(q("sp"),`<span>${Number(data.sanValue)}</span>`);
    q("sp").style.background = data.sanColor;
    q("resolve").lastElementChild.textContent = data.panicResolve;
    q("panic").lastElementChild.textContent = data.panicFear;
    q("turnZone").toggleAttribute("hidden", !data.isMyTurn);
    if (!this._refill) this._paintSkills(data);
    const badges = data.buffSlots.filter(b=>b.buff).map(({buff,icon,label})=>{
      const name = Array.from(label).slice(0,5);
      const count = n => `<small style="--digits:${String(n).length}">${Number(n)}</small>`;
      return `<button class="effect" data-buff-name="${escape(label)}">
        ${icon ? `<img data-buff-icon src="${escape(icon)}" alt="">` : ""}${buff.intensity>0 ? count(buff.intensity) : ""}${count(buff.stacks??0)}
        <b style="--letters:${name.length}">${escape(name.join(""))}</b></button>`;
    });
    const lines = [];
    for (let i=0;i<badges.length;i+=8) lines.push(`<div class="effect-line">${badges.slice(i,i+8).join("")}</div>`);
    if (updateMarkup(q("statuses"),lines.join(""))) {
      hideMissingBuffIcons(q("statuses"));
      this._buffCardCtrls.forEach(c=>c.close?.());
      this._buffCardCtrls = Array.from(q("statuses").querySelectorAll("button"), el=>
        attachHoverableTitleCard(el,()=>buildBuffTitleCard(el.dataset.buffName)));
    }
    updateMarkup(q("coins"),data.apCoins.map(({index,active})=>
      `<button class="coin" data-ap="${index}" aria-label="行动值 ${index+1}"><img src="${icon(active?"硬币_正面":"硬币_反面")}" alt=""></button>`).join(""));
    const slots = cfg.EGO_GRADES.map(grade=>{
      const item = data.egoSlots.find(slot=>slot.grade===grade)?.item;
      return {item,grade,color:cfg.SIN_COLORS[item?.system.sinType] ?? "#815733",
        ready:!!item && SinResourceHUD.canAffordSins(item.system.sinCost)};
    });
    renderSegments(q,slots);
    const sins = SinResourceHUD.getSins();
    const cost = (sin,n) => `<span class="${sins[sin]<n?"lack":""}"><img src="${escape(cfg.SIN_ICON_PATHS[sin])}" alt="">${Number(n)}</span>`;
    updateMarkup(q("pool"),Object.keys(cfg.SIN_ICON_PATHS).map(k=>cost(k,sins[k]??0)).join(""));
    updateMarkup(q("orbit"),slots.map(({item,grade,color,ready},i)=>{
      const [x,y]=positions[i];
      return `<button class="ego-slot qa-ego-slot ${!item?"vacant":ready?"ready":"low"}"
        ${item?`data-item-id="${item.id}"`:"disabled"} aria-disabled="${!ready}"
        style="--x:${x}px;--y:${y}px;--sin:${color};--delay:${Math.abs(i-2)*45}ms">
        <span class="medal">${item?`<img src="${escape(item.img)}" alt="">`:"<i>◇</i>"}<b>${grade==="TET"?"TETH":grade}</b></span>
        <strong>${escape(item?.name??"未装备")}</strong>
        <span class="cost">${item?(item.system.sinCost??[]).map(c=>cost(c.sinType,c.amount)).join("")+(data.noSanity ? "" : `<em>理智 −${Number(item.system.sanityCost??0)}</em>`):""}</span>
      </button>`;
    }).join(""));
    this._view(this._egoMode?"ego":this._panel);
  }

  // 星芒挂在图标的父节点内。不能直接挂到技能行，否则补位会把画布当成下一张牌。
  _syncReadyIcons() {
    if (!this._host || this._host.style.display === "none") return;
    const ready = readySkillIds(this._actor);
    for (const button of this._root.querySelectorAll(".skill, .ego-slot")) {
      const ego = button.classList.contains("ego-slot");
      if (ready.has(button.dataset.itemId) && (!ego || this._egoMode)) {
        // 复用同一图标上的画布，普通数据更新不打断星芒。
        attachReadySparkle(button.querySelector(ego ? ".medal img" : ":scope > img"));
      } else if (button.querySelector("[data-sparkle-on]")) {
        clearReadySparkles(button);
      }
    }
  }

  _paintSkills(data) {
    const tray = this._node("skills");
    for (const {item,icon,slotIndex:i} of data.basicSkills) {
      const button = tray.children[i] ?? tray.appendChild(document.createElement("button"));
      if (!button.classList.contains("skill")) button.className = "skill qa-skill-slot";
      button.classList.remove("qa-skill-slot--breaking");
      if (button.dataset.slotIndex !== String(i)) button.dataset.slotIndex = i;
      const disabled = i===2 || !item;
      if (button.disabled !== disabled) button.disabled = disabled;
      if (item) {
        if (button.dataset.itemId !== item.id) button.dataset.itemId = item.id;
        if (button.getAttribute("aria-label") !== item.name) button.setAttribute("aria-label",item.name);
      } else {
        button.removeAttribute("data-item-id");
        button.removeAttribute("aria-label");
      }
      updateMarkup(button,item ? `<span class="art"><img src="${escape(item.img)}" alt=""></span><img src="${escape(icon)}" alt="">` : "");
    }
    while (tray.children.length > data.basicSkills.length) tray.lastElementChild.remove();
    this._replaySlotSlide(this._element);
  }

  // 基础技能由战斗袋的推进事件驱动，不再叠加原 HUD 的定时重绘。
  _castFeedback(actor, itemId, slot) {
    if (slot < 0) super._castFeedback(actor, itemId, slot);
  }

  async onBagAdvanced(actor, slot) {
    // 战斗袋按 actor.id 共享，Token 和角色卡可能持有不同的文档实例。
    if (!this._bound || this._bound.id !== actor.id || slot < 0 || slot > 1) return;
    const tray = this._node("skills");
    // 立即记录这一次推进的槽位，连续推进时依次播放。只冻结技能行，其他数据照常刷新。
    const run = this._refill = Promise.all([this._refill, this.getData()]).then(([,data]) => {
      if (this._bound && this._node("skills") === tray) return this._playRefill(tray,slot,data);
    });
    this._syncLayout();
    tray.classList.add("busy");
    this._onHudItemHoverEnd(true);
    try {
      await run;
    } catch (error) {
      if (error.name !== "AbortError") console.error("Limbus | 技能补位", error);
    } finally {
      if (this._refill === run) {
        this._refill = null;
        tray.classList.remove("busy");
        this.render();
      }
    }
  }

  async _playRefill(tray, slot, data) {
    const used = tray.children[slot];
    if (!used) return;
    const reduced = this._simpleMotion;
    const stride = tray.children[1]?.offsetLeft - tray.children[0].offsetLeft || 114;
    await used.animate([
      {transform:"translateY(0)", filter:"brightness(1)"},
      {transform:reduced ? "none" : "translateY(-8px) scale(1.12)", filter:"brightness(1.6) drop-shadow(0 0 12px #ffbd36)", offset:.32},
      {transform:reduced ? "translateY(-6px)" : "translateY(-84px) scale(.65)", opacity:0},
    ], {duration:reduced ? 180 : 300, fill:"forwards", easing:"ease-in"}).finished;

    if (!this._bound || this._node("skills") !== tray) return;
    // 只抽走打出的节点。右侧原牌（包括同名牌）各移动一格，仅在末尾创建新牌。
    used.remove();
    this._paintSkills(data);
    this._syncReadyIcons();
    await Promise.all(Array.from(tray.children).slice(slot).map((el, j) => {
      const index = slot + j;
      const opacity = index === 2 ? .37 : 1;
      return el.animate([
        {transform:reduced ? "translateX(8px)" : `translateX(${stride}px)`, opacity:reduced || index === 2 ? 0 : index === 1 ? .37 : 1},
        {transform:reduced ? "none" : "translateX(-5px)", opacity, offset:.74},
        {transform:"translateX(0)", opacity},
      ], {duration:reduced ? 260 : 440, delay:45*j, easing:"ease-out", fill:"backwards"}).finished;
    }));
  }

  _view(name) {
    const q = this._node;
    this._egoMode = name === "ego";
    if (this._egoMode) this._pendingDefense = null;
    this._panel = this._egoMode ? "" : name;
    this._syncLayout();
    q("hud").classList.toggle("ego-open",this._egoMode);
    q("ego").hidden = !this._egoMode;
    this._syncReadyIcons();
    if (this._egoMode) progress(q,1);
    const pane = q("pane");
    const scroll = pane.dataset.view===name ? pane.scrollTop : 0;
    pane.dataset.view = this._panel;
    pane.hidden = !this._panel;
    this._root.querySelectorAll("[data-pane]").forEach(b=>
      b.setAttribute("aria-expanded",b.dataset.pane===this._panel));
    if (!this._panel || !this._data) return;
    const gear = name==="gear";
    const items = gear ? this._data.equipmentItems : this._data.consumableItems;
    updateMarkup(pane,items.map(item=>`<button class="row" data-item-id="${item.id}">
      <img class="thumb" src="${escape(item.img)}" alt=""><span>${escape(item.name)}</span>
      <strong>×${Number(item.system.quantity??1)}</strong><img class="large" src="${escape(item.img)}" alt="">
      ${gear?"<i>✓</i>":""}</button>`).join("") || `<div class="empty">${gear?"没有已装备的物品":"没有消耗品"}</div>`);
    pane.scrollTop = scroll;
  }

  _soundIcon() {
    const muted = this._muted ?? game.audio?.muted ?? false;
    const btn = this._node("sound");
    btn.querySelector("use").setAttribute("href",muted?"#i-mute":"#i-sound");
    btn.setAttribute("aria-pressed",muted);
    btn.title = muted?"取消系统静音":"系统静音";
  }

  async _mute() {
    const native = document.querySelector('#hotbar [data-action*="mute" i], #hotbar .volume-control');
    if (native) {
      const previous = this._muted ?? game.audio?.muted ?? false;
      native.click();
      this._muted = !previous;
    } else {
      const keys = ["globalPlaylistVolume","globalAmbientVolume","globalInterfaceVolume"]
        .filter(key=>game.settings.settings.has("core."+key));
      if (!keys.length) return ui.notifications.warn("未找到系统音量控制");
      if (!this._volumes) this._volumes = keys.map(key=>game.settings.get("core",key));
      this._muted = !this._muted;
      for (const [i,key] of keys.entries()) await game.settings.set("core",key,this._muted?0:this._volumes[i]);
      if (!this._muted) this._volumes = null;
    }
    if (this._root) this._soundIcon();
  }

  async _click(e) {
    const b = e.target.closest("button");
    if (!b || b.disabled || this._gesture) return;
    const actor = this._actor;
    const pane = b.dataset.pane;
    // 指针短按已在 _release 处理，只接收键盘和辅助技术产生的 click。
    if (b.id==="face") return e.detail===0 ? this._pressFace() : undefined;
    if (b.id==="pin") {
      this._setPinned(!this._pinned);
      return game.settings.set("limbusCompany_FVTT","pinBottomHUD",this._pinned);
    }
    if (pane==="character" || ["hp","sp","xp"].includes(b.id)) {
      this._view("");
      return actor.sheet.render(true);
    }
    if (pane==="menu") {
      this._view("");
      const menu = document.querySelector('#hotbar [data-action*="menu" i]');
      if (menu) menu.click();
      else ui.menu?.toggle();
      return;
    }
    if (pane) return this._view(pane===this._panel?"":pane);
    if (b.id==="back") return this._view("");
    if (b.id==="sound") return this._mute();
    if (b.id==="turn" && this._isMyTurn()) return this._nextTurn();
    if (b.id==="refresh") return this._refreshCombatBag();
    if (b.matches(".counter,.effect")) return this._openCombatTab();
    if (b.matches(".coin")) {
      const index = Number(b.dataset.ap);
      return actor.update({"system.ap.value": index < actor.system.ap.value ? index : index+1});
    }
    if (b.matches(".row")) {
      const item = actor.items.get(b.dataset.itemId);
      if (!item || this._using) return;
      this._using = true;
      try { await this._activateItem(item); }
      finally { this._using = false; this.render(); }
    }
  }

  _start(e) {
    const el = e.target.closest("#face,.skill,.ego-slot");
    if (e.button===1 && e.target.closest("[data-item-id]")) {
      e.preventDefault();
      return toggleTitleCardLock(this._hudTitleCard);
    }
    if (!el || el.disabled || this._refill || this._casting || this._gesture || e.button!==0 || !e.isPrimary) return;
    e.preventDefault();
    e.stopPropagation();
    this._onHudItemHoverEnd(true);
    if (el.matches(".low")) return ui.notifications.warn("罪孽资源不足");
    const box = (el.querySelector(".medal") ?? el).getBoundingClientRect();
    const g = this._gesture = {el,id:e.pointerId,x:e.clientX,y:e.clientY,
      ox:box.left+box.width/2,oy:box.top+box.height/2,face:el.id==="face",time:performance.now()};
    el.setPointerCapture(e.pointerId);
    if (!g.face || this._egoMode) return;
    const tick = now=>{
      if (this._gesture!==g) return;
      const ratio = Math.min(1,(now-g.time)/880);
      if (ratio>.075) {
        this._node("hud").classList.add("channel");
        progress(this._node,(ratio-.075)/.925);
      }
      if (ratio===1) {
        this._cancel();
        this._view("ego");
      } else g.frame = requestAnimationFrame(tick);
    };
    g.frame = requestAnimationFrame(tick);
  }

  _move(e) {
    const g = this._gesture;
    if (!g || g.id!==e.pointerId) return;
    const distance = Math.hypot(e.clientX-g.x,e.clientY-g.y);
    if (g.face) {
      if (distance>32) this._cancel();
      return;
    }
    if (!g.moved && distance<6) return;
    if (!g.moved) {
      g.moved = true;
      this._host.classList.add("aiming");
      g.el.classList.add("aiming");
      if (this._panel) this._view("");
    }
    const hit = pickToken(canvas,e.clientX,e.clientY,this._actor);
    const q = this._node;
    const arrow=q("arrow"), circle=q("target-circle");
    arrow.removeAttribute("hidden");
    arrow.classList.toggle("locked",!!hit);
    circle.toggleAttribute("hidden",!hit);
    if (hit) {
      circle.setAttribute("cx",hit.x);
      circle.setAttribute("cy",hit.y);
      circle.setAttribute("r",hit.radius);
    }
    const dx=(hit?.x??e.clientX)-g.ox, dy=(hit?.y??e.clientY)-g.oy;
    const length=Math.hypot(dx,dy);
    const scale=Math.max(.001,Math.min(length/112,Math.max(.58,Math.min(innerWidth/1300,innerHeight/715,1.18))));
    const size=length/scale;
    q("axis").setAttribute("transform",`translate(${g.ox} ${g.oy}) rotate(${Math.atan2(dy,dx)*180/Math.PI}) scale(${scale})`);
    q("shaft").setAttribute("width", Math.max(0,size-60));
    q("tip").setAttribute("transform",`translate(${size} 0)`);
  }

  _cancel() {
    const g = this._gesture;
    if (!g) return;
    this._gesture = null;
    cancelAnimationFrame(g.frame);
    if (g.el.hasPointerCapture(g.id)) g.el.releasePointerCapture(g.id);
    this._host.classList.remove("aiming");
    this._node("hud").classList.remove("channel");
    g.el.classList.remove("aiming");
    this._node("arrow").setAttribute("hidden","");
    this._syncLayout();
    if (this._pending) { this._pending=false; this.render(); }
  }

  async _release(e) {
    const g = this._gesture;
    if (!g || e.pointerId!==g.id) return;
    this._cancel();
    if (g.face) {
      if (this._egoMode || performance.now()-g.time<260) return this._pressFace();
      return;
    }
    const hit = g.moved && pickToken(canvas,e.clientX,e.clientY,this._actor);
    if (g.moved && !hit) return;
    const id = g.el.dataset.itemId;
    let slot = g.el.matches(".ego-slot") ? -2 : Number(g.el.dataset.slotIndex);
    if (!id || this._casting) return;
    const actor = this._actor;
    if (slot>=0) {
      // First use may initialize a shuffled bag. Keep the selected item in the
      // slot that will be consumed, without changing the other copies.
      const sheet = actor.sheet;
      if (!sheet._combatBagState) {
        this._ensureBagState();
        slot = sheet._combatBagState?.align(slot, id) ?? -1;
        if (slot < 0) return this.render();
        this.render();
      } else if (sheet._combatBagState.slots[slot]!==id) return this.render();
    }
    this._casting = actor;
    this._syncLayout();
    try {
      const used = await this._castSkill(id,slot,hit?.id || "");
      if (used && this._sameActor(actor,this._actor)) {
        if (slot<0) this._view("");
        else if (!this._refill) await new Promise(resolve=>setTimeout(resolve,320));
      }
    } finally {
      if (this._casting === actor) this._casting = null;
      this._syncLayout();
    }
  }
}
