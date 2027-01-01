import { dragEventData } from "../helpers/foundry-compat.mjs";
import { bindInventoryBox } from "./inventory-ui.mjs";
import { QuickActionHUD } from "./quick-action-hud.mjs";
import { LimbusActorSheet } from "./actor-sheet.mjs";
import { buildBuffTitleCard, toggleTitleCardLock } from "./item-sheet.mjs";
import { getBagItems, packBagGrid, BAG_COLS, BAG_ROWS } from "../helpers/bag-grid.mjs";
import { GridDnD } from "../helpers/grid-dnd.mjs";
import { chaosMarks, groupSkills, resistance, gradeName, editFields, statusBadge, shieldMeter } from "./fullscreen-data.mjs";
import { captureSheetView, playSheetMotion } from "./fullscreen-motion.mjs";
import { editPortrait, portraitTokenizer } from "./fullscreen-portrait.mjs";
import { ensureFullscreenStyles, ensureInventoryBoxStyles } from "./fullscreen-styles.mjs";
import { bindCatalog, newCatalogState } from "./fullscreen-catalog.mjs";

const SYSTEM = "limbusCompany_FVTT";
const ASSETS = "systems/limbusCompany_FVTT/assets/";
const clamp = (value, max = 1) => Math.max(0, Math.min(value, max));
const portraitVisible = new Set(); // 当前客户端的显示偏好，观察者也可以切换
const portraitFlag = "flags.limbusCompany_FVTT.fullscreenPortrait";

function plainText(html) {
  const template = document.createElement("template");
  template.innerHTML = html.replace(/<br\s*\/?\s*>|<\/p>/gi, "\n");
  return template.content.textContent.trim();
}

function bindPortrait(sheet, el) {
  const actor = sheet.actor;
  const image = el["portrait-image"];
  const art = el["portrait-art"];
  const tokenizer = portraitTokenizer();
  if (tokenizer) {
    const hint = "点击打开 Tokenizer · Shift 点击选图 · 拖动调整位置";
    el["portrait-layer"].querySelector(".lc-art-tip").textContent = hint;
    art.setAttribute("aria-label", "玩家头像，" + hint);
  }
  const saved = actor.getFlag(SYSTEM, "fullscreenPortrait");
  let x = clamp(saved?.x ?? 0.5),
    y = clamp(saved?.y ?? 0.5);
  let dx = 0,
    dy = 0,
    drag,
    ignoreClick = false;

  function position() {
    if (!image.naturalWidth || !art.clientWidth) return;
    const w = art.clientWidth,
      h = art.clientHeight;
    const scale = 1.16 * Math.max(w / image.naturalWidth, h / image.naturalHeight);
    dx = image.naturalWidth * scale - w;
    dy = image.naturalHeight * scale - h;
    image.style.width = w + dx + "px";
    image.style.height = h + dy + "px";
    image.style.transform = "translate(" + -dx * x + "px," + -dy * y + "px)";
  }

  function sync() {
    const shown = portraitVisible.has(actor.uuid);
    el["portrait-layer"].hidden = !shown;
    el.portrait.setAttribute("aria-pressed", shown);
    el.portrait.title = shown ? "隐藏立绘" : "显示立绘";
    art.disabled = !shown || !sheet.isEditable || !sheet._editUnlocked;
    if (art.disabled) drag = null;
    position();
  }

  el.portrait.onclick = () => {
    if (portraitVisible.has(actor.uuid)) portraitVisible.delete(actor.uuid);
    else portraitVisible.add(actor.uuid);
    sync();
  };
  art.onpointerdown = (event) => {
    if (art.disabled || event.button !== 0) return;
    ignoreClick = false;
    drag = { startX: event.clientX, startY: event.clientY, x, y };
    art.setPointerCapture(event.pointerId);
  };
  art.onpointermove = (event) => {
    if (!drag || art.disabled) return;
    const mx = event.clientX - drag.startX,
      my = event.clientY - drag.startY;
    if (!ignoreClick && Math.hypot(mx, my) < 5) return;
    ignoreClick = true;
    art.classList.add("moving");
    x = clamp(drag.x - mx / (dx || 1));
    y = clamp(drag.y - my / (dy || 1));
    position();
  };
  art.onpointerup = () => {
    if (drag && ignoreClick && !art.disabled) actor.update({ [portraitFlag]: { x, y } }, { render: false });
    art.classList.remove("moving");
    drag = null;
  };
  art.onpointercancel = () => {
    if (drag) ({ x, y } = drag);
    drag = null;
    art.classList.remove("moving");
    position();
  };
  art.onclick = async (event) => {
    if (art.disabled || !sheet.isEditable || !sheet._editUnlocked || (event.detail && ignoreClick)) return;
    return editPortrait(sheet, event, (path) => {
      if (sheet.isEditable && sheet._editUnlocked && !art.disabled) {
        return actor.update({ img: path, [portraitFlag]: { x: 0.5, y: 0.5 } });
      }
    });
  };
  image.onload = position;
  sheet._portraitObserver = new ResizeObserver(position);
  sheet._portraitObserver.observe(art);
  return sync;
}

