import { LimbusMerchantSheet, hasQty } from "./merchant-sheet.mjs";
import { editPortrait, portraitTokenizer } from "./fullscreen-portrait.mjs";
import { gridView, previewMove } from "./fullscreen-camp.mjs";
import { icon } from "./camp-art.mjs";
import { ensureMerchantStyles, ensureCampStyles } from "./fullscreen-styles.mjs";
import { captureSheetView, panSheetView, OPEN_MS, CLOSE_MS } from "./fullscreen-motion.mjs";
import { chaosMarks, shieldMeter, itemKind, itemTypes } from "./fullscreen-data.mjs";
import { GridDnD } from "../helpers/grid-dnd.mjs";
import { campGrid, campMoveSpot, sortedLayout } from "../helpers/camp-inventory.mjs";
import {
  itemAt,
  merchantGrid,
  shelfUpdate,
  bagLayout,
  restockItem,
  destination,
} from "../helpers/merchant-inventory.mjs";

const SYSTEM = "limbusCompany_FVTT";
const TEMPLATE = "systems/limbusCompany_FVTT/templates/actor/fullscreen-merchant.hbs";
const fmt = (n) => Number(n ?? 0).toLocaleString("en-US");
const pct = (n, max) => (max > 0 ? Math.max(0, Math.min(100, (100 * n) / max)) : 0);
const esc = (x) => foundry.utils.escapeHTML(String(x ?? ""));
const warn = (error) => ui.notifications.warn(error.message);
const owned = () => game.actors.filter((a) => a.type === "character" && a.isOwner);
const slotOf = (actor, item) =>
  Object.keys(actor.system.equipment ?? {}).find((k) => actor.system.equipment[k] === item.id);
const types = Object.entries(itemTypes).map(([key, name]) => ({ key, name }));
const delayFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));
const activeGM = () => game.users.activeGM ?? game.users.find((u) => u.isGM && u.active);

function tiles(grid, view, stripeId, cash) {
  const data = gridView(grid, grid.key === "bag" ? "bagView" : "shopView", stripeId);
  for (const tile of data.tiles) {
    const item = itemAt(grid.actor, tile.uuid);
    tile.type = itemKind(item);
    tile.query = [
      item.name,
      itemTypes[tile.type],
      item.system.category,
      CONFIG.LIMBUSCOMPANY.RARITY_LABELS?.[tile.rarity],
    ]
      .join(" ")
      .toLowerCase();
    tile.selected = view.selection?.uuid === tile.uuid;
    if (grid.key === "shop") {
      const price = LimbusMerchantSheet.buyPriceOf(grid.actor, grid.list[tile.idx]);
      tile.price = fmt(price);
      tile.poor = price > cash;
    }
  }
  return data;
}

export class LimbusFullscreenMerchantSheet extends LimbusMerchantSheet {
  static get defaultOptions() {
    return {
      ...super.defaultOptions,
      template: TEMPLATE,
      classes: ["sheet", "actor", "lc-merchant-window"],
      width: window.innerWidth,
      height: window.innerHeight,
      resizable: false,
      minimizable: false,
      submitOnClose: false,
      submitOnChange: false,
      tabs: [],
      dragDrop: [],
      scrollY: ['[data-ui="shopView"]', '[data-ui="bagView"]'],
    };
  }
  get template() {
    return TEMPLATE;
  }

  _view = { charId: "", search: "", filter: "", filters: false, restocking: false, selection: null, detail: "" };

  _myChar() {
    const players = owned();
    return (
      players.find((a) => a.id === this._view.charId) ??
      players.find((a) => a.id === game.user.character?.id) ??
      players.find((a) => a.id === globalThis.canvas?.tokens?.controlled?.[0]?.actor?.id) ??
      players[0]
    );
  }

