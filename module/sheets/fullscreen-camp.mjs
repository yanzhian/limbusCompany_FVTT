import { inventoryMenu } from "./inventory-ui.mjs";
import { LimbusCampSheet } from "./camp-sheet.mjs";
import { campOpening } from "./camp-opening.mjs";
import { OPEN_MS } from "./fullscreen-motion.mjs";
import { ensureCampStyles } from "./fullscreen-styles.mjs";
import { crest, funnel, icon, marks, numerals, tileFrame, tileArt } from "./camp-art.mjs";
import { campGrid, campMoveSpot, inventoryAction, pinned, sameStack } from "../helpers/camp-inventory.mjs";
import { buildCells, autoPlace } from "../helpers/grid-layout.mjs";
import { GridDnD } from "../helpers/grid-dnd.mjs";
import { canContainerAccept } from "../helpers/container-rules.mjs";
import { toggleTitleCardLock } from "./item-sheet.mjs";

const SYSTEM = "limbusCompany_FVTT";
const SOCKET = "system." + SYSTEM;
const TEMPLATE = "systems/limbusCompany_FVTT/templates/actor/fullscreen-camp.hbs";
const activeGM = () => game.users.activeGM ?? game.users.find(u => u.isGM && u.active);
const DESK = "systems/limbusCompany_FVTT/assets/camp-desk.svg";
const TIERS = ["common", "fine", "epic", "artistic", "mythic"].map((key, i) =>
  ({ key, label: ["平装", "精良", "史诗", "艺术", "神话"][i], grade: marks(i + 1) }));
const TYPES = [
  ["all", "全部物品", "all"], ["weapon", "武器", "weapon"], ["armor", "防具", "armor"],
  ["accessory", "饰品", "accessory"], ["consumable", "消耗品", "consume"],
  ["material", "材料", "material"], ["container", "容器", "box"], ["recipebook", "配方表", "book"],
];
const categories = [["all","全部分类"],["consumable","消耗品"],["equipment","装备"],["container","容器"],["material","材料"]]
  .map(([key, label]) => ({ key, label }));
const kind = item => item.type === "equipment"
  ? (["upper","lower"].includes(item.system.subtype) ? "armor" : item.system.subtype) : item.type;
const docAt = (grid, p) => grid.actor.items.get(p.uuid.split(".").pop());

// 仅记录本机尚未收到文档回写的同网格挪位。按请求顺序重放，支持连续拖同一件物品。
const pendingMoves = new Map();

function finishMove(id, rollback = false) {
  const move = pendingMoves.get(id);
  if (!move) return;
  clearTimeout(move.timer);
  pendingMoves.delete(id);
  if (rollback && move.sheet.rendered && !move.sheet._closingCamp) move.sheet.render(false);
}

export function previewMove(grid, msg, before) {
  const idx = grid.list.findIndex(p => p.uuid === msg.uuid);
  const entry = grid.list[idx];
  if (!entry) return;
  // 已收到确认，或别人已经挪动这件物品，以最新文档为准。
  if (before && (entry.x !== before.x || entry.y !== before.y || !!entry.rotated !== before.rotated)) return;
  const spot = campMoveSpot(grid, entry, msg.rotated, msg.target);
  if (!spot || (spot.x === entry.x && spot.y === entry.y && spot.rotated === !!entry.rotated)) return;
  const tile = grid.node.querySelector(`.tile[data-placement-idx="${idx}"]`);
  if (!tile || tile.dataset.itemUuid !== msg.uuid) return;

  // 同一帧把真实图块移到落点。换用独立数组供后续抓取和碰撞检测，绝不提前改 Actor。
  grid.list = grid.list.with(idx, { ...entry, ...spot });
  tile.style.gridColumn = `${spot.x + 1} / span ${spot.w}`;
  tile.style.gridRow = `${spot.y + 1} / span ${spot.h}`;
  if (spot.rotated !== !!entry.rotated) {
    const { iw, ih, angle } = tileArt(docAt(grid, entry)?.img, spot.w, spot.h, spot.rotated);
    tile.style.setProperty("--iw", iw + "%");
    tile.style.setProperty("--ih", ih + "%");
    tile.style.setProperty("--angle", angle + "deg");
  }
  // 文档可能就地更新，不能保留原格子对象的引用。
  return { x: entry.x, y: entry.y, rotated: !!entry.rotated };
}