/** 独立注册，沿用原角色卡的数据、行动池和文档操作，不修改原卡模板。 */
export class LimbusFullscreenSheet extends LimbusActorSheet {
  static get defaultOptions() {
    return {
      ...super.defaultOptions,
      classes: ["sheet", "actor", "lc-fullscreen-window"],
      width: window.innerWidth,
      height: window.innerHeight,
      resizable: false,
      minimizable: false,
      submitOnChange: false,
      submitOnClose: false,
      tabs: [],
      dragDrop: [],
      scrollY: ['[data-ui="pane-1"]', '[data-ui="skill-list"]', '[data-ui="bag-grid"]', '[data-ui="status"]'],
    };
  }

  get template() {
    return "systems/limbusCompany_FVTT/templates/actor/fullscreen-character.hbs";
  }

  page = 1;
  _catalog = newCatalogState();

  async _onOpenBackgroundWizard(event) {
    event.preventDefault();
    if (!this.isEditable || this.actor.system.background?.uuid) return;
    const { FullscreenBackground } = await import("./fullscreen-background.mjs");
    new FullscreenBackground(this.actor).render(true);
  }

  async _onLearnPointsClick(event) {
    event.preventDefault();
    if (!this.isEditable) return;
    const { FullscreenLearning } = await import("./fullscreen-learning.mjs");
    new FullscreenLearning(this.actor).render(true);
  }