  async getData() {
    const v = this._view,
      merchant = this.actor,
      isGM = game.user.isGM,
      player = this._myChar();
    if (!isGM) {
      v.restocking = false;
      this._editDraft = null;
    }
    if (v.charId !== player?.id) {
      v.charId = player?.id;
      v.selection = this._quote = null;
      v.detail = "";
    }
    const closed = !!merchant.system.closed;
    const stripeId = "lc-merchant-stripe-" + this.appId;
    const cash = player?.system.currency ?? 0;
    this._grids = { shop: merchantGrid(merchant), bag: player && campGrid(merchant, player, "bag") };
    if (v.selection && !this._resolve(v.selection)) v.selection = null;
    if (closed || v.restocking) v.selection = this._quote = null;
    if (this._quote) {
      const check = this._resolve(this._quote);
      if (!check || check.unit !== this._quote.unit || check.max < this._quote.qty) {
        this._quote = null;
        ui.notifications.warn("商品价格或库存已变化，请重新确认。");
      } else this._quote.max = check.max;
    }
    const ctx = {
      ...v,
      merchant,
      isGM,
      closed,
      stripeId,
      types,
      player,
      cash: fmt(cash),
      funds: fmt(merchant.system.merchantCurrency),
      sale: merchant.system.sale,
      quote: this._quote,
      boxIcon: icon("box"),
      shopName: merchant.getFlag(SYSTEM, "shopName") || "商店",
      portrait: v.portrait ?? !this._camera,
      shop: (!closed || v.restocking) && tiles(this._grids.shop, v, stripeId, cash),
    };
    if (!player || v.restocking) return ctx;
    const stats = player.system,
      bg = stats.background?.uuid;
    const background = bg && (await fromUuid(bg).catch(() => null));
    return {
      ...ctx,
      stats,
      origin: background?.system.subtitle?.trim() || background?.name,
      xp: pct(stats.xp.value, stats.xp.next),
      hp: pct(stats.hp.value, stats.hp.max),
      marks: chaosMarks(stats),
      shield: shieldMeter(stats),
      stellar: player.checkStellarCost(null),
      slots: Array.from({ length: 9 }, (_, idx) => ({
        idx,
        item: player.items.get(stats.equipment?.["slot" + idx]),
      })),
      bag: tiles(this._grids.bag, v, stripeId, cash),
    };
  }

  // 保留最后一次更新，避免连续文档写入或拖动中断导致显示旧库存。
  async _render(force, options = {}) {
    if (this._closingShop) return;
    this._next = { force: force || this._next?.force, options: { ...this._next?.options, ...options } };
    if (this._drawing) return this._drawing;
    this._drawing = this._flush();
    try {
      await this._drawing;
    } finally {
      this._drawing = null;
    }
  }