export function gridView(grid, ui, stripeId) {
  const { key, cols, rows, lockedSet, list, box } = grid;
  const cell = box ? Math.min(90, 388 / cols, 424 / rows) : key === "wh" ? 672 / Math.max(cols, rows) : 609 / 8;
  const equipped = new Set(Object.values(grid.actor.system.equipment ?? {}));
  let used = 0;
  const tiles = [];
  for (const [idx, p] of list.entries()) {
    const { x, y, w, h, rotated, uuid } = p;
    const item = docAt(grid, p);
    if (!item || x + w > cols || y + h > rows) continue;
    const tier = TIERS.findIndex(t => t.key === item.system.rarity) + 1;
    const big = w > 1 && h > 1;
    used += w * h;
    tiles.push({
      idx, uuid, col: x + 1, row: y + 1, w, h, name: item.name, img: item.img,
      frame: tileFrame(w, h, stripeId), size: big ? "large" : "small-item" + (h * w === 1 ? " single" : ""),
      rarity: TIERS[tier - 1]?.key ?? "none", indent: [0, 1, 2, 4, 3, 2][tier],
      cy: big ? "55%" : "50%", gradeLabel: numerals[tier], grade: marks(tier), worn: equipped.has(item.id),
      box: item.type === "container", locked: pinned(item),
      count: item.system.stackable && item.system.quantity > 1 ? item.system.quantity : null,
      // 旋转前的图像包围框，避免横向武器旋转后被短边裁掉。
      ...tileArt(item.img, w, h, rotated),
    });
  }
  return { key, ui, cols, rows, tiles, used, max: key === "bag" ? 40 : cols * rows,
    cells: buildCells(cols, rows, new Set(), lockedSet), dense: cell < 46,
    width: cell * cols, height: cell * rows, owner: grid.actor.name, name: box?.name, img: box?.img,
    note: box && [box.system.allowTypes, box.system.allowCategories].filter(Boolean).join(" · ") };
}

export function recipeView(recipe) {
  const ingDetails = recipe.ingDetails.map(i => ({ ...i, stock: i.infinite ? "∞" : i.available }));
  const limit = recipe.canCraft ? Math.min(99, ...ingDetails.map(i =>
    i.infinite ? 99 : Math.floor(i.available / i.quantity))) : 0;
  return { ...recipe, ingDetails, limit, type: recipe.outputItemData?.type,
    reason: !ingDetails.length || !recipe.outputItemData ? "未配置" : "缺材料",
    query: [recipe.name, recipe.outputName, ...ingDetails.map(i => i.name)].join(" ").toLowerCase() };
}