  async getData() {
    const data = await super.getData();
    const { system, config, panicCounters, attributes } = data;
    data.canTrain = this.isEditable && this.actor.getTrainUpgradeCandidates().some(row => row.canUpgrade);
    const panic = this.actor.items.get(system.panicSlots?.panic);
    const dots = (side, order) => order.map((index) => ({ index, lit: panicCounters[side] >= index }));
    // 老角色可能只保存了有内容的前几个格子。
    data.basicSkills = Array.from(
      { length: 6 },
      (_, slotIndex) =>
        data.basicSkills[slotIndex] ?? {
          slotIndex,
          item: null,
          itemId: null,
          frameImg: this._resolveFrameImg(null),
        },
    );
    const bagItems = getBagItems(this.actor);
    const bagGrid = packBagGrid(bagItems, BAG_COLS, BAG_ROWS, system.bagLayout);
    this._bagGridCache = bagGrid;
    this._fsData = Object.assign(data, {
      actor: this.actor,
      sheetPage: this.page,
      sheetPages: ["总览", "物品", "技能", "恐慌"].map((label, i) => ({
        label, number: i + 1, active: this.page === i + 1,
      })),
      chaosMarks: chaosMarks(system),
      buffs: data.buffs.map(statusBadge),
      shield: shieldMeter(system),
      bagItems,
      bagGrid,
      fields: editFields(this.actor, attributes),
      xpFill: clamp(data.xpPercent, 100),
      hpFill: clamp(data.hpPercent, 100),
      canAdvance: this.isEditable && system.xp.next > 0 && system.xp.value >= system.xp.next,
      physical: ["slash", "blunt", "pierce"].map((key) =>
        resistance({
          key, value: data.displayResistances[key],
          label: config.CATEGORY_LABELS_ZH[key],
          icon: config.CATEGORY_ICON_PATHS[key],
        }),
      ),
      sins: data.sinResistances.map(resistance),
      gear: data.equipmentGrid.filter((slot) => slot.item),
      grouped: groupSkills(data.basicSkills, data.defenseSkill).map((slot) => ({
        ...slot,
        frameImg: new URL(slot.frameImg, document.baseURI).href,
      })),
      egoSkills: data.egoSkills.map((slot) => ({ ...slot, gradeName: gradeName(slot.grade) })),
      hasEgo: data.egoSkills.some((slot) => slot.item),
      fearDots: dots("fear", [3, 2, 1]),
      resolveDots: dots("resolve", [1, 2, 3]),
      panic: {
        img: panic?.img || ASSETS + "panice/Public_Panic.png",
        name: panic?.name ?? "未设置",
        text: panic ? plainText(panic.system.description ?? "") : "将「陷入恐慌」卡拖入此处。",
      },
    });
    return data;
  }

  /** 营地固定在 90，普通物品和对话框从 100 起。点击全屏卡不提升窗口。 */
  bringToTop() {
    const host = this.element?.[0];
    if (host) host.style.zIndex = "89";
  }

  // V1 在 RENDERING 期间会跳过第二次渲染。合并期间收到的请求，最后再取一次最新数据。
  async _render(force, options = {}) {
    if (this._closingFullscreen) return;
    cancelAnimationFrame(this._refreshFrame);
    this._refreshFrame = null;
    const pending = this._pendingFullscreen;
    this._pendingFullscreen = {
      force: force || !!pending?.force,
      options: { ...pending?.options, ...options },
    };
    if (this._fullscreenRender) return this._fullscreenRender;
    // 物品拖动中保留原网格和抓取点。松手或取消后只重绘最后一次。
    if (GridDnD.dragging && this.rendered) {
      const afterDrop = () => {
        const next = this._pendingFullscreen;
        if (!next) return;
        if (GridDnD.dragging) this._refreshFrame = requestAnimationFrame(afterDrop);
        else this.render(next.force, next.options);
      };
      this._refreshFrame = requestAnimationFrame(afterDrop);
      return;
    }
    this._fullscreenRender = Promise.resolve().then(async () => {
      try {
        while (this._pendingFullscreen && !this._closingFullscreen) {
          const next = this._pendingFullscreen;
          this._pendingFullscreen = null;
          await this._renderFullscreen(next.force, next.options);
        }
      } finally {
        this._fullscreenRender = null;
      }
    });
    return this._fullscreenRender;
  }

  async _renderFullscreen(force, options) {
    // V1 渲染状态和窗口是否已经播放过入场动画是两件事。
    const first = !this._watchIds;
    const snapshot = first ? captureSheetView(this.actor, options.limbusToken ?? this.token?.object, undefined, this.mirrored ? "npc" : "character") : null;
    if (first && force) {
      try {
        await Promise.all([ensureFullscreenStyles(), ensureInventoryBoxStyles()]);
      } catch (error) {
        console.error("limbusCompany_FVTT | 全屏角色卡样式加载失败", error);
        ui.notifications.error("全屏角色卡样式加载失败，本次打开原版角色卡。请确认系统文件完整并重启 Foundry。");
        return new LimbusActorSheet(this.actor, { editable: this.isEditable }).render(true);
      }
    }
    await super._render(force, { ...options, animate: false });
    if (!this.rendered || this._closingFullscreen) return;

    const host = this.element[0];
    host.classList.add("lc-fullscreen-window");
    this.bringToTop();
    this._watchFullscreen();
    if (first) {
      // 结束原生 jQuery 窗口动画，等表单挂载后再从起点播放左右两栏。
      this.element.stop?.(true, true);
      this._sheetView = snapshot;
      void playSheetMotion(this, true);
    }
  }