  async _flush() {
    while (this._next && !this._closingShop) {
      if (this.rendered && GridDnD.dragging) {
        await delayFrame();
        continue;
      }
      const { force, options } = this._next;
      this._next = null;
      const first = !this.rendered;
      if (first || force) {
        try {
          await Promise.all([ensureMerchantStyles(), ensureCampStyles()]);
        } catch (error) {
          if (this._closingShop) return;
          console.error(error);
          ui.notifications.error("全屏商人样式加载失败，请检查系统文件并重启 Foundry。");
          if (force) new LimbusMerchantSheet(this.actor).render(true, options);
          return;
        }
      }
      if (this._closingShop) return;
      if (first && force) {
        this._shopToken = options.limbusToken;
        this._camera = captureSheetView(this.actor, this._shopToken);
      }
      const focused = this._root?.contains(document.activeElement) && document.activeElement;
      const focus = focused?.dataset?.ui,
        cursor = focused?.selectionStart;
      await super._render(force, { ...options, limbusToken: options.limbusToken ?? this._shopToken, animate: false });
      if (!this.rendered || this._closingShop || !this._root) return;
      this.element[0].classList.add("lc-merchant-window");
      this.element.stop?.(true, true);
      if (first) {
        panSheetView(this._camera, false, OPEN_MS);
        this.element[0]
          .querySelector(".window-content")
          ?.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: 260 });
      }
      if (focus && this._el[focus]?.matches("input")) {
        this._el[focus].focus({ preventScroll: true });
        if (cursor != null) this._el[focus].setSelectionRange(cursor, cursor);
      }
    }
  }

  _unbind() {
    this._events?.abort();
    this._closeTitleCard();
    for (const node of this._root?.querySelectorAll("[data-grid]") ?? []) GridDnD.unregister(node);
  }
  close(options = {}) {
    if (!this._closingShop)
      this._closingShop = this._shutdown(options).finally(() => {
        this._closingShop = null;
      });
    return this._closingShop;
  }
  async _shutdown(options) {
    this._next = null;
    if (this._root) this._root.inert = true;
    this._unbind();
    await this._drawing?.catch(() => {});
    this._unbind();
    const host = this._root?.closest(".lc-merchant-window");
    if (host) {
      panSheetView(this._camera, true, CLOSE_MS);
      host.classList.remove("lc-merchant-window");
      host.style.visibility = "hidden";
    }
    this._camera = this._shopToken = this._quote = this._view.selection = null;
    this._view.restocking = false;
    this._editDraft = null;
    try {
      await super.close({ ...options, animate: false, submit: false, force: true });
    } finally {
      if (host?.isConnected) host.remove();
      this._root = this._el = null;
    }
  }

  // 设施查看权限可能是 NONE。只给自定义控件恢复交互，所有写入单独检查权限。
  activateListeners(html) {
    this._unbind();
    const root = (this._root = html[0].matches(".lc-merchant") ? html[0] : html[0].querySelector(".lc-merchant"));
    if (this._closingShop) {
      root.inert = true;
      return;
    }
    ActorSheet.prototype.activateListeners.call(this, html);
    const el = (this._el = Object.fromEntries([...root.querySelectorAll("[data-ui]")].map((n) => [n.dataset.ui, n])));
    this._events = new AbortController();
    const { signal } = this._events;
    const v = this._view;
    root.querySelectorAll("input,button,select").forEach((n) => {
      n.disabled = false;
      n.readOnly = false;
    });
    root.querySelectorAll("[data-icon]").forEach((n) => (n.innerHTML = icon(n.dataset.icon)));
    const fit = () => {
      el.stage.style.transform = `translate(-50%,-50%) scale(${Math.min(innerWidth / 2048, innerHeight / 1080)})`;
    };
    fit();
    window.addEventListener("resize", fit, { signal });
    el.leave.onclick = () => this.close();
    el.switch.onclick = () => {
      v.portrait = !root.classList.toggle("map");
      root.classList.remove("zoom");
      el.switch.setAttribute("aria-pressed", v.portrait);
      this._syncEdit();
      panSheetView(this._camera, false, OPEN_MS);
    };
    root.addEventListener("dblclick", (e) => this._onDoubleClick(e), { signal });
    el.more.onclick = () => this._menu();
    if (el.editLock) this._bindEdit();
    el.find.onclick = () => {
      v.filters = !v.filters;
      el.filters.hidden = !v.filters;
      if (v.filters) el.search.focus();
      else {
        el.search.value = el.filter.value = "";
        this._filter();
      }
    };
    el.filter.value = v.filter;
    el.search.oninput = el.filter.onchange = () => this._filter();
    if (el.deal) el.deal.onclick = () => this._prompt(v.selection);
    if (el.pockets) this._details();
    root.addEventListener("scroll", () => this._closeTitleCard(), { signal, capture: true });
    this._filter();
    this._bindQuote();
    for (const node of root.querySelectorAll("[data-grid]")) this._bindGrid(node);
    root.addEventListener("submit", (e) => e.preventDefault(), { signal });
    root.addEventListener(
      "click",
      (e) => {
        if (!e.target.closest('[data-ui="more"]')) el.menu.hidden = true;
        const btn = e.target.closest("[data-act]");
        if (btn) return void this._action(btn.dataset.act).catch(warn);
        const tile = e.target.closest("[data-item-uuid]");
        if (tile && !v.restocking && !tile.classList.contains("muted")) this._select(tile);
      },
      { signal },
    );
    for (const tile of root.querySelectorAll("[data-item-uuid]")) {
      tile.ondblclick = () => {
        if (tile.classList.contains("muted")) return;
        if (v.restocking) return this._edit(tile.dataset.itemUuid);
        this._prompt({ side: tile.dataset.side, uuid: tile.dataset.itemUuid });
      };
      tile.oncontextmenu = (e) => {
        e.preventDefault();
        if (v.restocking) this._edit(tile.dataset.itemUuid);
        else itemAt(this._grids[tile.dataset.side].actor, tile.dataset.itemUuid)?.sheet.render(true);
      };
      tile.onmouseenter = (e) => {
        if (!GridDnD.dragging && !tile.classList.contains("muted")) this._onTileHover(e);
      };
      tile.onmouseleave = () => this._closeTitleCard();
      tile.onkeydown = (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          tile.ondblclick();
        }
      };
    }
    root.addEventListener("pointerdown", () => this._closeTitleCard(), { signal });
    root.addEventListener("dragover", (e) => e.preventDefault(), { signal });
    root.addEventListener(
      "drop",
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        void this._drop(e).catch(warn);
      },
      { signal },
    );
    window.addEventListener(
      "keydown",
      (e) => {
        if (GridDnD.dragging || e.repeat || e.isComposing || !root.isConnected) return;
        if (!root.contains(e.target) && ui.activeWindow !== this) return;
        if (e.key === "Escape") {
          if (this._quote) this._dismiss();
          else if (!el.menu.hidden) el.menu.hidden = true;
          else if (this._editDraft) {
            this._editDraft = null;
            this._syncEdit();
          } else if (v.filters) el.find.click();
          else if (v.restocking) this._action("stock");
          else this.close();
        } else if (e.key === "/" && !e.target.closest?.("input,select,textarea") && !this._quote) {
          if (!v.filters) el.find.click();
          el.search.focus();
        } else return;
        e.preventDefault();
        e.stopImmediatePropagation();
      },
      { capture: true, signal },
    );
  }

  _resolve(ref) {
    if (!ref) return;
    const { uuid, side } = ref,
      grid = this._grids[side];
    const item = itemAt(grid?.actor, uuid);
    const p = grid?.list.find((p) => p.uuid === uuid);
    if (!item || !p) return;
    const buy = side === "shop";
    const unit = buy ? LimbusMerchantSheet.buyPriceOf(this.actor, p) : LimbusMerchantSheet.sellPriceOf(item);
    return { item, unit, buy, max: hasQty(item) ? item.system.quantity : 1 };
  }
  _select(tile) {
    const ref = { uuid: tile.dataset.itemUuid, side: tile.dataset.side };
    this._view.selection = ref;
    if (ref.side === "bag") {
      this._view.detail = ref.uuid;
      this._details();
    }
    this._filter();
  }
  _filter() {
    const el = this._el,
      v = this._view;
    v.search = el.search.value;
    v.filter = el.filter.value;
    const q = v.search.trim().toLowerCase();
    for (const t of el.shopView?.querySelectorAll(".tile") ?? []) {
      const match = (!v.filter || t.dataset.type === v.filter) && t.dataset.match.includes(q);
      t.classList.toggle("muted", !match);
      if (!match && v.selection?.uuid === t.dataset.itemUuid) v.selection = null;
      t.setAttribute("aria-pressed", t.dataset.itemUuid === v.selection?.uuid);
    }
    const current = this._resolve(v.selection);
    if (el.deal) {
      el.deal.disabled = !current || !this._grids.bag || this.actor.system.closed;
      el.deal.title = current ? (current.buy ? "购买" : "出售") + " · " + current.item.name : "请先选择物品";
    }
  }
  _prompt(ref, dropAt) {
    if (!ref || this._quote || this._view.restocking) return;
    const player = this._grids.bag?.actor;
    if (!player?.isOwner) return ui.notifications.warn("请先选择自己拥有的角色。");
    if (this.actor.system.closed) return ui.notifications.warn("商店已打烊。");
    const current = this._resolve(ref);
    if (!current) return ui.notifications.warn("物品已不在原处。");
    const { item, unit, buy, max } = current;
    if (!buy && unit <= 0) return ui.notifications.warn("该物品没有定价，无法出售。");
    if (!max) return ui.notifications.warn("库存不足。");
    this._view.selection = ref;
    this._quote = {
      ...ref,
      unit,
      max,
      qty: 1,
      dropAt,
      buy,
      name: item.name,
      img: item.img,
      action: buy ? "购买" : "出售",
      available: buy ? "库存" : "持有",
      total: buy ? "应付" : "应收",
      kind: itemTypes[itemKind(item)],
      worn: !buy && !!slotOf(player, item),
    };
    this.render(false);
  }
  _dismiss() {
    this._quote = null;
    this.render(false);
  }
  _bindQuote() {
    const q = this._quote,
      el = this._el;
    if (!q || !el.qty) return;
    this._root.querySelector("main").inert = true;
    const char = this._grids.bag.actor;
    const update = () => {
      const qty = el.qty.valueAsNumber;
      const ok = Number.isSafeInteger(qty) && qty >= 1 && qty <= q.max;
      if (ok) q.qty = qty;
      el.minus.disabled = qty <= 1;
      el.plus.disabled = qty >= q.max;
      const total = q.unit * q.qty;
      el.total.textContent = fmt(total);
      el.after.textContent = fmt(char.system.currency + (q.buy ? -total : total));
      let reason = !ok
        ? "请输入有效数量"
        : q.buy && total > char.system.currency
          ? "持有的眼不足"
          : !q.buy && total > this.actor.system.merchantCurrency
            ? "商人资金不足"
            : "";
      try {
        destination(q.buy ? this._grids.bag : this._grids.shop, this._resolve(q).item, q.dropAt);
      } catch (error) {
        reason = error.message;
      }
      el.reason.textContent = reason;
      el.reason.hidden = !reason;
      el.confirm.disabled = !!reason;
      return !reason;
    };
    el.qty.oninput = update;
    el.minus.onclick = () => {
      el.qty.stepDown();
      update();
    };
    el.plus.onclick = () => {
      el.qty.stepUp();
      update();
    };
    el.confirm.onclick = () => {
      if (this._quote !== q || !update() || !char.isOwner) return;
      const gm = activeGM();
      if (!gm) return ui.notifications.warn("当前没有在线 GM，无法结算。");
      const msg = {
        type: q.buy ? "merchantBuy" : "merchantSell",
        merchantId: this.actor.id,
        charId: char.id,
        itemUuid: q.uuid,
        qty: q.qty,
        unit: q.unit,
        dropAt: q.dropAt,
        userId: game.user.id,
      };
      el.confirm.disabled = true;
      this._view.selection = null;
      this._dismiss();
      if (gm.id === game.user.id) LimbusMerchantSheet.handleSocketMsg(msg);
      else game.socket.emit("system." + SYSTEM, msg);
    };
    update();
  }

  _details() {
    const v = this._view,
      el = this._el,
      player = this._grids.bag.actor;
    const slots = Object.values(player.system.equipment);
    const item =
      itemAt(player, v.detail) ??
      player.items.get(slots.find(Boolean)) ??
      itemAt(player, this._grids.bag.list[0]?.uuid);
    if (!item) {
      el.selected.hidden = true;
      return;
    }
    v.detail = item.uuid;
    for (const tile of el.pockets.querySelectorAll("[data-item-uuid]")) {
      tile.setAttribute("aria-pressed", tile.dataset.itemUuid === v.detail);
      if (tile.hasAttribute("data-slot")) {
        tile.ondragstart = (e) => {
          e.dataTransfer.setData(
            "text/plain",
            JSON.stringify({
              type: "Item",
              uuid: tile.dataset.itemUuid,
              fromEquipSlot: Number(tile.dataset.slot),
              fromActor: player.id,
            }),
          );
        };
      }
    }
    const s = item.system,
      cfg = CONFIG.LIMBUSCOMPANY;
    el.selected.hidden = false;
    el.itemName.textContent = item.name;
    el.kind.textContent = [itemTypes[itemKind(item)], s.category].filter(Boolean).join("　");
    el.tier.textContent = cfg.RARITY_LABELS?.[s.rarity] ?? "";
    el.tier.style.color = cfg.RARITY_COLORS?.[s.rarity] ?? "#ffc458";
    const tags = Array.isArray(s.tags) ? s.tags : String(s.tags ?? "").split(/[,，]/);
    el.tags.replaceChildren(
      ...tags.filter(Boolean).map((text) => {
        const t = document.createElement("small");
        t.textContent = text;
        return t;
      }),
    );
    el.wear.hidden = item.type !== "equipment";
    el.wear.textContent = slotOf(player, item) ? "卸下" : "装备";
    el.wear.onclick = () => void this._wear(item).catch(warn);
    el.use.dataset.itemId = item.id;
    el.use.textContent = item.type === "skillbook" ? "学习" : "使用";
    el.use.onclick = (e) => {
      if (!player.isOwner) return;
      if (item.type === "skillbook") return player.sheet._onSkillBookLearn(e);
      return player.sheet._activateItem(item);
    };
  }
  async _wear(item, slot) {
    const actor = this._grids.bag.actor;
    if (!actor.isOwner || item?.type !== "equipment" || !actor.items.has(item.id)) return;
    const from = slotOf(actor, item);
    this._view.detail = item.uuid;
    if (slot == null && from) return actor.unequipFromGrid(Number(from.slice(4)));
    const gear = actor.system.equipment;
    const idx = slot ?? Array.from({ length: 9 }, (_, i) => i).find((i) => !gear["slot" + i]);
    if (idx == null) throw Error("装备栏已满。");
    if (!from) return actor.equipToGrid(item.id, idx);
    if (from !== "slot" + idx)
      return actor.update({
        ["system.equipment." + from]: gear["slot" + idx] ?? null,
        ["system.equipment.slot" + idx]: item.id,
      });
  }

  _bindGrid(node) {
    const key = node.dataset.grid,
      grid = this._grids[key];
    grid.node = node;
    GridDnD.register(node, {
      key: "shop:" + this.appId + ":" + key,
      cols: grid.cols,
      rows: grid.rows,
      scaledGrid: true,
      placements: () => grid.list,
      editable: () => !this._quote && (this._view.restocking || !!this._grids.bag?.actor.isOwner),
      payloadFor: (tile) => {
        const idx = Number(tile.dataset.placementIdx),
          p = grid.list[idx];
        if (!p || tile.classList.contains("muted")) return null;
        return {
          type: "Item",
          uuid: p.uuid,
          side: key,
          placementIdx: idx,
          x: p.x,
          y: p.y,
          w: p.w,
          h: p.h,
          rotated: p.rotated,
        };
      },
      onRelease: (payload, hover, turn, event) => {
        const target = document.elementFromPoint(event.clientX, event.clientY);
        if (!this._root?.contains(target)) return true;
        const { uuid, side } = payload;
        const slot = target.closest("[data-slot]");
        const rotated = !!payload.rotated !== turn;
        const at = hover?.ok ? { x: hover.x, y: hover.y, rotated } : null;
        if (side === "bag" && slot) void this._wear(itemAt(grid.actor, uuid), Number(slot.dataset.slot)).catch(warn);
        else if (
          !this._view.restocking &&
          target.closest(side === "shop" ? '[data-ui="customer"],.seal' : '[data-ui="merchant"],.seal')
        ) {
          this._prompt({ uuid, side }, at);
        } else if (hover?.root === node && at && (side === "bag" || this._view.restocking)) {
          this._move(key, uuid, at);
        }
        return true;
      },
    });
  }
  _move(key, uuid, at) {
    // 与营地相同，松手当帧移动真实图块，写入失败后再按最新文档还原。
    const before = previewMove(this._grids[key], { uuid, rotated: at.rotated, target: at });
    if (!before) return;
    const move = async (grid) => {
      const entry = grid.list.find((p) => p.uuid === uuid);
      const unchanged = entry && entry.x === before.x && entry.y === before.y && !!entry.rotated === before.rotated;
      const spot = unchanged && campMoveSpot(grid, entry, at.rotated, at);
      if (!spot) throw Error("位置已变化，请重新放置。");
      Object.assign(entry, spot);
      return grid.actor.update(key === "shop" ? shelfUpdate(grid) : { "system.bagLayout": bagLayout(grid.list) });
    };
    if (key === "shop") return this._manage((grid) => move(grid));
    const char = this._grids.bag.actor;
    this._bagMoves = (this._bagMoves ?? Promise.resolve())
      .then(() => {
        if (char.isOwner) return move(campGrid(this.actor, char, "bag"));
      })
      .catch((error) => {
        if (this.rendered) this.render(false);
        warn(error);
      });
  }
  async _drop(e) {
    let data;
    try {
      data = JSON.parse(e.dataTransfer.getData("text/plain"));
    } catch {
      return;
    }
    if (data?.type !== "Item" || this._quote) return;
    if (this._view.restocking && game.user.isGM) {
      const node = e.target.closest("[data-grid]");
      let at;
      if (node) {
        const r = node.getBoundingClientRect(),
          grid = this._grids.shop;
        at = {
          x: Math.floor(((e.clientX - r.left) * grid.cols) / r.width),
          y: Math.floor(((e.clientY - r.top) * grid.rows) / r.height),
        };
      }
      const item = await Item.fromDropData(data);
      if (item) this._manage(() => restockItem(this.actor, item, at));
      return;
    }
    const player = this._grids.bag?.actor;
    if (!player?.isOwner || data.fromActor !== player.id || data.fromEquipSlot == null) return;
    const item = itemAt(player, data.uuid);
    if (!item || player.system.equipment["slot" + data.fromEquipSlot] !== item.id) return;
    const slot = e.target.closest("[data-slot]");
    if (slot) return this._wear(item, Number(slot.dataset.slot));
    if (e.target.closest('[data-ui="bagView"]')) return this._wear(item);
    if (e.target.closest('[data-ui="merchant"]')) this._prompt({ side: "bag", uuid: item.uuid });
  }
  // 仅接收本模板在补货状态下处理的落点，防止父类将同一次拖入再上架一次。
  async _onDropItem() {}

  _menu() {
    const el = this._el;
    el.menu.hidden = !el.menu.hidden;
    if (el.menu.hidden) return;
    el.native.replaceChildren();
    for (const action of this.element[0].querySelectorAll(".window-header :is(.header-button,.header-control)")) {
      if (action.matches(".close,.document-id-link,[data-action=close],[data-action=copyUuid]")) continue;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = action.textContent.trim() || action.title || action.dataset.tooltip || action.ariaLabel;
      btn.onclick = () => action.click();
      el.native.append(btn);
    }
  }
  _onDoubleClick(event) {
    if (event.button !== 0 || this._quote || GridDnD.dragging) return;
    const { target, clientX: x, clientY: y } = event;
    const root = this._root;
    if (target === this._el.scene) {
      if (!root.classList.contains("map")) {
        if (!this._editDraft) root.classList.toggle("zoom");
        return;
      }
      // 透明场景覆盖画布。只在商人 Token 范围内拉近，旁边的空地与卡片留白都可关闭。
      const token = this._shopToken ?? this.actor.getActiveTokens?.(false)?.find((t) => t.visible);
      const board = globalThis.canvas;
      const point =
        board?.canvasCoordinatesFromClient?.({ x, y }) ??
        board?.clientCoordinatesToCanvas?.({ x, y }) ??
        board?.stage?.worldTransform?.applyInverse({ x, y });
      if (
        this._camera &&
        token?.visible &&
        point &&
        Math.abs(point.x - token.center.x) <= token.w / 2 &&
        Math.abs(point.y - token.center.y) <= token.h / 2
      ) {
        const zoom = root.classList.toggle("zoom");
        const { focus } = this._camera;
        const scale = Math.min(CONFIG.Canvas?.maxZoom ?? 3, focus.scale * 1.35);
        const factor = 1 - focus.scale / scale;
        const close = zoom
          ? {
              scale,
              x: focus.x + (token.center.x - focus.x) * factor,
              y: focus.y + (token.center.y - focus.y) * factor,
            }
          : focus;
        panSheetView({ ...this._camera, focus: close }, false, 360);
        return;
      }
    } else if (
      target !== root &&
      !target.matches(
        'main, [data-ui="stage"], [data-ui="merchant"], [data-ui="customer"], .controls, .identity, .seal, .heading, .profile, footer, [data-ui="pockets"], [data-ui="gear"]',
      )
    )
      return;
    event.preventDefault();
    event.stopPropagation();
    void this.close();
  }

  _syncEdit() {
    const el = this._el;
    if (!el?.editLock) return;
    const draft = this._editDraft;
    el.editLock.setAttribute("aria-pressed", String(!draft));
    el.editLock.title = draft ? "保存并锁定编辑" : "解锁编辑店名、商人姓名和立绘";
    el.rename.hidden = el.renameMerchant.hidden = !draft;
    el.shopName.hidden = el.merchantName.hidden = !!draft;
    el.editPortrait.hidden = !draft || this._root.classList.contains("map");
    if (!draft) return;
    el.rename.value = draft.shop;
    el.renameMerchant.value = draft.name;
    el.editPortrait.querySelector("span").textContent = portraitTokenizer()
      ? "点击立绘打开 Tokenizer · Shift 点击选图"
      : "点击更换立绘";
  }

  _bindEdit() {
    const { editLock, rename, renameMerchant, editPortrait: art, shopName, merchantName } = this._el;
    this._syncEdit();
    // Tokenizer 更新头像或其他玩家交易时会重绘卡片，保留本机尚未提交的名称。
    rename.oninput = () => {
      this._editDraft.shop = rename.value;
    };
    renameMerchant.oninput = () => {
      this._editDraft.name = renameMerchant.value;
    };
    rename.onkeydown = renameMerchant.onkeydown = (e) => {
      if (e.key === "Enter" && !e.isComposing) {
        e.preventDefault();
        editLock.click();
      }
    };
    editLock.onclick = async () => {
      if (!game.user.isGM || !this.isEditable) return;
      const draft = this._editDraft;
      if (!draft) {
        this._editDraft = { shop: shopName.textContent, name: merchantName.textContent };
        this._syncEdit();
        rename.focus();
        rename.select();
        return;
      }
      const name = draft.name.trim(),
        shop = draft.shop.trim();
      if (!name || !shop) return ui.notifications.warn("商人姓名和店名不能为空。");
      const patch = {};
      if (shop !== shopName.textContent) patch[`flags.${SYSTEM}.shopName`] = shop;
      if (name !== merchantName.textContent) patch.name = name;
      this._editDraft = null;
      this._syncEdit();
      if (!Object.keys(patch).length) return;
      editLock.disabled = true;
      try {
        await this.actor.update(patch);
      } catch (error) {
        if (this._root && !this._closingShop && !this._editDraft) {
          this._editDraft = draft;
          this._syncEdit();
        }
        warn(error);
      } finally {
        editLock.disabled = false;
      }
    };
    art.onclick = (event) => {
      const draft = this._editDraft;
      if (!draft || art.hidden || !game.user.isGM || !this.isEditable || event.detail > 1) return;
      return editPortrait(this, event, (path) => {
        if (game.user.isGM && this.isEditable && this._editDraft === draft) return this.actor.update({ img: path });
      }).catch(warn);
    };
  }
  async _action(action) {
    const v = this._view;
    if (action === "dismiss") return this._dismiss();
    if (action === "history") return this._history();
    if (action === "actor") {
      const opts = owned().map(
        (a) => `<option value="${esc(a.id)}" ${a.id === v.charId ? "selected" : ""}>${esc(a.name)}</option>`,
      );
      if (!opts.length) return ui.notifications.warn("没有可以操作的玩家角色。");
      return this._dialog("切换玩家", `<select name="char">${opts.join("")}</select>`, (data) => {
        v.charId = data.get("char");
        v.selection = null;
        v.detail = "";
        this.render(false);
      });
    }
    if (action === "sort" && this._grids.bag?.actor.isOwner) {
      const actor = this._grids.bag.actor;
      return actor.update({ "system.bagLayout": bagLayout(sortedLayout(campGrid(this.actor, actor, "bag"))) });
    }
    if (!game.user.isGM) return;
    if (action === "stock") {
      v.restocking = !v.restocking;
      v.selection = null;
      this.render(false);
    }
    if (action === "picture") {
      const Picker = foundry.applications?.apps?.FilePicker?.implementation ?? FilePicker;
      new Picker({
        type: "image",
        current: this.actor.img,
        callback: (path) => this.actor.update({ img: path }),
      }).render(true);
    }
    if (action === "sale") {
      const sale = this.actor.system.sale;
      return this._dialog(
        "打折",
        `<div class="form-group"><label>启用打折</label><input name="sale" type="checkbox" ${sale.enabled ? "checked" : ""}></div>
         <div class="form-group"><label>售价（折）</label><input name="rate" type="number" min="1" max="10" step="0.1" value="${sale.rate}" required></div>
         <p>仅影响玩家购买，回收价不变。10 折为原价。</p>`,
        (data) =>
          this._manage(() => {
            const rate = Number(data.get("rate"));
            if (!Number.isFinite(rate) || rate < 1 || rate > 10) throw Error("请输入 1 到 10 之间的折扣。");
            return this.actor.update({ "system.sale.enabled": data.has("sale"), "system.sale.rate": rate });
          }, false),
      );
    }
    if (action === "config") {
      const sys = this.actor.system,
        initialFunds = sys.merchantCurrency;
      this._dialog(
        "商人设置",
        `
        <div class="form-group"><label>商人姓名</label><input name="name" value="${esc(this.actor.name)}" required></div>
        <div class="form-group"><label>持有的眼</label><input name="funds" type="number" min="0" value="${sys.merchantCurrency}" required></div>
        <div class="form-group"><label>货架行数</label><input type="number" name="rows" min="5" max="20" value="${this._grids.shop.rows}" required></div>
        <div class="form-group"><label>打烊</label><input name="closed" type="checkbox" ${sys.closed ? "checked" : ""}></div>`,
        (data) =>
          this._manage(() => {
            const name = data.get("name").trim();
            if (!name) throw Error("请填写商人姓名。");
            const patch = {
              name,
              ...shelfUpdate(merchantGrid(this.actor, Number(data.get("rows")))),
              "system.closed": data.has("closed"),
            };
            const funds = Number(data.get("funds"));
            if (funds !== initialFunds) {
              if (initialFunds !== this.actor.system.merchantCurrency) throw Error("商人余额已变化，请重新确认。");
              patch["system.merchantCurrency"] = funds;
            }
            return this.actor.update(patch);
          }, false),
      );
    }
  }
  _history() {
    const messages = game.messages.contents
      .filter(
        (m) => m.visible && m.isContentVisible !== false && m.getFlag(SYSTEM, "merchantTrade")?.id === this.actor.id,
      )
      .reverse()
      .slice(0, 30);
    const entries = messages.flatMap((msg) =>
      msg
        .getFlag(SYSTEM, "merchantTrade")
        .lines.map(
          (line) =>
            `<p>${esc(line.charName)} · ${line.kind === "buy" ? "买入" : "卖出"} ${esc(line.name)} ×${fmt(line.qty)}　${fmt(line.price * line.qty)} 眼</p>`,
        ),
    );
    new Dialog({
      title: "交易记录",
      content: entries.join("") || "<p>暂无交易记录</p>",
      buttons: { close: { label: "关闭" } },
    }).render(true);
  }
  _dialog(title, content, save, remove) {
    new Dialog({
      title,
      content: '<form class="limbuscompany">' + content + "</form>",
      buttons: {
        save: {
          label: "确认",
          callback: (html) => {
            const form = html.find("form")[0];
            if (form.reportValidity()) return save(new FormData(form));
          },
        },
        ...(remove ? { remove: { label: "下架", callback: remove } } : {}),
        cancel: { label: "取消" },
      },
      default: "save",
    }).render(true);
  }
  _manage(task, stockOnly = true) {
    if (!game.user.isGM || (stockOnly && !this._view.restocking)) return;
    return LimbusMerchantSheet._enqueue(this.actor.id, async () => {
      try {
        await task(merchantGrid(this.actor));
      } catch (error) {
        if (this.rendered) this.render(false);
        warn(error);
      }
    });
  }
  _edit(uuid) {
    if (!game.user.isGM || !this._view.restocking) return;
    const item = itemAt(this.actor, uuid);
    const p = this._grids.shop.list.find((row) => row.uuid === uuid);
    if (!item || !p) return;
    const initialQty = item.system.quantity;
    const count = hasQty(item)
      ? `<div class="form-group"><label>库存</label><input name="qty" type="number" min="1" value="${item.system.quantity}" required></div>`
      : "";
    this._dialog(
      "编辑商品",
      `<h3>${esc(item.name)}</h3><div class="form-group"><label>上架原价</label><input name="price" type="number" min="0" value="${p.price}" required></div>${count}`,
      (data) =>
        this._manage(async (grid) => {
          const row = grid.list.find((r) => r.uuid === uuid);
          if (!row) throw Error("商品已售出。");
          if (count && initialQty !== item.system.quantity) throw Error("库存已变化，请重新确认。");
          row.price = Number(data.get("price"));
          await this.actor.update(shelfUpdate(grid));
          if (count && initialQty !== Number(data.get("qty")))
            await item.update({ "system.quantity": Number(data.get("qty")) });
        }),
      () =>
        this._manage(async (grid) => {
          if (!grid.list.some((r) => r.uuid === uuid)) return;
          grid.list = grid.list.filter((r) => r.uuid !== uuid);
          await this.actor.update(shelfUpdate(grid));
          const ids = new Set();
          const collect = (doc) => {
            if (!doc || ids.has(doc.id)) return;
            ids.add(doc.id);
            if (doc.type === "container")
              for (const child of doc.system.contents) {
                if (!grid.list.some((r) => r.uuid === child.uuid)) collect(itemAt(this.actor, child.uuid));
              }
          };
          collect(item);
          await this.actor.deleteEmbeddedDocuments("Item", [...ids]);
        }),
    );
  }
}