// V1 的 _render 返回时窗口可能仍在隐藏。连续两次可见的帧回调之间，浏览器才有机会画出营地底色。
export function waitForCampPaint(root, crest, signal) {
  return new Promise(resolve => {
    let frame, wasVisible = false;
    const done = () => {
      cancelAnimationFrame(frame);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const check = () => {
      const visible = root.isConnected && !document.hidden && crest.offsetWidth > 0 &&
        root.checkVisibility({ opacityProperty: true, visibilityProperty: true });
      if (visible && wasVisible) return done();
      wasVisible = visible;
      frame = requestAnimationFrame(check);
    };
    if (signal.aborted) return resolve();
    signal.addEventListener("abort", done, { once: true });
    frame = requestAnimationFrame(check);
  });
}

export class LimbusFullscreenCampSheet extends LimbusCampSheet {
  static get defaultOptions() {
    return { ...super.defaultOptions, classes: ["actor", "sheet", "lc-camp-window"], template: TEMPLATE,
      width: window.innerWidth, height: window.innerHeight, resizable: false, minimizable: false,
      dragDrop: [], tabs: [], submitOnClose: false, submitOnChange: false,
      scrollY: ['[data-ui="bagScroll"]', '[data-ui="recipeList"]'] };
  }
  get template() { return TEMPLATE; }

  _view = { search: "", type: "all", tiers: new Set(), charId: "", box: "", craft: false,
    recipeQ: "", category: "all", onlyReady: false, recipe: "", amount: 1, dest: "camp",
    flip: false, noLabels: false, simple: false, lastGrid: "wh" };

  async getData(options = {}) {
    const ctx = await super.getData(options);
    const v = this._view;
    const owned = game.actors.filter(a => a.type === "character" && a.isOwner);
    const char = owned.find(a => a.id === v.charId) ?? owned.find(a => a.id === game.user.character?.id)
      ?? owned.find(a => a.id === canvas?.tokens?.controlled?.[0]?.actor?.id) ?? owned[0];
    v.charId = char?.id ?? "";
    if (!char) v.dest = "camp";
    const wh = campGrid(this.actor, char, "wh");
    const bag = char && campGrid(this.actor, char, "bag");
    this._charGridCache = char ? { actorId: char.id, rows: bag.rows, tiles: bag.list } : null;
    const stripeId = "lc-camp-stripe-" + this.appId;
    const grids = new Map([["wh", wh]]);
    if (bag) grids.set("bag", bag);
    if (v.box) {
      try { grids.set(v.box, campGrid(this.actor, char, v.box)); }
      catch { v.box = ""; }
    }
    const recipes = ctx.recipes.map(recipeView).sort((a, b) => Number(b.canCraft) - Number(a.canCraft));
    const types = TYPES.map(([key, label, glyph]) => ({ key, label, icon: glyph,
      count: wh.list.filter(p => {
        const item = docAt(wh, p);
        return item && (key === "all" || kind(item) === key);
      }).length }));
    this._grids = grids;
    this._recipes = recipes;
    return { ...ctx, ...v, types, tiers: TIERS, categories, recipes, ready: recipes.filter(r => r.canCraft).length,
      players: owned.map(a => ({ id: a.id, name: a.name, selected: a.id === v.charId })),
      stripeId, crest, funnel, boxIcon: icon("box"), lockIcon: icon("lock"),
      desk: this.actor.getFlag(SYSTEM, "campDesk") || DESK,
      wh: gridView(wh, "whGrid", stripeId), bag: bag && gridView(bag, "bagGrid", stripeId),
      box: v.box && gridView(grids.get(v.box), "boxGrid", stripeId) };
  }

  // V1 会跳过渲染过程中的刷新。连续嵌入文档变动合并到最后一次，拖动中保留抓取点。
  async _render(force, options = {}) {
    if (this._closingCamp) return;
    this._nextCamp = { force: force || this._nextCamp?.force, options: { ...this._nextCamp?.options, ...options } };
    if (this._intro) return; // 开场结束后只重绘最新一次请求。
    if (this._drawingCamp) return this._drawingCamp;
    this._drawingCamp = this._flushCamp();
    try { await this._drawingCamp; } finally { this._drawingCamp = null; }
  }

  async _flushCamp() {
    while (this._nextCamp && !this._closingCamp && !this._intro) {
      if (this.rendered && (GridDnD.dragging || this._crafting)) {
        await new Promise(resolve => requestAnimationFrame(resolve));
        continue;
      }
      const { force, options } = this._nextCamp;
      this._nextCamp = null;
      if (force || !this.rendered) {
        try { await ensureCampStyles(); }
        catch (error) {
          if (this._closingCamp) return;
          console.error(error);
          ui.notifications.error("全屏营地样式加载失败，已切回原版。请检查系统文件并重启 Foundry。");
          if (force) new LimbusCampSheet(this.actor, { editable: this.isEditable }).render(true, options);
          return;
        }
        if (this._closingCamp) return;
      }
      const focused = this._root?.contains(document.activeElement) && document.activeElement;
      const saved = focused?.dataset?.ui && [focused.dataset.ui, focused.selectionStart, focused.selectionEnd];
      await super._render(force, { ...options, animate: false });
      if (!this.rendered || this._closingCamp) return;
      this.element[0].classList.add("lc-camp-window");
      this.element.stop?.(true, true);
      this.bringToTop();
      // 用窗口生命周期判定首次打开，避免 V1 预取数据或替换表单时跳过开场。
      if (!this._campOpened) {
        this._campOpened = true;
        // 先让窗口完成渲染，再从下一帧播放。
        void this._playCampOpening();
      }
      const input = saved && this._el[saved[0]];
      if (input && saved[1] != null) {
        input.focus({ preventScroll: true });
        input.setSelectionRange(saved[1], saved[2]);
      }
    }
  }

  async _playCampOpening() {
    const { stage, crest } = this._el;
    if (!crest || this._intro || this._closingCamp) return;
    const { signal } = this._events;
    // 篝火和金线直接挂在视口上，避开窗口及其内容层的显隐、裁切和层叠上下文。
    const overlay = document.createElement("div");
    overlay.className = "lc-camp lc-camp-intro";
    overlay.setAttribute("aria-hidden", "true");
    const layer = document.createElement("div");
    layer.dataset.ui = "opening";
    layer.hidden = true;
    layer.innerHTML = '<div class="seam"></div><div class="seam"></div><div class="mark"><div class="halo"></div></div>';
    overlay.append(layer);
    stage.classList.add("entering");
    stage.inert = true;
    let intro;
    try {
      intro = this._intro = campOpening(stage, crest, layer, OPEN_MS);
      await waitForCampPaint(this._root, crest, signal);
      if (signal.aborted || !stage.isConnected) return;
      document.body.append(overlay);
      // 玩家主动打开营地和点击篝火都播放完整开场，避免桌面端的减少动态效果直接跳过。
      await intro.play({ manual: true });
    } catch (error) {
      console.warn("limbusCompany_FVTT | 营地开场未完成", error);
    } finally {
      intro?.finish();
      if (this._intro === intro) this._intro = null;
      stage.classList.remove("entering");
      stage.inert = false;
      overlay.remove();
      if (!signal.aborted && this._nextCamp && !this._closingCamp) {
        const { force, options } = this._nextCamp;
        this.render(force, options);
      }
    }
  }

  _releaseCamp() {
    this._intro?.finish();
    this._events?.abort();
    for (const node of this._root?.querySelectorAll("[data-grid]") ?? []) GridDnD.unregister(node);
    this._onCgTileHoverEnd(null, true);
  }

  close(options = {}) {
    if (!this._closingCamp) {
      this._nextCamp = null;
      this._closingCamp = this._closeCamp(options).finally(() => { this._closingCamp = null; });
    }
    return this._closingCamp;
  }

  async _closeCamp(options) {
    for (const [id, move] of pendingMoves) if (move.sheet === this) finishMove(id);
    // V1 可能还在替换表单。立即停用旧表单，再等最后一次渲染落地。
    if (this._root) this._root.inert = true;
    this._releaseCamp();
    await this._drawingCamp?.catch(() => {});
    const root = this._root;
    const host = root?.closest(".lc-camp-window");
    this._releaseCamp();
    this._editUnlocked = false;
    // 解除全屏固定尺寸，防止 V1 关闭后仍有窗口覆盖画布。
    host?.classList.remove("lc-camp-window");
    if (host) host.style.visibility = "hidden";
    try {
      await super.close({ ...options, animate: false, submit: false, force: true });
    } finally {
      if (root?.isConnected) (host ?? root).remove();
      if (host?.isConnected) host.style.removeProperty("visibility");
      this._campOpened = false;
      this._root = null;
      this._el = null;
    }
  }

  activateListeners(html) {
    this._releaseCamp();
    const root = this._root = html[0].matches(".lc-camp") ? html[0] : html[0].querySelector(".lc-camp");
    if (this._closingCamp) {
      root.inert = true;
      return;
    }
    super.activateListeners(html);
    const el = this._el = Object.fromEntries([...root.querySelectorAll("[data-ui]")].map(n => [n.dataset.ui, n]));
    // Foundry 可能禁用权限为 NONE 的整个表单。仅恢复本模板的控件，实际写操作仍由 GM 校验。
    root.querySelectorAll("input,button,select").forEach(n => { n.disabled = false; n.readOnly = false; });
    root.querySelectorAll("[data-icon]").forEach(n => {
      const svg = icon(n.dataset.icon);
      if (n.tagName === "I") n.outerHTML = svg;
      else n.innerHTML = svg;
    });
    const v = this._view;
    this._events = new AbortController();
    const { signal } = this._events;
    if (!this._campOpened && el.crest) el.stage.classList.add("entering");
    const fit = () => {
      const s = Math.min(innerWidth / 1500, innerHeight / 900);
      const w = innerWidth / s, h = innerHeight / s;
      const main = root.querySelector("main");
      const layout = Math.min(1516, Math.max(1400, w - 168));
      Object.assign(el.stage.style, { width: w + "px", height: h + "px", transform: `translate(-50%,-50%) scale(${s})` });
      main.style.top = 102 + (h - 900) / 2 + "px";
      main.style.width = layout + "px";
      main.style.setProperty("--divider", -(layout - 1324) / 4 + "px");
      this._intro?.align();
    };
    fit();
    window.addEventListener("resize", fit, { signal });
    root.addEventListener("submit", e => e.preventDefault(), { signal });
    root.addEventListener("pointerdown", e => {
      if (!e.target.closest('[data-ui="popup"]')) el.popup.hidden = true;
      if (!e.target.closest('.rSearch,[data-act="filter"]') && el.recipeFilter) el.recipeFilter.hidden = true;
    }, { capture: true, signal });
    root.addEventListener("click", e => {
      const btn = e.target.closest("button");
      if (btn) void this._click(btn).catch(err => ui.notifications.warn(err.message));
    }, { signal });
    window.addEventListener("keydown", e => {
      if (ui.activeWindow !== this || GridDnD.dragging || e.repeat || e.altKey) return;
      if (this._intro && e.key !== "Escape") return;
      if (e.key === "Escape") {
        if (document.querySelector(".limbus-context-menu")) return;
        const open = [el.popup, el.recipeFilter, el.veil].find(n => n && !n.hidden);
        if (open) open.hidden = true;
        else void this.close();
      } else if (e.target.closest?.("input,select,textarea,[contenteditable=true]") || !el.veil.hidden) return;
      else if ((e.ctrlKey || e.metaKey) && e.code === "KeyZ") this._send({ action: "undo", from: v.lastGrid });
      else if (e.ctrlKey || e.metaKey) return;
      else if (e.code === "KeyV") this._switch({ simple: !v.simple });
      else if (e.code === "KeyC") this._switch({ craft: !v.craft, box: "" });
      else if (e.key === "/") el.search.focus();
      else return;
      e.preventDefault();
      e.stopImmediatePropagation();
    }, { signal, capture: true });
    el.search.addEventListener("input", () => { v.search = el.search.value; this._filter(); }, { signal });
    el.player?.addEventListener("change", () => this._switch({ charId: el.player.value }), { signal });
    if (el.deposit) el.deposit.disabled = !this._grids.get("bag").list.some(p => docAt(this._grids.get("bag"), p)?.type === "material");
    for (const node of root.querySelectorAll("[data-grid]")) this._bindGrid(node);
    if (v.craft) {
      el.recipeQ.addEventListener("input", () => { v.recipeQ = el.recipeQ.value; this._filterRecipes(); }, { signal });
      el.onlyReady.addEventListener("change", () => { v.onlyReady = el.onlyReady.checked; this._filterRecipes(); }, { signal });
      this._filterRecipes();
    } else this._filter();
  }

  _switch(change) {
    Object.assign(this._view, change);
    this.render(false);
  }

  _filter() {
    const v = this._view, el = this._el;
    const word = v.search.trim().toLowerCase();
    const active = !!(word || v.type !== "all" || v.tiers.size);
    for (const btn of this._root.querySelectorAll("[data-type],[data-tier]")) {
      const selected = btn.dataset.type ? btn.dataset.type === v.type : v.tiers.has(btn.dataset.tier);
      btn.classList.toggle("selected", selected);
      btn.setAttribute("aria-pressed", selected);
    }
    const needed = new Set(v.craft && this._recipes.find(r => r.id === v.recipe)?.ingDetails.map(i => i.name) || []);
    const matches = item => (!v.tiers.size || v.tiers.has(item.system.rarity)) &&
      (v.type === "all" || kind(item) === v.type) &&
      [item.name, item.system.category, item.system.tags].join(" ").toLowerCase().includes(word);
    let count = 0;
    for (const tile of el.whGrid.querySelectorAll(".tile")) {
      const item = fromUuidSync(tile.dataset.itemUuid);
      if (!item) continue;
      const items = [item], seen = new Set([item.uuid]);
      for (const current of items) {
        if (current.type !== "container") continue;
        for (const p of current.system.contents) {
          const child = p.uuid && !seen.has(p.uuid) && fromUuidSync(p.uuid);
          if (child) { items.push(child); seen.add(p.uuid); }
        }
      }
      const visible = matches(item) || !!word && items.some(matches);
      count += Number(visible);
      tile.classList.toggle("match", visible && active);
      tile.classList.toggle("muted", !visible);
      tile.classList.toggle("ingredient", visible && items.some(i => needed.has(i.name)));
    }
    el.clear.disabled = !active;
    el.matches.textContent = active ? "找到 " + count + " 件" : "";
  }

  _filterRecipes() {
    const el = this._el, v = this._view;
    const list = this._recipes.filter(r => (!v.onlyReady || r.canCraft) &&
      (v.category === "all" || v.category === r.type) && r.query.includes(v.recipeQ.trim().toLowerCase()));
    if (!list.some(r => r.id === v.recipe)) { v.recipe = list[0]?.id ?? ""; v.amount = 1; }
    el.empty.hidden = list.length > 0;
    el.recipeType.textContent = categories.find(c => c.key === v.category).label + " ▾";
    el.filterToggle.classList.toggle("active", v.category !== "all" || v.onlyReady);
    for (const b of el.recipeFilter.querySelectorAll("[data-category]")) b.setAttribute("aria-pressed", b.dataset.category === v.category);
    for (const row of el.recipeList.querySelectorAll("[data-recipe]")) {
      row.hidden = !list.some(r => r.id === row.dataset.recipe);
      row.classList.toggle("chosen", row.dataset.recipe === v.recipe);
    }
    el.recipeList.querySelector(".chosen")?.scrollIntoView({ block: "nearest" });
    const r = list.find(r => r.id === v.recipe);
    for (const info of el.craft.querySelectorAll("[data-detail]")) {
      info.hidden = info.dataset.detail !== v.recipe;
      if (info.hidden || !r) continue;
      v.amount = Math.max(1, Math.min(v.amount, r.limit));
      info.querySelector("[data-output]").textContent = v.amount * r.outputQuantity;
      info.querySelector("[data-amount]").textContent = v.amount;
      info.querySelector('[data-act="inc"]').disabled = v.amount >= r.limit;
      info.querySelector('[data-act="dec"]').disabled = v.amount <= 1;
      info.querySelector('[data-act="make"]').disabled = !r.canCraft || !!this._crafting;
      for (const n of info.querySelectorAll("[data-need]")) n.textContent = n.dataset.need * v.amount;
      for (const btn of info.querySelectorAll("[data-dest]")) {
        btn.disabled = btn.dataset.dest === "bag" && !v.charId;
        btn.classList.toggle("chosen", btn.dataset.dest === v.dest);
      }
    }
    this._filter();
  }

  _clearFilters(search = "") {
    Object.assign(this._view, { search, type: "all" });
    this._view.tiers.clear();
    this._el.search.value = search;
    this._filter();
  }

  async _click(btn) {
    const el = this._el, v = this._view, d = btn.dataset;
    if (d.act === "close") return this.close();
    if (this._crafting) return;
    if (d.type) { v.type = d.type; return this._filter(); }
    if (d.tier) {
      if (!v.tiers.delete(d.tier)) v.tiers.add(d.tier);
      return this._filter();
    }
    if (d.recipe) { v.recipe = d.recipe; v.amount = 1; return this._filterRecipes(); }
    if (d.category) { v.category = d.category; return this._filterRecipes(); }
    if (d.dest) { v.dest = d.dest; return this._filterRecipes(); }
    if (d.find) return this._clearFilters(v.search === d.find ? "" : d.find);
    switch (d.act) {
      case "replay": return this._playCampOpening();
      case "bench": return this._switch({ craft: !v.craft, box: "" });
      case "back": return this._switch({ box: "" });
      case "compare": return this._switch({ simple: !v.simple });
      case "clear": return this._clearFilters();
      case "filter": el.recipeFilter.hidden = !el.recipeFilter.hidden; return;
      case "resetRecipes":
        Object.assign(v, { category: "all", recipeQ: "", onlyReady: false });
        el.recipeQ.value = "";
        el.onlyReady.checked = false;
        return this._filterRecipes();
      case "inc": case "dec": v.amount += d.act === "inc" ? 1 : -1; return this._filterRecipes();
      case "sort": return this._send({ action: "sort", from: d.in });
      case "undo": return this._send({ action: "undo", from: v.lastGrid });
      case "deposit": return this._send({ action: "deposit", from: "bag" });
      case "empty": return this._send({ action: "empty", from: v.box });
      case "make": return this._make(btn);
      case "settings": return this._settings();
      case "dismiss": el.veil.hidden = true; return;
      case "apply": return this._apply();
    }
    if (!game.user.isGM || !this._editUnlocked) return;
    switch (d.act) {
      case "add":
        Object.assign(v, { recipeQ: "", onlyReady: false, category: "all" });
        await this._onAddRecipe();
        return this._switch({ recipe: this.actor.system.recipes.at(-1)?.id });
      case "deleteRecipe":
        if (await Dialog.confirm({ title: "删除配方", content: "<p>从此营地删除所选配方？</p>" }))
          return this._onDeleteRecipe({ currentTarget: btn, stopPropagation() {} });
        return;
      case "defaultSize": el.cols.value = el.rows.value = 12; return;
      case "resetDesk": this._desk = ""; return;
      case "desk": {
        const Picker = foundry.applications?.apps?.FilePicker?.implementation ?? FilePicker;
        new Picker({ type: "image", current: this._desk, callback: path => { this._desk = path; } }).browse(this._desk);
      }
    }
  }

  _settings() {
    const el = this._el;
    this._desk = this.actor.getFlag(SYSTEM, "campDesk") || "";
    el.native.replaceChildren();
    // 保留 Foundry 原生「配置角色卡」等按钮，包括切回原版的入口。
    for (const action of this.element[0].querySelectorAll(":is(.window-header,.lc-hd-menu) :is(.header-button,.header-control)")) {
      if (action.matches(".close,.document-id-link,[data-action=close],[data-action=copyUuid]")) continue;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "small";
      button.textContent = action.textContent.trim() || action.title || action.dataset.tooltip || "配置角色卡";
      button.addEventListener("click", () => action.click(), { signal: this._events.signal });
      el.native.append(button);
    }
    el.veil.hidden = false;
  }

  async _apply() {
    const el = this._el;
    if (game.user.isGM && this._editUnlocked) {
      const width = el.cols.valueAsNumber, height = el.rows.valueAsNumber;
      if (![width, height].every(n => Number.isInteger(n) && n >= 1 && n <= 20)) throw Error("仓库的宽高应为 1 到 20 的整数。");
      if (this.actor.system.warehouseContents.some(p => p.x + p.w > width || p.y + p.h > height))
        throw Error("缩小后有物品超出边界，请先移开这些物品。");
      await this.actor.update({ "system.warehouseSize": { width, height }, ["flags." + SYSTEM + ".campDesk"]: this._desk });
    }
    this._switch({ flip: el.flip.checked, noLabels: !el.labels.checked });
  }

  async _make(btn) {
    const v = this._view;
    const recipe = this._recipes.find(r => r.id === v.recipe);
    if (!recipe?.canCraft || this._crafting) return;
    const request = { action: "craft", recipeId: v.recipe, dest: v.dest, amount: v.amount };
    this._crafting = true;
    btn.disabled = true;
    try {
      if (!await this._runCraftProgress(btn) || this._closingCamp) return;
      await this._send(request);
      v.amount = 1;
    } finally {
      this._crafting = false;
      if (this.rendered && !this._closingCamp) this.render(false);
    }
  }

  _bindGrid(node) {
    const root = this._root;
    const { signal } = this._events;
    const listen = (el, type, handler) => el.addEventListener(type, handler, { signal });
    const grid = { ...this._grids.get(node.dataset.grid), node };
    const { key, cols, rows, box, actor } = grid;
    for (const [id, move] of pendingMoves) {
      if (move.sheet !== this || move.msg.from !== key || move.actorId !== actor.id) continue;
      if (!previewMove(grid, move.msg, move.before)) finishMove(id);
    }
    const slot = tile => grid.list[Number(tile.dataset.placementIdx)];
    GridDnD.register(node, {
      key: key === "wh" ? "campWarehouse:" + this.actor.uuid : box ? "container:" + key : "bag:" + actor.uuid,
      cols, rows, scaledGrid: true, placements: () => grid.list, lockedSet: () => grid.lockedSet,
      editable: () => !this._crafting,
      stackAccepts: (tile, payload) => sameStack(fromUuidSync(tile.dataset.itemUuid), fromUuidSync(payload.uuid)),
      tileAccepts: (tile, payload) => !tile.classList.contains("cg-tile-container") ||
        canContainerAccept(fromUuidSync(tile.dataset.itemUuid), fromUuidSync(payload.uuid)).ok,
      payloadFor: tile => {
        const p = slot(tile), doc = docAt(grid, p);
        if (!doc) return null;
        const idx = Number(tile.dataset.placementIdx);
        const source = key === "wh" ? { fromCampWarehouse: { campActorId: actor.id, placementIdx: idx, offX: 0, offY: 0 } }
          : box ? { fromContainer: { containerId: box.id, actorId: actor.id, placementIdx: idx } }
          : { fromBag: { actorId: actor.id, itemId: doc.id } };
        return { ...source, type: "Item", uuid: p.uuid, x: p.x, y: p.y, w: p.w, h: p.h,
          rotated: p.rotated, placementIdx: idx, itemMeta: { type: doc.type,
            system: { category: doc.system.category, subtype: doc.system.subtype } } };
      },
    });
    listen(node, "dragover", e => e.preventDefault());
    listen(node, "drop", e => {
      e.stopPropagation();
      e.preventDefault();
      this._onCgTileHoverEnd(null, true);
      const raw = LimbusCampSheet._getDragData(e);
      if (raw?.type !== "Item") return;
      const cell = e.target.closest(".cg-cell");
      const tile = e.target.closest(".cg-tile-container");
      const stack = !tile && e.target.closest(".tile")?.dataset.itemUuid;
      if (!tile && !cell && !stack) return;
      const from = raw.fromContainer ? game.actors.get(raw.fromContainer.actorId)?.items.get(raw.fromContainer.containerId)?.uuid
        : this._grids.get("wh").list.some(p => p.uuid === raw.uuid) ? "wh"
        : this._grids.get("bag")?.list.some(p => p.uuid === raw.uuid) ? "bag" : null;
      if (!from) {
        // 侧栏、合集包和其他角色拖入沿用原版 GM 导入。
        if (game.user.isGM && key === "wh" && cell && !raw.fromCampWarehouse && !raw.fromContainer)
          void this._onCgCellDrop({ originalEvent: e, currentTarget: cell, preventDefault() {} });
        return;
      }
      const to = tile?.dataset.itemUuid ?? key;
      if (to === raw.uuid) return;
      this._send({ action: "move", from, to, uuid: raw.uuid, rotated: !!raw.rotated !== !!raw.rotatePending,
        stack, target: tile || stack ? null : { x: Number(cell.dataset.x), y: Number(cell.dataset.y) } }, grid);
    });
    for (const tile of node.querySelectorAll(".tile")) {
      const item = docAt(grid, slot(tile));
      const base = { from: key, uuid: tile.dataset.itemUuid };
      const quick = key === "wh" || (box && actor === this.actor) ? "bag" : "wh";
      const open = () => {
        if (item.type === "container") return this._switch({ craft: false, box: item.uuid });
        if (item.type === "recipebook" && !box) return this._useRecipeBook(item);
        item.sheet?.render(true, { focus: true });
      };
      listen(tile, "pointerdown", e => {
        if (e.button !== 0 || this._crafting || this._closingCamp || this._root !== root || !root.isConnected) return;
        this._onCgTileHoverEnd(null, true);
        if (e.altKey || e.ctrlKey || e.metaKey) {
          e.stopPropagation();
          e.preventDefault();
          return this._send({ ...base, action: e.altKey ? "pin" : "move", to: quick });
        }
        root.querySelector('.tile[aria-pressed="true"]')?.setAttribute("aria-pressed", false);
        tile.setAttribute("aria-pressed", true);
      });
      listen(tile, "dblclick", e => { if (!e.altKey && !e.ctrlKey && !e.metaKey) open(); });
      listen(tile, "keydown", e => { if (e.key === "Enter") open(); });
      listen(tile, "mouseenter", e => this._onCgTileHoverStart(e));
      listen(tile, "mouseleave", e => this._onCgTileHoverEnd(e));
      listen(tile, "mousedown", e => {
        if (e.button === 1) { e.preventDefault(); toggleTitleCardLock(this._campTitleCard); }
      });
      listen(tile, "contextmenu", e => {
        e.preventDefault();
        this._onCgTileHoverEnd(null, true);
        const entry = slot(tile);
        const extra = [];
        if (item.type === "container") extra.push(["打开容器", "box-open", open]);
        if (item.type === "recipebook" && !box) extra.push(["添加营地配方", "scroll", open]);
        extra.push([pinned(item) ? "解锁位置" : "锁定位置", "lock", () => this._send({ ...base, action: "pin" })]);
        if (entry.w !== entry.h) extra.push(["旋转物品", "rotate", () =>
          this._send({ ...base, action: "move", to: key, rotated: !entry.rotated, target: { x: entry.x, y: entry.y } }, grid)]);
        const transfer = to => {
          const send = quantity => this._send({ ...base, action: "move", to, quantity });
          if (!item.system.stackable || item.system.quantity <= 1) return send(null);
          const max = item.system.quantity;
          new Dialog({
            title: "转移物品",
            content: `<label>转移数量<input type="number" name="qty" min="1" max="${max}" value="${max}" required></label>`,
            buttons: { ok: { label: "转移", callback: html => send(Number(html.find("input").val())) },
              cancel: { label: "取消" } }, default: "ok",
          }).render(true);
        };
        if (key !== "wh") extra.push(["存入仓库", "warehouse", () => transfer("wh")]);
        if (key !== "bag" && this._view.charId) extra.push(["取到背包", "bag-shopping", () => transfer("bag")]);
        inventoryMenu(e, item, { extra,
          split: quantity => this._send({ ...base, action: "split", quantity }),
          remove: key === "wh" && game.user.isGM && this._editUnlocked ? () => item.deleteDialog() : null,
        });
      });
    }
  }

  async _onCgTileHoverStart(event) {
    if (document.querySelector(".limbus-context-menu")) return;
    const tile = event.currentTarget;
    await super._onCgTileHoverStart(event);
    if (!this._campTitleCard || !tile.isConnected || this._campTitleCard.data("tcLocked")) return;
    const r = tile.getBoundingClientRect();
    const left = r.right + 300 < innerWidth ? r.right + 8 : Math.max(8, r.left - 288);
    this._campTitleCard.addClass("lc-camp-tip").css({ left, top: Math.max(8, Math.min(r.top, innerHeight - 508)) });
  }

  _send(data, grid) {
    if (!game.user.isGM && !activeGM()) return ui.notifications.warn("请等待 GM 上线后再操作营地。");
    if (data.action === "sort" || (data.action === "move" && data.from === data.to && !data.stack)) this._view.lastGrid = data.from;
    const msg = { ...data, type: "campGrid", campActorId: this.actor.id, userId: game.user.id, charId: this._view.charId };
    if (grid && data.action === "move" && data.from === data.to && data.target && !data.stack) {
      const before = previewMove(grid, msg);
      if (before) {
        const id = msg.moveId = foundry.utils.randomID();
        // GM 离线或断线时也不能让未确认的位置永久留在本地。
        const timer = setTimeout(() => finishMove(id, true), 5000);
        pendingMoves.set(id, { sheet: this, msg, before, actorId: grid.actor.id, timer });
      }
    }
    if (game.user.isGM) return LimbusFullscreenCampSheet.handleGridMessage(msg, true);
    game.socket.emit(SOCKET, msg);
  }

  static async handleGridMessage(msg, local = false) {
    if (msg.action === "notice") {
      if (game.user.id === msg.userId) {
        finishMove(msg.moveId, true);
        ui.notifications.warn(Handlebars.escapeExpression(msg.message));
      }
      return;
    }
    if (!game.user.isGM || (!local && activeGM()?.id !== game.user.id)) return;
    const id = msg.campActorId;
    const queue = LimbusCampSheet._opQueues;
    const prev = queue.get(id) ?? Promise.resolve();
    const next = prev.catch(() => {}).then(async () => {
      const camp = game.actors.get(id), char = game.actors.get(msg.charId);
      const user = game.users.get(msg.userId);
      if (!user?.active || (!local && user.isGM) || camp?.type !== "camp") return;
      if (msg.charId && (char?.type !== "character" || !char.testUserPermission(user, "OWNER")))
        throw Error("找不到有权操作的角色。");
      if (msg.action !== "craft") return inventoryAction(camp, char, msg);
      if (!Number.isInteger(msg.amount) || msg.amount < 1 || msg.amount > 99) return;
      for (let i = 0; i < msg.amount; i++) {
        const r = camp.system.recipes.find(r => r.id === msg.recipeId);
        if (!r?.outputItemData || (!user.isGM && r.hidden) || !r.ingredients.length) return;
        if (msg.dest === "bag" && !char) throw Error("请先选择接收产出的角色。");
        const stock = LimbusCampSheet._collectWarehouseStock(camp).items;
        const ingredients = LimbusCampSheet._getIngredientDetails(r, stock);
        if (ingredients.some(ing => !ing.sufficient)) throw Error("仓库材料不足。");
        if (msg.dest !== "bag" && !char) {
          const cap = r.outputItemData.system?.capacity ?? {};
          const { list, cols, rows } = campGrid(camp, char, "wh");
          if (!autoPlace(list, cap.w ?? 1, cap.h ?? 1, cols, rows)) throw Error("请预留仓库空间，或选择接收产出的角色。");
        }
        await LimbusCampSheet._gmExecuteCraft(msg);
      }
    }).catch(error => {
      if (local) {
        finishMove(msg.moveId, true);
        ui.notifications.warn(error.message);
      } else game.socket.emit(SOCKET, { type: "campGrid", action: "notice", userId: msg.userId,
        moveId: msg.moveId, message: error.message });
    }).finally(() => { if (queue.get(id) === next) queue.delete(id); });
    queue.set(id, next);
    return next;
  }
}
