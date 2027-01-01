import { confirmAction, showSystemDialog } from "../helpers/system-dialog.mjs";
import { ActorSheet } from "../helpers/sheet-bases.mjs";
import { isRemains, isLoot } from "../helpers/npc.mjs";
import { LimbusLootSheet } from "./loot-sheet.mjs";
import { withPlayerPanel } from "./player-panel.mjs";
import { bindInventoryBox, inventoryMenu } from "./inventory-ui.mjs";
import { gridView, previewMove } from "./fullscreen-camp.mjs";
import { icon } from "./camp-art.mjs";
import { ensureMerchantStyles, ensureCampStyles, ensureLootStyles, ensureInventoryBoxStyles } from "./fullscreen-styles.mjs";
import { captureSheetView, panSheetView, OPEN_MS, CLOSE_MS } from "./fullscreen-motion.mjs";
import { GridDnD } from "../helpers/grid-dnd.mjs";
import { campGrid, inventoryAction } from "../helpers/camp-inventory.mjs";
import { itemAt } from "../helpers/merchant-inventory.mjs";
import { addLoot } from "../helpers/loot-inventory.mjs";
import { toggleTitleCardLock } from "./item-sheet.mjs";

const TEMPLATE = "systems/limbusCompany_FVTT/templates/actor/fullscreen-loot.hbs";
const warn = (e) => ui.notifications.warn(e.message);
const esc = (x) => foundry.utils.escapeHTML(String(x));
const fmt = (n) => Number(n ?? 0).toLocaleString("en-US");
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const gmOnline = () => game.user.isGM || game.users.some((u) => u.isGM && u.active);