  // HUD、GM 代写和未链接 Token 也会改动当前角色。若 Foundry 已主动重绘，
  // _render 会取消本帧的补绘；移动 Token 本身不会触发重绘。
  _watchFullscreen() {
    if (this._watchIds) return;
    const refresh = (actor) => {
      if (this._closingFullscreen || this._pendingFullscreen || this._refreshFrame != null) return;
      if (actor?.uuid !== this.actor.uuid) return;
      this._refreshFrame = requestAnimationFrame(() => {
        this._refreshFrame = null;
        if (!this._closingFullscreen && this._fullscreenRoot?.isConnected) this.render(false, { focus: false });
      });
    };
    const itemChanged = (item) => {
      // 背景通过 UUID 关联，世界物品和合集物品的父级都不是当前角色。
      const linkedBackground = item.type === "background" && item.uuid === this.actor.system.background?.uuid;
      refresh(linkedBackground ? this.actor : item.parent);
    };
    this._watchIds = {
      updateActor: Hooks.on("updateActor", refresh),
      updateToken: Hooks.on("updateToken", (token, change = {}) => {
        if (change.delta || change.actorData || change.system) refresh(token.actor);
      }),
      createItem: Hooks.on("createItem", itemChanged),
      updateItem: Hooks.on("updateItem", itemChanged),
      deleteItem: Hooks.on("deleteItem", itemChanged),
    };
    window.addEventListener("keydown", this._onSheetKey, true);
  }