export class LimbusFullscreenLootSheet extends withPlayerPanel(LimbusLootSheet) {
  static get defaultOptions() {
    return {
      ...super.defaultOptions,
      template: TEMPLATE,
      classes: ["sheet", "actor", "lc-merchant-window", "lc-loot-window"],
      width: window.innerWidth,
      height: window.innerHeight,
      resizable: false,
      minimizable: false,
      submitOnClose: false,
      submitOnChange: false,
      tabs: [],
      dragDrop: [],
      scrollY: ['[data-ui="lootView"]', '[data-ui="bagView"]', '[data-ui="list"]'],
    };
  }
  get template() {
    return TEMPLATE;
  }
  _view = { restocking: false, rolls: 1, amount: 100, tableId: "", detail: "", charId: "" };
  _hooks = [];
  async getData() {
    const v = this._view,
      actor = this.actor,
      isGM = game.user.isGM && !isRemains(actor),
      player = this._myChar();
    if (!isGM) v.restocking = false;
    if (v.charId !== player?.id) {
      v.charId = player?.id;
      v.detail = this._inventoryBox = null;
    }
    const stripeId = "lc-loot-" + this.appId;
    this._grids = { loot: campGrid(actor, null, "loot"), bag: player && campGrid(actor, player, "bag") };
    const loot = gridView(this._grids.loot, "lootView", stripeId);
    for (const t of loot.tiles) {
      t.revealed = v.restocking || !!this._grids.loot.list[t.idx].revealed;
      if (this._grids.loot.remains) t.worn = false;
      t.selected = t.uuid === v.selected;
      if (!t.revealed)
        Object.assign(t, {
          masked: true,
          name: "未搜索",
          frame: "",
          grade: "",
          gradeLabel: "",
          rarity: "none",
          box: false,
          count: null,
        });
    }
    const tables = v.restocking
      ? game.tables.contents.map((t) => ({ id: t.id, name: t.name, selected: v.tableId === t.id }))
      : [];
    return this._playerData({
      ...v,
      isGM,
      manageNPC: game.user.isGM && isRemains(actor),
      actor,
      player,
      loot,
      stripeId,
      boxIcon: icon("box"),
      camera: !!this._camera,
      coins: fmt(actor.system.currency),
      cash: fmt(player?.system.currency),
      tables,
      entries: v.restocking ? (this._pool ?? actor.system.lootTable) : [],
    });
  }
  async _render(force, options = {}) {
    if (this._closingLoot) return;
    if (!isLoot(this.actor)) return this.rendered ? this.close() : undefined;
    this._pending = { force: force || this._pending?.force, options: { ...this._pending?.options, ...options } };
    if (this._drawing) return this._drawing;
    this._drawing = this._flush();
    try {
      await this._drawing;
    } finally {
      this._drawing = null;
    }
  }
  async _flush() {
    while (this._pending && !this._closingLoot) {
      if (GridDnD.dragging) {
        await wait(32);
        continue;
      }
      const { force, options } = this._pending;
      this._pending = null;
      const first = !this.rendered;
      if (first || force) {
        try {
          await Promise.all([ensureLootStyles(), ensureCampStyles(), ensureMerchantStyles(), ensureInventoryBoxStyles()]);
        } catch (error) {
          console.error(error);
          ui.notifications.error("全屏战利品样式加载失败，请重启 Foundry。");
          return;
        }
      }
      if (this._closingLoot) return;
      if (first && force) {
        this._token = options.limbusToken;
        this._camera = captureSheetView(this.actor, this._token, undefined, "loot");
      }
      await super._render(force, { ...options, limbusToken: options.limbusToken ?? this._token, animate: false });
      if (!this.rendered || !this._root || this._closingLoot) return;
      if (first) {
        panSheetView(this._camera, false, OPEN_MS);
        for (const hook of ["updateActor", "createItem", "updateItem", "deleteItem"]) {
          const id = Hooks.on(hook, (doc) => {
            const owner = hook === "updateActor" ? doc : doc.parent;
            if (this.rendered && owner?.id === this._view.charId && !this._view.restocking) this.render(false);
          });
          this._hooks.push([hook, id]);
        }
      }
    }
  }
  _unbind() {
    this._events?.abort();
    this._onTileHoverEnd(true);
    for (const n of this._root?.querySelectorAll("[data-grid]") ?? []) GridDnD.unregister(n);
  }
  async close(options = {}) {
    if (this._closingLoot) return;
    this._closingLoot = true;
    this._pending = null;
    this._stop();
    for (const [hook, id] of this._hooks.splice(0)) Hooks.off(hook, id);
    this._unbind();
    await this._drawing?.catch(() => {});
    this._unbind();
    const host = this._root?.closest(".lc-loot-window");
    if (host) {
      host.style.visibility = "hidden";
      host.classList.remove("lc-merchant-window");
    }
    panSheetView(this._camera, true, CLOSE_MS);
    this._view.restocking = false;
    this._pool = null;
    this._view.tableId = "";
    this._camera = this._inventoryBox = this._token = null;
    try {
      await super.close({ ...options, animate: false, submit: false, force: true });
    } finally {
      host?.remove();
      this._closingLoot = false;
      this._root = this._el = null;
    }
  }
  activateListeners(html) {
    this._unbind();
    const root = (this._root = html[0].matches(".lc-loot") ? html[0] : html[0].querySelector(".lc-loot"));
    if (this._closingLoot) return;
    ActorSheet.prototype.activateListeners.call(this, html);
    const el = (this._el = Object.fromEntries(
      [...root.querySelectorAll("[data-ui]")].map((n) => [n.dataset.ui, n]),
    ));
    this._events = new AbortController();
    const { signal } = this._events;
    const v = this._view;
    root.querySelectorAll("input,button,select").forEach((n) => {
      n.disabled = false;
      n.readOnly = false;
    });
    root.querySelectorAll("[data-icon]").forEach((n) => (n.innerHTML = icon(n.dataset.icon)));
    const fit = () => {
      const scale = Math.min(innerWidth / 2048, innerHeight / 1080);
      el.stage.style.transform = "translate(-50%,-50%) scale(" + scale + ")";
      root.style.setProperty("--gutter-x", Math.max(0, (innerWidth - 2048 * scale) / 2) + "px");
      root.style.setProperty("--gutter-y", Math.max(0, (innerHeight - 1080 * scale) / 2) + "px");
    };
    fit();
    window.addEventListener("resize", fit, { signal });
    el.lootView.style.setProperty("--loot-width", Math.min(780, this._grids.loot.cols * 65) + "px");
    el.scene.ondblclick = () => this.close();
    root.onsubmit = (e) => e.preventDefault();
    root.onclick = (e) => {
      const btn = e.target.closest("[data-act]");
      if (btn?.dataset.act !== "more") el.menu.hidden = true;
      if (btn) this._action(btn).catch(warn);
    };
    if (el.pockets) this._details();
    el.lootView.onscroll = () => this._onTileHoverEnd(true);
    bindInventoryBox(
      this,
      root,
      el.gear?.parentElement,
      this._grids.bag?.actor,
      "[data-item-uuid]:not(.unknown)",
      this.actor,
    );
    for (const tile of root.querySelectorAll("[data-item-uuid]")) this._bindTile(tile);
    for (const node of root.querySelectorAll("[data-grid]")) this._bindGrid(node);
    this._scanState();
    if (el.supply) {
      el.rolls.oninput = () => (v.rolls = el.rolls.value);
      el.amount.oninput = () => (v.amount = el.amount.value);
      el.table.onchange = () => this._table(el.table.value).catch(warn);
      el.list.onchange = (e) => {
        if (e.target.hasAttribute("data-weight"))
          this._editPool(
            Number(e.target.dataset.weight),
            Math.min(9999, Math.max(0, Math.trunc(e.target.valueAsNumber) || 0)),
          ).catch(warn);
      };
    }
    root.ondragover = (e) => e.preventDefault();
    root.ondrop = (e) => {
      e.preventDefault();
      e.stopPropagation();
      this._drop(e).catch(warn);
    };
    window.addEventListener(
      "keydown",
      (e) => {
        if (e.key !== "Escape" || e.repeat || GridDnD.dragging || document.querySelector(".limbus-context-menu"))
          return;
        if (!root.contains(e.target) && ui.activeWindow !== this) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        if (!el.menu.hidden) el.menu.hidden = true;
        else if (this._inventoryBox) {
          this._inventoryBox = null;
          this.render(false);
        } else if (v.restocking) this._stock();
        else this.close();
      },
      { capture: true, signal },
    );
  }
  _bindTile(tile) {
    const { side, itemUuid: uuid } = tile.dataset,
      loot = side === "loot",
      v = this._view;
    const item = itemAt(this._grids[side].actor, uuid);
    if (!item) return;
    const masked = tile.classList.contains("unknown");
    const open = () => {
      if (masked) return this._search(uuid);

      this._onTileHoverEnd(true);
      item.sheet.render(true, { focus: true });
    };
    tile.onclick = (e) => {
      if (!loot) {
        v.detail = uuid;
        this._details();
        return;
      }
      if (!v.restocking && !masked && (e.ctrlKey || e.metaKey)) return this._pickup(uuid, { boxUuid: this._inventoryBox });
      v.selected = uuid;
      for (const t of this._el.lootView.querySelectorAll(".tile")) t.setAttribute("aria-pressed", t === tile);
    };
    tile.ondblclick = (e) => {
      if (!e.ctrlKey && !e.metaKey) open();
    };
    tile.onkeydown = (e) => {
      if (e.key === "Enter") open();
    };
    tile.oncontextmenu = (e) => {
      e.preventDefault();
      if (masked) return;
      this._onTileHoverEnd(true);
      inventoryMenu(e, item, {
        key: side,
        split: loot && (!game.user.isGM || isRemains(this.actor)) ? false : undefined,
        extra: loot && !v.restocking ? [["拾取", "box-open", () => this._pickup(uuid, { chooseQuantity: true })]] : [],
        remove: loot && game.user.isGM && !isRemains(this.actor) ? () => this._delete(uuid) : null,
      });
    };
    if (masked) return;
    tile.dataset.revealed = "true";
    tile.onmouseenter = (e) => {
      if (!GridDnD.dragging) this._onTileHoverStart(e);
    };
    tile.onmouseleave = () => this._onTileHoverEnd();
    tile.onmousedown = (e) => {
      if (e.button === 1) {
        e.preventDefault();
        toggleTitleCardLock(this._lootTitleCard);
      }
    };
  }
  _bindGrid(node) {
    const key = node.dataset.grid,
      grid = this._grids[key];
    grid.node = node;
    GridDnD.register(node, {
      key: "loot:" + this.appId + ":" + key,
      cols: grid.cols,
      rows: grid.rows,
      scaledGrid: true,
      placements: () => grid.list,
      editable: () => this._view.restocking || !!this._grids.bag?.actor.isOwner,
      payloadFor: (tile) => {
        const p = grid.list[Number(tile.dataset.placementIdx)];
        if (!p || tile.classList.contains("unknown")) return null;
        this._onTileHoverEnd(true);
        return { ...p, type: "Item", side: key, placementIdx: Number(tile.dataset.placementIdx) };
      },
      onRelease: (p, hover, turn, e) => {
        const target = document.elementFromPoint(e.clientX, e.clientY);
        if (!this._root?.contains(target)) return true;
        const at = hover?.ok ? { x: hover.x, y: hover.y, rotated: !!p.rotated !== turn } : null;
        const slot = target.closest("[data-slot]");
        if (key === "loot" && target.closest('[data-ui="customer"]')) {
          // 拖放按落点整堆拾取，打开容器时也允许明确放到主物品栏。
          const inside = target.closest(".lc-inline-box .lc-box-grid");
          if (inside || target.closest('[data-grid="bag"]')) {
            this._pickup(p.uuid, { target: at, boxUuid: inside ? this._inventoryBox : null });
          }
        } else if (key === "bag" && slot)
          this._wear(itemAt(grid.actor, p.uuid), Number(slot.dataset.slot)).catch(warn);
        else if (at && hover.root === node && (key === "bag" || (this._view.restocking && game.user.isGM))) {
          const request = { action: "move", from: key, to: key, uuid: p.uuid, target: at, rotated: at.rotated };
          if (previewMove(grid, request))
            inventoryAction(this.actor, this._grids.bag?.actor, request).catch((error) => {
              if (this.rendered) this.render(false);
              warn(error);
            });
        }
        return true;
      },
    });
  }
  _scanState() {
    const el = this._el;
    if (!el?.scan) return;
    const pending = this._grids.loot.list.some((p) => !p.revealed && itemAt(this.actor, p.uuid));
    el.scan.disabled = !pending && !this._scan;
    el.scan.textContent = this._scan ? "暂停搜索" : pending ? "连续搜索" : "搜索完成";
    for (const t of el.lootView.querySelectorAll(".unknown"))
      t.classList.toggle("busy", t.dataset.itemUuid === this._scan?.uuid);
  }
  _stop() {
    this._scan = null;
    this._scanState();
  }
  async _search(first) {
    if (this._scan || this._view.restocking) return;
    if (!gmOnline() && !this.actor.canUserModify(game.user, "update"))
      return ui.notifications.warn("需要 GM 在线才能搜索。");
    const scan = (this._scan = {});
    try {
      while (this._scan === scan) {
        const contents = () => isLoot(this.actor) ? campGrid(this.actor, null, "loot").list : [];
        const p = contents().find((p) => !p.revealed && (!first || first === p.uuid) && itemAt(this.actor, p.uuid));
        if (!p) break;
        scan.uuid = p.uuid;
        this._scanState();
        const tile = [...this._el.lootView.querySelectorAll(".unknown")].find((t) => t.dataset.itemUuid === p.uuid);
        tile?.scrollIntoView({ block: "nearest" });
        await wait(800);
        if (this._scan !== scan) return;
        const idx = contents().findIndex((row) => row.uuid === p.uuid && !row.revealed);
        if (idx >= 0) {
          await this._requestReveal(idx, p.uuid);
          for (
            let i = 0;
            i < 100 && this._scan === scan && contents().some((row) => row.uuid === p.uuid && !row.revealed);
            i++
          )
            await wait(80);
          if (this._scan !== scan) return;
          if (contents().some((row) => row.uuid === p.uuid && !row.revealed))
            throw Error("搜索未收到 GM 回应，请重试。");
        }
        if (first) break;
      }
    } catch (err) {
      warn(err);
    } finally {
      if (this._scan === scan) this._stop();
    }
  }
  _pickup(uuid, { chooseQuantity = false, target = null, boxUuid = null } = {}) {
    const player = this._grids.bag?.actor,
      item = itemAt(this.actor, uuid);
    if (!player?.isOwner || !item) return ui.notifications.warn("请选择可操作的角色。");
    if (!gmOnline()) return ui.notifications.warn("需要 GM 在线才能拾取。");
    const max = Math.max(1, item.system.quantity ?? 1);
    const msg = {
      type: "lootTakeItem",
      lootActorId: this.actor.id,
      itemUuid: uuid,
      userId: game.user.id,
      charId: player.id,
      boxUuid,
      target,
    };
    const take = (quantity) => {
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > max) throw Error("数量无效。");
      if (game.user.isGM) return LimbusLootSheet.handleSocketMsg({ ...msg, quantity }, true);
      game.socket.emit("system.limbusCompany_FVTT", { ...msg, quantity });
    };
    if (!chooseQuantity) return take(max);
    this._dialog(
      "拾取战利品",
      `<p>${esc(item.name)} → ${esc(player.name)}</p><label>数量<input name="qty" type="number" min="1" max="${max}" value="${max}" ${item.system.stackable ? "" : "readonly"}></label>`,
      (data) => take(Number(data.get("qty"))),
    );
  }
  _dialog(title, content, save) {
    showSystemDialog({
      title,
      content,
      buttons: {
        ok: {
          label: "确认",
          callback: async (html) => {
            try {
              await save({ get: (name) => html.find('[name="' + name + '"]').val() });
            } catch (err) {
              warn(err);
            }
          },
        },
        cancel: { label: "取消" },
      },
      default: "ok",
    });
  }
  async _delete(uuid) {
    if (!game.user.isGM || !(await confirmAction({ title: "删除战利品", content: "<p>确定删除这件战利品？</p>" })))
      return;
    const list = this.actor.system.lootContents;
    if (!list.some((p) => p.uuid === uuid)) return;
    await this.actor.update({ "system.lootContents": list.filter((p) => p.uuid !== uuid) });
    await itemAt(this.actor, uuid)?.delete();
  }
  _stock() {
    if (!game.user.isGM) return;
    this._stop();
    this._inventoryBox = null;
    this._view.restocking = !this._view.restocking;
    this.render(false);
  }
  async _action(btn) {
    const action = btn.dataset.act,
      v = this._view,
      el = this._el;
    if (action === "leave") return this.close();
    if (action === "more") return this._menu();
    if (action === "scan") return this._scan ? this._stop() : this._search();
    if ((action === "share" || action === "take") && !gmOnline()) throw Error("需要 GM 在线才能分配眼。");
    if (action === "share") return this._onSplitCurrency();
    if (action === "take") {
      if (!this._grids.bag) return ui.notifications.warn("请先选择玩家角色。");
      return this._onTakeCurrency(this._grids.bag.actor);
    }
    if (action === "actor") {
      const options = game.actors
        .filter((a) => a !== this.actor && a.type === "character" && a.isOwner)
        .map((a) => `<option value="${esc(a.id)}" ${a.id === v.charId ? "selected" : ""}>${esc(a.name)}</option>`);
      if (!options.length) return ui.notifications.warn("没有可用角色。");
      return this._dialog("切换玩家", `<select name="char">${options.join("")}</select>`, (data) => {
        v.charId = data.get("char");
        this._inventoryBox = v.detail = null;
        this.render(false);
      });
    }
    if (action === "sort" && this._grids.bag?.actor.isOwner)
      return inventoryAction(this.actor, this._grids.bag.actor, { action: "sort", from: "bag" });
    if (!game.user.isGM) return;
    if (isRemains(this.actor)) {
      if (action === "manageNPC") {
        const token = this._token;
        await this.close();
        this.actor.sheet.render(true, { npcManage: true, limbusToken: token });
      }
      return;
    }
    if (action === "stock") return this._stock();
    if (action === "settings") {
      const { gridSize, currency } = this.actor.system;
      return this._dialog(
        "战利品设置",
        `<div data-loot-prompt="settings">
          <label>名称：<input name="name" type="text" value="${esc(this.actor.name)}"></label>
          <label>眼：<input name="currency" type="number" min="0" value="${currency}"></label>
          <label>列：<input name="width" type="number" min="1" max="20" value="${gridSize.width}"></label>
          <label>行：<input name="height" type="number" min="1" max="20" value="${gridSize.height}"></label>
        </div>`,
        (data) => {
          const width = Number(data.get("width")),
            height = Number(data.get("height")),
            cash = Number(data.get("currency"));
          if (
            ![width, height].every((n) => Number.isInteger(n) && n > 0 && n <= 20) ||
            !Number.isSafeInteger(cash) ||
            cash < 0
          )
            throw Error("行列应为 1–20，眼不能为负数。");
          if (this.actor.system.lootContents.some((p) => p.x + p.w > width || p.y + p.h > height))
            throw Error("请先移走超出新范围的物品。");
          return this.actor.update({
            name: data.get("name").trim() || this.actor.name,
            "system.currency": cash,
            "system.gridSize": { width, height },
          });
        },
      );
    }
    if (!v.restocking) return;
    if (action === "remove") return this._editPool(Number(btn.dataset.index), null);
    if (action === "add") {
      const n = el.amount.valueAsNumber;
      if (!Number.isSafeInteger(n) || n <= 0) throw Error("请填写正整数。");
      return this.actor.update({ "system.currency": this.actor.system.currency + n });
    }
    if (action === "refill" && !this._filling) {
      const entries = (this._pool ?? this.actor.system.lootTable).filter((t) => t.weight > 0 && t.itemData);
      if (!entries.length) throw Error("清单中没有可抽取的物品。");
      const n = el.rolls.valueAsNumber;
      if (!Number.isInteger(n) || n < 1 || n > 50) throw Error("抽取次数应为 1–50。");
      this._filling = true;
      try {
        await this._executeRefill(entries, n);
      } finally {
        this._filling = false;
      }
    }
  }
  async _table(id) {
    if (!game.user.isGM) return;
    this._view.tableId = id;
    const table = game.tables.get(id);
    this._pool = table ? [] : null;
    const pool = table ? await this._tableEntries(table) : null;
    if (id !== this._view.tableId || !this.rendered || this._closingLoot) return;
    this._pool = pool;
    this.render(false);
  }
  async _editPool(index, weight) {
    if (!game.user.isGM) return;
    const list = foundry.utils.deepClone(this._pool ?? this.actor.system.lootTable);
    if (!list[index]) return;
    if (weight == null) list.splice(index, 1);
    else list[index].weight = weight;
    if (this._pool) {
      this._pool = list;
      if (weight == null) this.render(false);
    } else await this.actor.update({ "system.lootTable": list });
  }
  async _drop(e) {
    const raw = JSON.parse(e.dataTransfer.getData("text/plain") || "{}");
    if (!this._view.restocking) {
      const player = this._grids.bag?.actor;
      if (player?.isOwner && raw.fromActor === player.id && raw.fromEquipSlot != null) {
        const item = itemAt(player, raw.uuid),
          slot = e.target.closest("[data-slot]");
        if (item && slot) return this._wear(item, Number(slot.dataset.slot));
        if (item && e.target.closest('[data-ui="bagView"]')) return this._wear(item);
      }
      return;
    }
    if (!game.user.isGM) return;
    if (e.target.closest(".loot-supply") && raw.type === "Item" && this._pool) {
      const item = await Item.fromDropData(raw);
      if (!item) return;
      const data = item.toObject();
      delete data._id;
      this._pool.push({ name: item.name, img: item.img, weight: 1, itemData: data });
      this.render(false);
      return;
    }
    if (e.target.closest(".loot-supply") || raw.type === "RollTable") {
      this._pool = null;
      this._view.tableId = "";
      return this._onLootTableDrop({ originalEvent: e, preventDefault() {} });
    }
    if (raw.type !== "Item" || !e.target.closest('[data-grid="loot"]')) return;
    const cell = e.target.closest(".cg-cell");
    const item = await Item.fromDropData(raw);
    if (item)
      await addLoot(this.actor, item, cell ? { x: Number(cell.dataset.x), y: Number(cell.dataset.y) } : null);
  }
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
}