  _onSheetKey = (event) => {
    if (event.code !== "KeyC" || event.isComposing) return;
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.target.isContentEditable || event.target.closest?.("input, textarea, select")) return;
    // 多张卡同时打开时只关最上面的一张，未打开全屏卡时仍由 Foundry 处理 C。
    const sheets = document.querySelectorAll(".lc-fullscreen-window .lc-sheet, .lc-character-menu");
    if (sheets[sheets.length - 1] !== this._fullscreenRoot) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!event.repeat) void this.close();
  };

  close(options = {}) {
    if (!this._closingFullscreen) {
      this._pendingFullscreen = null;
      this._closingFullscreen = this._closeFullscreen(options).finally(() => {
        this._closingFullscreen = null;
      });
    }
    return this._closingFullscreen;
  }

  async _closeFullscreen(options) {
    // 先等正在替换 HTML 的渲染结束，避免关掉旧表单后又插入一张无法更新的新表单。
    await this._fullscreenRender?.catch(() => {});
    const root = this._fullscreenRoot;
    const host = root?.closest(".lc-fullscreen-window");
    try {
      await playSheetMotion(this, false, options.animate !== false);
    } finally {
      this._sheetView = null;
      window.removeEventListener("keydown", this._onSheetKey, true);
      for (const [name, id] of Object.entries(this._watchIds ?? {})) Hooks.off(name, id);
      this._watchIds = null;
      cancelAnimationFrame(this._refreshFrame);
      this._refreshFrame = null;
      this._portraitObserver?.disconnect();
      this._onItemHoverEnd(true);
      GridDnD.unregister(root?.querySelector('[data-ui="bag-grid"]'));
      this._editUnlocked = false;
      this._popup = null;
      this._inventoryBox = null;
      this._catalog.filtering = false;
      // 交还给 V1 关闭时解除 fullscreen 的固定高度、定位等 !important 规则。
      host?.classList.remove("lc-fullscreen-window");
      if (host) host.style.visibility = "hidden";
      try {
        await super.close({ ...options, animate: false, submit: false, force: true });
      } finally {
        // 只清理本次关闭的旧表单，避免残留一张已从文档应用中注销的卡。
        if (root?.isConnected) (host ?? root).remove();
        this._fullscreenRoot = null;
      }
    }
  }

  // HUD 点击状态时打开此面板。原版仍按原有路径切到战斗页。
  openStatusPanel() {
    this._popup = "status";
    this.render(true, { focus: true });
  }

  activateListeners(html) {
    super.activateListeners(html);
    const root = html[0].matches(".lc-sheet") ? html[0] : html[0].querySelector(".lc-sheet");
    GridDnD.unregister(this._fullscreenRoot?.querySelector('[data-ui="bag-grid"]'));
    this._fullscreenRoot = root;
    if (this._motion) this._motion.paint(root);
    else if (!this._watchIds) root.dataset.motion = "waiting";
    const el = Object.fromEntries(Array.from(root.querySelectorAll("[data-ui]"), (n) => [n.dataset.ui, n]));
    this._portraitObserver?.disconnect();
    this._onItemHoverEnd(true);
    // FormApplication 在只读模式下可能禁用所有按钮，导航和窗口操作仍可使用。
    root
      .querySelectorAll(
        ".lc-actions button, .lc-tabs button, .catalog-header button, .lc-popup button, [data-ui=filter-panel] button",
      )
      .forEach((button) => {
        button.disabled = false;
      });
    root.addEventListener("submit", (event) => event.preventDefault());
    const syncPortrait = bindPortrait(this, el);
    this._bindToolbar(root, el, syncPortrait);
    const refresh = this._bindCatalog(root, el);
    const tabs = [...root.querySelectorAll('[role="tab"]')];
    const select = (page) => {
      if (this.page !== page) this._catalog.filtering = false;
      this.page = page;
      tabs.forEach((tab, i) => {
        const active = page === i + 1;
        tab.setAttribute("aria-selected", active);
        tab.tabIndex = active ? 0 : -1;
        el["pane-" + (i + 1)].hidden = !active;
      });
      el["inventory-foot"].hidden = page !== 2 && page !== 3;
      for (const index of [0, 2]) el["inventory-foot"].children[index].hidden = page === 3;
      if (el["pc-foot"]) el["pc-foot"].hidden = page !== 4;
      refresh();
    };
    tabs.forEach((tab, i) => {
      tab.onclick = () => select(i + 1);
      tab.onkeydown = (e) => {
        if (!["ArrowLeft", "ArrowRight"].includes(e.key)) return;
        e.preventDefault();
        const next = tabs[(i + (e.key === "ArrowLeft" ? tabs.length - 1 : 1)) % tabs.length];
        next.focus();
        next.click();
      };
    });
    select(this.page);
    if (el["pc-roll"]) el["pc-roll"].onclick = () => this.actor.performPanicCheck();
    root.querySelectorAll(".combat-activate-btn, .combat-clear-btn").forEach((btn) => {
      btn.addEventListener("click", () => QuickActionHUD.onActorUpdate(this.actor));
    });
    root.addEventListener("keydown", (event) => {
      if (event.target.matches('[role="button"]') && ["Enter", " "].includes(event.key)) {
        event.preventDefault();
        event.target.click();
      }
    });
    if (!this._fsData.observing) bindInventoryBox(this, root, root.querySelector(".inv-equipment"), this.actor, "[data-bag][data-doc]");
    this._bindDocuments(root);
    if (this.isEditable && !this._fsData.observing) this._bindDrops(root);
  }

  _bindCatalog(root, el) {
    return bindCatalog(this, root, el, this._fsData, this._catalog);
  }

  _bindToolbar(root, el, syncPortrait) {
    const closeSheet = (event) => {
      event.preventDefault();
      event.stopPropagation();
      void this.close();
    };
    el.close.addEventListener("click", closeSheet);
    root.addEventListener("dblclick", (event) => {
      // 左侧场景透过表单显示。锁定的头像也会透传点击，不能误当成场景。
      if (!el["portrait-layer"].hidden || event.button !== 0) return;
      if (event.target !== root && !event.target.matches(".lc-effects")) return;
      const { left, right, top } = root.querySelector(".lc-bottom").getBoundingClientRect();
      if (event.clientX >= left && event.clientX < right && event.clientY < top) closeSheet(event);
    });
    el.uuid.onclick = async () => {
      try {
        if (game.clipboard?.copyPlainText) await game.clipboard.copyPlainText(this.actor.uuid);
        else await navigator.clipboard.writeText(this.actor.uuid);
        ui.notifications.info("已复制文档 UUID");
      } catch {
        ui.notifications.warn("无法访问剪贴板，文档 UUID 为 " + this.actor.uuid);
      }
    };
    const popup = (name) => {
      if (name === "editor" && (!this._editUnlocked || !this.isEditable)) return;
      this._popup = name;
      root.querySelectorAll(".lc-popup").forEach((panel) => {
        panel.hidden = panel.dataset.ui !== name;
      });
      el.menu.setAttribute("aria-expanded", name === "more");
      if (name === "more") this._nativeActions(el["native-actions"]);
    };
    const syncLock = () => {
      if (!this.isEditable) this._editUnlocked = false;
      el.lock.disabled = !this.isEditable;
      el.lock.setAttribute("aria-pressed", !this._editUnlocked);
      el.lock.title = this._editUnlocked ? "锁定编辑" : "解锁编辑";
      root.classList.toggle("lc-editing", this._editUnlocked);
      root.querySelectorAll('button[data-panel="editor"]').forEach((b) => {
        b.disabled = !this._editUnlocked;
      });
      this._applyEditLockState($(root));
      syncPortrait();
    };
    syncLock();
    popup(this._popup);
    el.lock.onclick = () => {
      this._editUnlocked = !this._editUnlocked;
      syncLock();
      if (!this._editUnlocked && this._popup === "editor") popup(null);
    };
    el.menu.onclick = () => popup(this._popup === "more" ? null : "more");
    root.addEventListener("click", (event) => {
      if (event.target.closest(".lc-actions")) return;
      const link = event.target.closest("[data-panel]");
      if (link) popup(link.dataset.panel);
      else if (
        !event.target.closest(".lc-popup") ||
        event.target.closest("[data-dismiss]") ||
        event.target.closest('[data-ui="more"] button')
      )
        popup(null);
    });
    if (!el.save) return;
    const initial = new Map(Array.from(el.editor.querySelectorAll("[data-field]"), (f) => [f, f.value]));
    el.save.onclick = async () => {
      if (!this.isEditable || !this._editUnlocked) return;
      const patch = {};
      for (const [field, original] of initial) {
        if (field.value === original) continue;
        const value = field.type === "number" ? field.valueAsNumber : field.value.trim();
        if (value === "" || (field.type === "number" && !Number.isFinite(value))) {
          field.focus();
          return ui.notifications.warn("请填写有效的角色资料。");
        }
        if (field.dataset.field === "system.sanity.value" && !field.reportValidity()) return;
        patch[field.dataset.field] = value;
      }
      popup(null);
      if (Object.keys(patch).length) await this.actor.update(patch);
    };
  }

  _nativeActions(container) {
    // 保留原生回调和其他模组注册的窗口按钮，包括从新卡切回原卡的入口。
    container.replaceChildren();
    const controls = this.element[0].querySelectorAll(
      ":is(.window-header,.lc-hd-menu) :is(.header-button,.header-control)",
    );
    for (const action of controls) {
      if (action.matches(".close,.document-id-link,[data-action='close'],[data-action='copyUuid']")) continue;
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = action.textContent.trim() || action.title || action.dataset.tooltip || action.ariaLabel;
      button.onclick = () => action.click();
      container.append(button);
    }
  }

  _bindDocuments(root) {
    const selector = "[data-doc],[data-buff-name]";
    $(root)
      .on("dblclick", "[data-doc]", (e) => {
        this._onItemHoverEnd(true);
        this.actor.items.get(e.currentTarget.dataset.doc)?.sheet?.render(true);
      })
      .on("mouseenter", selector, (event) => {
        if (GridDnD.dragging) return;
        const { doc, buffName } = event.currentTarget.dataset;
        const item = this.actor.items.get(doc);
        this._onItemHoverEnd(true);
        const card = buffName ? buildBuffTitleCard(buffName) : item && this._buildTitleCard(item);
        if (!card?.length) return;
        this._titleCard = card;
        card.css({ position: "fixed", zIndex: 99998, visibility: "hidden" }).appendTo(document.body);
        const { width, height } = card[0].getBoundingClientRect();
        const right = root.querySelector(".lc-right").getBoundingClientRect();
        const bottom = root.querySelector(".lc-bottom").getBoundingClientRect().top;
        let left = Math.min(
          right.left - 0.108 * right.width - width / 2,
          right.left + 0.073 * right.width - width,
        );
        if (this.mirrored) left = right.right + right.width * 0.035;
        let top = Math.min(bottom * 0.64 - height / 2, bottom - height - 8);
        if (buffName) {
          left = event.clientX - width - 12;
          if (left < 8) left = event.clientX + 12;
          top = event.clientY - height / 2;
        }
        card.css({
          left: Math.max(8, Math.min(left, innerWidth - width - 8)),
          top: Math.max(8, Math.min(top, innerHeight - height - 8)),
          visibility: "visible",
        });
        this._finalizeTitleCard();
      })
      .on("mouseleave", selector, () => this._onItemHoverEnd())
      .on("mousedown", selector, (event) => {
        if (event.button !== 1) return;
        event.preventDefault();
        toggleTitleCardLock(this._titleCard);
      });
  }

  _bindDrops(root) {
    const skillPane = root.querySelector('[data-ui="pane-3"]');
    const sockets = skillPane.querySelectorAll(".skill-socket");
    // 槽位在父类绑定完事件后创建，双击只打开文档，不触发原版双击卸下。
    $(root).on("dragstart", "button[draggable=true]", (event) => {
      this._onItemHoverEnd(true);
      const btn = event.currentTarget;
      const item = this.actor.items.get(btn.dataset.doc);
      if (!item) return;
      const original = event.originalEvent;
      // 列表装备和槽间换位都在起拖时标记，dragover 阶段无法再读取拖放数据。
      if (item.type === "skill") {
        skillPane.classList.add("dragging-skill");
        for (const socket of sockets) {
          const { slotType, grade } = socket.dataset;
          const matches = slotType === item.system.type && (slotType !== "ego" || grade === item.system.egoDiceRating);
          socket.classList.toggle("compatible", matches);
        }
      }
      if (btn.matches(".equip-slot,.skill-slot-wrap")) {
        return this._onDragStart({ currentTarget: btn, dataTransfer: original.dataTransfer });
      }
      const payload = { type: "Item", uuid: item.uuid };
      if (btn.hasAttribute("data-bag")) payload.fromBag = { actorId: this.actor.id, itemId: item.id };
      this._setIconDragImage(original, btn, item.img);
      original.dataTransfer.setData("text/plain", JSON.stringify(payload));
    });
    root.addEventListener("pointerdown", (event) => {
      if (event.target.closest(".cg-item-tile")) this._onItemHoverEnd(true);
    });
    const targets = ".equip-slot,.skill-slot-wrap";
    let highlighted;
    const highlight = (target) => {
      if (skillPane.classList.contains("dragging-skill") && !target?.classList.contains("compatible")) target = null;
      if (highlighted === target) return;
      highlighted?.classList.remove("drop-target");
      target?.classList.add("drop-target");
      highlighted = target;
    };
    const clearDrag = () => {
      highlight(null);
      if (!skillPane.classList.contains("dragging-skill")) return;
      skillPane.classList.remove("dragging-skill");
      for (const socket of sockets) socket.classList.remove("compatible");
    };
    root.addEventListener("dragover", (event) => {
      event.preventDefault();
      highlight(event.target.closest(targets));
    });
    root.addEventListener("dragleave", (event) => {
      if (!root.contains(event.relatedTarget)) highlight(null);
    });
    root.addEventListener("dragend", clearDrag);
    root.addEventListener("drop", (event) => {
      event.preventDefault();
      event.stopPropagation();
      clearDrag();
      if (event.target.closest(".panic-slot")) return;
      const data = dragEventData(event);
      if (data.type !== "Item") return;
      // 货架购买和战利品领取由来源窗口处理，不能把它们当作普通目录物品导入。
      if (data.fromShelf || data.fromLootGrid) return;
      if (data.fromCampWarehouse) {
        // 复用已打开营地的取出流程，保留 GM 代写、数量、旋转和目标格校验。
        const camp = Object.values(ui.windows ?? {}).find(
          (app) => app.actor?.id === data.fromCampWarehouse.campActorId && app._charGridCache?.actorId === this.actor.id,
        );
        const cell = event.target.closest(".cg-cell");
        if (!camp || !cell) return;
        return camp._onCharGridDrop($.Event(event, { currentTarget: cell }));
      }
      const target = event.target.closest(targets);
      const source = this.actor.items.contents.find((i) => i.uuid === data.uuid);
      // 移动已有技能不消耗星芒。替换槽位时让 Actor 按旧物品的退款校验预算。
      if (target && source?.type === "skill" && target.dataset.slotType === source.system.type) {
        if (source.system.type === "basic") {
          const from = data.fromSkillSlotType === "basic"
            ? Number(data.fromSkillSlot) : this.actor.system.skills.basic.indexOf(source.id);
          return this.actor.equipSkillToSlot(source.id, Number(target.dataset.slotIndex), from);
        }
        if (source.system.type === "ego" && target.dataset.grade !== source.system.egoDiceRating) {
          return ui.notifications.warn("此 E.G.O 与目标槽位的等级不符。");
        }
        if (target.dataset.doc === source.id) return;
        return this.actor.equipSkill(source.id);
      }
      if (target?.matches(".equip-slot") && data.fromContainer) return this._onDropItem(event, data);
      if (target?.matches(".equip-slot") && source?.type === "equipment" && !this._isItemGridEquipped(source.id)) {
        return this.actor.equipToGrid(source.id, Number(target.dataset.slot));
      }
      if (target) return this._onDropItem(event, data);
      if (source) {
        const bagTarget = event.target.closest("[data-bag]");
        const container = bagTarget && this.actor.items.get(bagTarget.dataset.doc);
        if (container?.type === "container" && (data.fromBag || Number.isInteger(data.fromEquipSlot))) {
          return this._storeBagItem(container, source);
        }
        if (
          Number.isInteger(data.fromEquipSlot) &&
          this.actor.system.equipment?.["slot" + data.fromEquipSlot] === source.id
        ) {
          return this.actor.unequipFromGrid(data.fromEquipSlot);
        }
        if (data.fromSkillSlotType && source.type === "skill") {
          return this.actor.unequipSkill(source.id, this._skillSlot({
            slotType: data.fromSkillSlotType, slotIndex: data.fromSkillSlot, grade: data.fromSkillGrade,
          }));
        }
        if (data.fromBag?.itemId === source.id) {
          const cell = event.target.closest(".cg-cell");
          if (cell) return this._onBagCellDrop($.Event(event, { currentTarget: cell }));
        }
      }
      return this._onDropItem(event, data);
    });
  }
}
