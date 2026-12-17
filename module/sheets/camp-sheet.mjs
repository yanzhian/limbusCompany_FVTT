/**
 * camp-sheet.mjs — 营地角色卡 Sheet
 *
 * 三栏布局：
 *   左栏：当前玩家主控角色的背包网格（6×6 显示打包，拖拽存取仓库）
 *   中栏：仓库网格（7×7 默认，与容器网格完全相同的 cg-wrap 机制）
 *   右栏：配方列表（制作 + GM 编辑）
 *
 * 权限区分：
 *   GM   → 解锁后可拖入物品、调整网格尺寸、增删改隐藏配方
 *   玩家 → 查看仓库、右键取出物品、查看可见配方、点击制作
 *         （玩家操作通过 socket 委托 GM 执行）
 */
import { BAG_COLS, BAG_ROWS, getBagItems, packBagGrid } from "../helpers/bag-grid.mjs";
import { openRecipeEditor } from "../helpers/recipe-editor.mjs";
import { buildPlacementGrid, canPlace, autoPlace, makeLockedSet } from "../helpers/grid-layout.mjs";
import { GridDnD } from "../helpers/grid-dnd.mjs";
import { canContainerAccept, wouldNest, unequipStoredItem } from "../helpers/container-rules.mjs";
import { buildItemTitleCard, closeTitleCardUnlessLocked, toggleTitleCardLock } from "./item-sheet.mjs";
import { guardInteractRange } from "../helpers/proximity.mjs";

/** 制作进行中的营地 id：期间禁止孤儿清理写回 warehouseContents（见下方说明） */
const _CRAFTING = new Set();

export class LimbusCampSheet extends ActorSheet {

  /**
   * 距离守卫：玩家的 Token 得走到 营地 旁边（默认 3 格内）才能开面板。
   * GM 不受限；设置里把「交互距离」调成 0 即可整场关闭。见 helpers/proximity.mjs。
   */
  async _render(force, options = {}) {
    // limbusToken：双击进来的那一块 Token（见主入口 _wireFacilityToken）。
    // 同名设施可能摆好几处，指名道姓地比才不会"站在 A 箱旁边开了 B 箱"。
    if (!guardInteractRange(this.actor, "营地", { token: options.limbusToken ?? null })) return;
    return super._render(force, options);
  }


  /** @override */
  static get defaultOptions() {
    return foundry.utils.mergeObject(super.defaultOptions, {
      classes:   ["limbuscompany", "sheet", "actor", "camp"],
      // 权限为「无」的玩家也要能开这张卡：Foundry 的 DocumentSheet.render
      // 会先拿 viewPermission（默认 LIMITED）挡一道，挡下来就是那句
      // 「你没有足够的权限来查看角色卡」。设施类卡片改由**距离守卫**把门，
      // 写操作照旧走 GM socket 代执行，所以这里把观看门槛降到 NONE。
      viewPermission: CONST.DOCUMENT_OWNERSHIP_LEVELS.NONE,
      template:  "systems/limbusCompany_FVTT/templates/actor/camp-sheet.hbs",
      // 窗口化：按内容需要的宽度开（配方 420 + 仓库 900 + 背包 ~330 + 边距），
      // 但不超过视口的 92%——2K 上铺满整屏只会让三栏之间空出一大片。
      width:     Math.min(Math.round(window.innerWidth * 0.92), 1720),
      height:    Math.min(Math.round(window.innerHeight * 0.92), 1200),
      resizable: true,
      // 重渲染时保持这些容器的滚动位置（拖动仓库物品后不回顶）
      scrollY:   [".camp-warehouse-grid-wrap", ".camp-char-grid-wrap", ".camp-recipe-list"],
    });
  }

  /**
   * 左栏角色背包的实时刷新。
   * 营地卡渲染的是**另一个 Actor**（玩家自己的角色）的背包，Foundry 只会在
   * 营地 Actor 自己变化时重渲染本卡，所以角色在别处（角色卡、容器里）整理
   * 背包时这边不会动。这里挂一组文档钩子，凡是牵动那个角色的物品或 bagLayout
   * 就重画一次。关卡时统一摘掉。
   */
  _registerCharWatch() {
    if (this._charWatchIds) return;
    const rerender = (doc) => {
      const charId = this._charGridCache?.actorId;
      if (!charId) return;
      // 物品：看它属于谁；Actor：看是不是那个角色
      const ownerId = doc?.parent?.id ?? doc?.id;
      if (ownerId !== charId) return;
      if (GridDnD.dragging) return;          // 拖动中不打断，松手后自然会渲染
      this.render(false);
    };
    this._charWatchIds = {
      updateActor:  Hooks.on("updateActor",  rerender),
      createItem:   Hooks.on("createItem",   rerender),
      deleteItem:   Hooks.on("deleteItem",   rerender),
      updateItem:   Hooks.on("updateItem",   rerender),
    };
  }

  /** @override */
  async close(options = {}) {
    for (const [hook, id] of Object.entries(this._charWatchIds ?? {})) Hooks.off(hook, id);
    this._charWatchIds = null;
    this._onCgTileHoverEnd(null, true);   // 收走还钉着的 Title 卡（可能被锁定）
    return super.close(options);
  }

  /**
   * 图层钉死在 90：画布与侧边栏之上、其他窗口之下。
   * 营地是全屏幕的一层幕布，跟着 Foundry 默认行为往上抬的话，点一下就把
   * 物品卡、聊天栏全盖住了；普通窗口的 z-index 从 100 起跳，所以 90 正好是
   * "盖住界面、盖不住窗口"。CSS 的 `!important` 拦得住样式表，拦不住这里的
   * **内联** z-index，两边都要做。
   */
  bringToTop() {
    const el = this.element?.[0];
    if (el) el.style.zIndex = "90";
    ui.activeWindow = this;
  }

  /* ─── 状态 ──────────────────────────────────────────────────────────── */

  /** GM 编辑锁 */
  _editUnlocked = false;

  /** 仓库搜索关键词 */
  _warehouseSearch = "";

  /** 正在等待服务端确认的制作配方 ID（防止重复点击） */
  _pendingCraftIds = new Set();

  /**
   * 每个营地 Actor 的 GM 端操作序列化队列。
   * 防止"快速取出后立刻制作"导致两条 socket 消息并发执行产生竞态条件。
   * @type {Map<string, Promise<void>>}
   */
  static _opQueues = new Map();

  /** 重渲染时同时保留水平滚动位置（Foundry scrollY 只处理垂直方向）。
   *  注意：水平滚动发生在内层 .cg-wrap（overflow:auto + max-width:100%），
   *  与负责垂直滚动的外层 grid-wrap 不是同一个元素。 */
  static _SCROLL_X_SELECTORS = [
    ".camp-cg", ".camp-char-cg",
    ".camp-warehouse-grid-wrap", ".camp-char-grid-wrap", ".camp-recipe-list",
  ];

  /** 实时记录的各容器 scrollLeft（scroll 事件持续更新，渲染后恢复） */
  _scrollXPos = {};

  /** 渲染后恢复水平滚动位置并重新挂监听（由 activateListeners 调用） */
  _restoreScrollX(html) {
    for (const sel of LimbusCampSheet._SCROLL_X_SELECTORS) {
      const el = html.find(sel)[0];
      if (!el) continue;
      const saved = this._scrollXPos[sel];
      if (saved != null) {
        el.scrollLeft = saved;
        // 布局/图片加载完成前 scrollLeft 可能被钳制为 0，rAF 再补一次
        requestAnimationFrame(() => { el.scrollLeft = saved; });
      }
      el.addEventListener("scroll", () => { this._scrollXPos[sel] = el.scrollLeft; }, { passive: true });
    }
  }

  /* ─── getData ────────────────────────────────────────────────────────── */

  /** @override */
  async getData(options = {}) {
    const ctx   = await super.getData(options);
    const actor = this.actor;
    const sys   = actor.system;
    const isGM  = game.user.isGM;

    ctx.isGM            = isGM;
    ctx.editUnlocked    = this._editUnlocked;
    // 标题栏的图标与名称：解锁后才可改，和其它编辑项同一把锁
    ctx.canEditTitle    = isGM && this._editUnlocked;
    ctx.description     = sys.description ?? "";
    ctx.warehouseSearch = this._warehouseSearch ?? "";

    // ── 仓库网格 ──────────────────────────────────────────────────────────
    const cols = Math.max(1, Math.min(20, sys.warehouseSize?.width  ?? 7));
    const rows = Math.max(1, Math.min(20, sys.warehouseSize?.height ?? 7));
    ctx.gridCols      = cols;
    ctx.gridRows      = rows;
    ctx.gridSizeLabel = `${cols} × ${rows}`;

    const { placedItems, allCells } = await this._buildWarehouseGrid(
      sys.warehouseContents ?? [], cols, rows
    );
    ctx.placedItems    = placedItems;
    ctx.allCells       = allCells;
    ctx.warehouseUsed  = placedItems.length;
    ctx.warehouseMax   = cols * rows;
    ctx.warehouseAvail = allCells.filter(c => !c.occupied).length;

    // ── 配方列表 ──────────────────────────────────────────────────────────
    // 只统计实际放置在仓库格中的物品（warehouseContents 有记录的），
    // 避免已删除但缓存未刷新的孤立物品，或同名产出物品被错误计入原料。
    // 原料统计连箱子内部一起数（见 _collectWarehouseStock）
    const _warehouseItems = LimbusCampSheet._collectWarehouseStock(actor).items;

    ctx.recipes = (sys.recipes ?? [])
      .filter(r => isGM || !r.hidden)
      .map(recipe => {
        const ingDetails = this._getIngredientDetails(recipe, _warehouseItems);
        const canCraft   = ingDetails.every(d => d.sufficient) &&
                           ingDetails.length > 0 &&
                           !!recipe.outputItemData &&
                           !this._pendingCraftIds.has(recipe.id);
        return { ...recipe, canCraft, ingDetails };
      });

    // ── 左栏：当前玩家主控角色的背包网格 ─────────────────────────────────
    // GM 通常拥有全部角色，回退查找只对玩家生效，避免 GM 显示任意角色
    const myChar = game.user.character
      ?? (game.user.isGM ? null : game.actors.find(a => a.type === "character" && a.isOwner));
    if (myChar) {
      const bagItems = getBagItems(myChar);
      const { tiles, rows, cells, usedCells } =
        packBagGrid(bagItems, BAG_COLS, BAG_ROWS, myChar.system?.bagLayout ?? []);
      this._charGridCache = { tiles, rows, actorId: myChar.id };
      ctx.myChar = {
        id:    myChar.id,
        name:  myChar.name,
        img:   myChar.img,
        tiles, rows, cells, cols: BAG_COLS,
        used:  usedCells,
        max:   BAG_COLS * BAG_ROWS,
      };
    } else {
      ctx.myChar = null;
    }

    return ctx;
  }

  /* ─── 仓库网格构建（算法见 helpers/grid-layout.mjs，与容器共用） ────── */

  async _buildWarehouseGrid(placements, cols, rows) {
    const { placedItems, allCells, orphanedIndices } = await buildPlacementGrid(placements, {
      cols, rows,
      search: this._warehouseSearch ?? "",
      // 孤儿条目（物品已删除但放置记录残留）仍标记占用，保持视觉与碰撞一致
      keepOrphanOccupancy: true,
    });

    // GM 端：延迟自动清理孤儿条目（defer 出当前 getData 调用栈，避免重入渲染循环）
    //
    // 【按 uuid 清，不能按索引清】制作时先删原料、后写 warehouseContents，
    // 中间那次重渲染会把"物品已删但记录还在"的原料记成孤儿；等 setTimeout 跑到，
    // 数组已经被换成含产出物的新数组了，旧索引指向的正好是刚做出来的东西——
    // 于是产出闪一下就被误删。改成记 uuid，并在真正删之前重新确认它解析不到。
    if (orphanedIndices.length > 0 && game.user.isGM) {
      const deadUuids = orphanedIndices
        .map(i => placements[i]?.uuid).filter(Boolean);
      setTimeout(async () => {
        // 制作中一律不清：制作会先删原料再写 contents，这中间的任何整数组写回
        // 都可能把刚做出来的产出物一起覆盖掉
        if (_CRAFTING.has(this.actor.id)) return;
        const gone = [];
        for (const uuid of deadUuids) {
          if (!(await fromUuid(uuid).catch(() => null))) gone.push(uuid);
        }
        if (!gone.length) return;
        // 写之前再读一次最新值（前面有 await，期间可能已被制作流程改写）
        const cur  = this.actor.system.warehouseContents ?? [];
        const dead = new Set(gone);
        const next = cur.filter(p => !dead.has(p.uuid));
        if (next.length === cur.length) return;
        await this.actor.update({ "system.warehouseContents": next });
      }, 0);
    }

    return { placedItems, allCells };
  }

  /* ─── 碰撞检测 ──────────────────────────────────────────────────────── */

  _whCanPlace(x, y, w, h, cols, rows, excludeIdx = -1) {
    return canPlace(this.actor.system.warehouseContents ?? [], x, y, w, h, cols, rows, { excludeIdx });
  }

  _whAutoPlace(w, h) {
    const sys = this.actor.system;
    return autoPlace(
      sys.warehouseContents ?? [], w, h,
      sys.warehouseSize?.width ?? 7, sys.warehouseSize?.height ?? 7
    );
  }

  /* ─── 配方检查 ──────────────────────────────────────────────────────── */

  /**
   * 仓库里"能用来制作的全部原料"。
   *
   * 原来只数网格上直接摆着的那些，于是**放进箱子就等于退出流水线**——
   * 而营地的正常用法恰恰是把建材收进建材箱。现在连箱子内部一起数，
   * 并记下每件东西的宿主容器（`null` = 直接摆在网格上），扣料时要靠它
   * 回头把容器里的占位记录一并摘掉。
   *
   * @param {Actor} campActor
   * @returns {{ items: Item[], hostOf: Map<string, Item|null> }}
   */
  static _collectWarehouseStock(campActor) {
    const items  = [];
    const hostOf = new Map();
    const seen   = new Set();          // 防环：箱子套箱子万一写成了自指

    const idOf = (uuid) => String(uuid ?? "").split(".").pop();

    const walk = (itemIds, host) => {
      for (const id of itemIds) {
        if (!id || seen.has(id)) continue;
        const item = campActor.items.get(id);
        if (!item) continue;           // 孤儿记录：物品早没了，格子还占着
        seen.add(id);
        items.push(item);
        hostOf.set(id, host);
        if (item.type === "container") {
          walk((item.system?.contents ?? []).map(c => idOf(c.uuid)), item);
        }
      }
    };

    walk((campActor.system?.warehouseContents ?? []).map(p => idOf(p.uuid)), null);
    return { items, hostOf };
  }

  _getIngredientDetails(recipe, warehouseItems) {
    return (recipe.ingredients ?? []).map(ing => {
      const matches = warehouseItems.filter(i => i.name === ing.name);
      // 无限耐久物品：只要仓库中存在即视为数量充足
      const hasInfinite = matches.some(i => i.system?.infinite);
      const available = hasInfinite
        ? ing.quantity
        : matches.reduce((s, i) => {
            // 可复用物品数量归零时仍视为"在场"（贡献 1），不拦截制作
            const qty = i.system?.quantity ?? 1;
            return s + (i.system?.reusable ? Math.max(qty, 1) : qty);
          }, 0);
      return { ...ing, available, sufficient: available >= ing.quantity };
    });
  }

  /* ─── 事件绑定 ─────────────────────────────────────────────────────── */

  /** @override */
  activateListeners(html) {
    super.activateListeners(html);

    // Foundry 基类在 !isEditable 时会禁用卡内所有 <button>。营地的制作 / 取出
    // 本来就不依赖对营地 Actor 的编辑权限（写操作走 GM socket 代执行），
    // 权限为「无 / 查看」的玩家进来会发现按钮全灰，所以手动恢复。
    // 「制作」自身还有原料是否够的禁用态，那个由模板决定，这里不碰。
    if (!game.user.isGM && !this.isEditable) {
      html.find("button.camp-craft-btn:not(.camp-craft-disabled)").prop("disabled", false);
    }

    // 恢复水平滚动位置（垂直由 defaultOptions.scrollY 处理）
    this._restoreScrollX(html);

    // 编辑锁（GM 专用）
    html.find(".camp-lock-toggle").on("click", () => {
      this._editUnlocked = !this._editUnlocked;
      this.render(false);
    });

    // 解锁后：点标题图标换图
    html.find(".camp-title-icon.editable").on("click", (ev) => {
      ev.preventDefault();
      const cur = this.actor.img || "";
      const FP  = foundry.applications?.apps?.FilePicker?.implementation ?? FilePicker;
      new FP({
        type: "image", current: cur,
        callback: (path) => this.actor.update({ img: path }),
      }).browse(cur);
    });

    // 解锁后：改营地名称（回车或失焦保存；没改动就不写，免得白刷一次渲染）
    const saveName = async (ev) => {
      const next = (ev.currentTarget.value ?? "").trim();
      if (!next || next === this.actor.name) return;
      await this.actor.update({ name: next });
    };
    html.find(".camp-title-input").on("change", saveName);
    html.find(".camp-title-input").on("keydown", (ev) => {
      if (ev.key === "Enter") { ev.preventDefault(); ev.currentTarget.blur(); }
    });

    // 仓库搜索
    html.find(".camp-warehouse-search").on("input", e => {
      this._warehouseSearch = e.target.value;
      const q = this._warehouseSearch.toLowerCase();
      html.find(".cg-item-tile").each((_, tile) => {
        const name = $(tile).data("item-name") ?? "";
        $(tile).toggle(!q || name.toLowerCase().includes(q));
      });
    });

    // GM：仓库网格尺寸编辑（失焦/Enter 提交）
    html.find(".camp-grid-dim").on("change", this._onGridSizeChange.bind(this));

    // 仓库网格：拖放（限定 .camp-cg 内，避免误绑左栏角色网格）
    html.find(".camp-cg .cg-cell").on("dragover",   this._onCgCellDragOver.bind(this));
    html.find(".camp-cg .cg-cell").on("dragleave",  this._onCgCellDragLeave.bind(this));
    html.find(".camp-cg .cg-cell").on("drop",       this._onCgCellDrop.bind(this));

    // 仓库图块：拖拽开始
    html.find(".camp-cg .cg-item-tile").on("dragstart", this._onCgTileDragStart.bind(this));
    // pointer 自绘拖放：图块拖动交给 GridDnD（幽灵 / 落点预览 / R 旋转）；
    // 格子上的原生 drop 监听保留——外部拖入与 GridDnD 合成的 drop 都由它接
    const whRoot = html.find(".camp-cg")[0];
    if (whRoot) {
      GridDnD.register(whRoot, {
        key:        `campWarehouse:${this.actor.uuid}`,
        cols:       this.actor.system.warehouseSize?.width  ?? 7,
        rows:       this.actor.system.warehouseSize?.height ?? 7,
        // 玩家对营地 Actor 通常只有"查看"权限，isEditable 恒为 false；
        // 但仓库存取本来就是设计给玩家用的（写操作走 GM socket 代执行），
        // 所以这里不能拿 isEditable 当闸门，否则玩家端整个拖不动。
        editable:   () => true,
        placements: () => this.actor.system.warehouseContents ?? [],
        tileAccepts: (tileEl, payload) => {
          const box = fromUuidSync(tileEl.dataset.itemUuid ?? "");
          if (!box || !payload.itemMeta) return true;
          return canContainerAccept(box, payload.itemMeta).ok;
        },
        payloadFor: (tile) => {
          const idx = parseInt(tile.dataset.placementIdx ?? "-1");
          const p   = this.actor.system.warehouseContents?.[idx];
          if (idx < 0 || !p) return null;
          const doc = fromUuidSync(tile.dataset.itemUuid ?? "");
          return {
            itemMeta: {
              type:   doc?.type ?? "",
              system: { category: doc?.system?.category ?? "", subtype: doc?.system?.subtype ?? "" },
            },
            type: "Item",
            uuid: tile.dataset.itemUuid ?? "",
            x: p.x, y: p.y, w: p.w ?? 1, h: p.h ?? 1,
            placementIdx: idx,
            // 取出到背包时按这个朝向落地（不带就会"转回去"）
            rotated: !!p.rotated,
            fromCampWarehouse: {
              campActorId:  this.actor.id,
              placementIdx: idx,
              offX: 0, offY: 0,
            },
          };
        },
      });
    }
    html.find(".camp-cg .cg-item-tile").on("mouseenter",  this._onCgTileHoverStart.bind(this));
    html.find(".camp-cg .cg-item-tile").on("mousedown", (ev) => {
      if (ev.button !== 1) return;
      ev.preventDefault();
      toggleTitleCardLock(this._campTitleCard);
    });
    html.find(".camp-cg .cg-item-tile").on("mouseleave",  (ev) => this._onCgTileHoverEnd(ev));

    // 仓库图块：右键菜单
    html.find(".camp-cg .cg-item-tile").on("contextmenu", this._onCgTileMenu.bind(this));

    // 仓库图块：双击打开容器
    html.find(".camp-cg .cg-item-tile").on("dblclick", this._onCgTileDblClick.bind(this));

    // 仓库图块：作为拖放目标（拖到容器图块上 = 存入容器）
    html.find(".camp-cg .cg-item-tile").on("dragover", (event) => {
      event.preventDefault();
      event.originalEvent.dataTransfer.dropEffect = "move";
    });
    html.find(".camp-cg .cg-item-tile").on("drop", this._onCgTileDropOnTile.bind(this));

    // ── 左栏：角色背包网格 ──────────────────────────────────────────────
    // 背包图块拖拽开始：标准 Item 拖拽数据（拖入仓库走既有 _onCgCellDrop 流程）
    html.find(".camp-char-cg .cg-item-tile").on("dragstart", (event) => {
      this._onCgTileHoverEnd(null, true); // 拖动开始即强制关闭 Title 卡（忽略锁定）
      const uuid = event.currentTarget.dataset.itemUuid ?? "";
      event.originalEvent.dataTransfer.setData("text/plain", JSON.stringify({ type: "Item", uuid }));
      event.originalEvent.dataTransfer.effectAllowed = "move";
    });
    // 背包图块双击：打开物品卡
    html.find(".camp-char-cg .cg-item-tile").on("dblclick", async (event) => {
      const uuid = event.currentTarget.dataset.itemUuid ?? "";
      const item = await fromUuid(uuid).catch(() => null);
      if (item?.type === "recipebook") return void this._useRecipeBook(item);
      item?.sheet?.render(true);
    });
    // 背包图块右键：配方表多一条「添加营地配方」
    html.find(".camp-char-cg .cg-item-tile").on("contextmenu", async (event) => {
      const uuid = event.currentTarget.dataset.itemUuid ?? "";
      const item = await fromUuid(uuid).catch(() => null);
      if (item?.type !== "recipebook") return;
      event.preventDefault();
      this._showRecipeBookMenu(event, item);
    });
    // 背包里的容器图块：拖到它上面 = 存入该容器（和仓库那侧同一套规则）
    html.find(".camp-char-cg .cg-item-tile.cg-tile-container").on("dragover", (event) => {
      event.preventDefault();
      event.originalEvent.dataTransfer.dropEffect = "move";
    });
    html.find(".camp-char-cg .cg-item-tile.cg-tile-container")
      .on("drop", this._onCharTileDropOnContainer.bind(this));

    // 背包图块悬停：Title 卡
    html.find(".camp-char-cg .cg-item-tile").on("mouseenter", this._onCgTileHoverStart.bind(this));
    html.find(".camp-char-cg .cg-item-tile").on("mousedown", (ev) => {
      if (ev.button !== 1) return;
      ev.preventDefault();
      toggleTitleCardLock(this._campTitleCard);
    });
    html.find(".camp-char-cg .cg-item-tile").on("mouseleave", (ev) => this._onCgTileHoverEnd(ev));
    // 整个左栏作为"从仓库取出"的拖放目标
    const charPanel = html.find(".camp-char-panel");
    charPanel.on("dragover", (event) => {
      event.preventDefault();
      event.originalEvent.dataTransfer.dropEffect = "move";
      charPanel.addClass("cg-drag-over");
    });
    charPanel.on("dragleave", () => charPanel.removeClass("cg-drag-over"));
    charPanel.on("drop", this._onCharPanelDrop.bind(this));
    this._registerCharWatch();

    // 左栏角色背包也注册进 GridDnD：否则从仓库拖过来时这边不是合法落点，
    // 松手会被当作"落在网格外"直接取消（= 只能背包→仓库，反过来不行）
    const charRoot = html.find(".camp-char-cg")[0];
    const charGrid = this._charGridCache ?? null;
    if (charRoot && charGrid) {
      const charActor = game.actors.get(charGrid.actorId);
      html.find(".camp-char-cg .cg-cell").on("dragover", (ev) => ev.preventDefault());
      html.find(".camp-char-cg .cg-cell").on("drop", this._onCharGridDrop.bind(this));
      GridDnD.register(charRoot, {
        key:        `bag:${charActor?.uuid ?? charGrid.actorId}`,
        cols:       BAG_COLS,
        rows:       charGrid.rows ?? BAG_ROWS,
        editable:   () => !!charActor?.isOwner,
        placements: () => (charGrid.tiles ?? []).map(t => ({ x: t.x, y: t.y, w: t.w, h: t.h })),
        tileAccepts: (tileEl, payload) => {
          const box = fromUuidSync(tileEl.dataset.itemUuid ?? "");
          if (!box || !payload.itemMeta) return true;
          return canContainerAccept(box, payload.itemMeta).ok;
        },
        payloadFor: (tile) => {
          const uuid = tile.dataset.itemUuid ?? "";
          const t    = (charGrid.tiles ?? []).find(x => x.uuid === uuid);
          if (!t) return null;
          const doc = fromUuidSync(uuid);
          return {
            itemMeta: {
              type:   doc?.type ?? "",
              system: { category: doc?.system?.category ?? "", subtype: doc?.system?.subtype ?? "" },
            },
            type: "Item", uuid,
            x: t.x, y: t.y, w: t.w, h: t.h,
            placementIdx: (charGrid.tiles ?? []).indexOf(t),
            // 旋转态必须跟着 payload 走：落进仓库时要按转过的尺寸算，
            // 否则物品一跨栏就"转回去"了
            rotated: !!t.rotated,
            fromBag: { actorId: charGrid.actorId, itemId: t.id },
          };
        },
      });
    }

    // 仓库图块：旋转（GM 解锁时显示）

    // GM：解锁时给网格加编辑样式
    if (game.user.isGM && this._editUnlocked) {
      html.find(".cg-wrap").addClass("cg-edit-unlocked");
    }

    // 配方操作
    html.find(".camp-add-recipe").on("click",       this._onAddRecipe.bind(this));
    html.find(".camp-recipe-edit").on("click",      this._onEditRecipe.bind(this));
    html.find(".camp-recipe-delete").on("click",    this._onDeleteRecipe.bind(this));
    html.find(".camp-recipe-hide").on("click",      this._onToggleRecipeHidden.bind(this));
    html.find(".camp-craft-btn:not([disabled])").on("click", this._onCraft.bind(this));
  }

  /* ─── 左栏角色面板：接收仓库图块拖放（= 取出到角色背包） ─────────────── */

  async _onCharPanelDrop(event) {
    event.preventDefault();
    this.element.find(".camp-char-panel").removeClass("cg-drag-over");

    let raw;
    try { raw = JSON.parse(event.originalEvent.dataTransfer.getData("text/plain")); }
    catch { return; }

    // 只处理来自本营地仓库的图块
    if (raw?.fromCampWarehouse?.campActorId !== this.actor.id) return;
    const idx  = raw.fromCampWarehouse.placementIdx;
    const item = await fromUuid(raw.uuid ?? "").catch(() => null);
    if (!item) return;

    // 全部数量取出（如需部分取出可用右键菜单）
    const qty = item.system?.quantity ?? 1;
    await this._executeItemTake(this.actor.id, raw.uuid, idx, qty);
  }

  /* ─── 左栏角色背包格：接住 GridDnD 合成的 drop ─────────────────────── */

  /**
   * 两种来源：
   *   · 仓库图块  → 取出到角色背包，并把落点写进该角色的 bagLayout
   *   · 背包自己  → 单纯挪位置
   */
  async _onCharGridDrop(event) {
    event.preventDefault();
    event.stopPropagation();

    let raw;
    try { raw = JSON.parse(event.originalEvent.dataTransfer.getData("text/plain")); }
    catch { return; }

    const grid  = this._charGridCache;
    if (!grid) return;
    const actor = game.actors.get(grid.actorId);
    if (!actor?.isOwner) return;

    const x = raw.dropX ?? parseInt(event.currentTarget.dataset.x ?? 0);
    const y = raw.dropY ?? parseInt(event.currentTarget.dataset.y ?? 0);

    // ── 背包内部挪动 ──────────────────────────────────────────────────
    if (raw?.fromBag?.actorId === grid.actorId) {
      const itemId = raw.fromBag.itemId;
      const item   = actor.items.get(itemId);
      if (!item) return;
      const layout = foundry.utils.deepClone(actor.system.bagLayout ?? []);
      const entry  = layout.find(e => e.itemId === itemId) ?? null;
      const newRot = raw.rotatePending ? !(entry?.rotated ?? false) : (entry?.rotated ?? false);
      const cap    = item.system?.capacity ?? {};
      const w = Math.max(1, newRot ? (cap.h ?? 1) : (cap.w ?? 1));
      const h = Math.max(1, newRot ? (cap.w ?? 1) : (cap.h ?? 1));
      const others = (grid.tiles ?? []).filter(t => t.id !== itemId)
        .map(t => ({ x: t.x, y: t.y, w: t.w, h: t.h }));
      if (!canPlace(others, x, y, w, h, BAG_COLS, grid.rows ?? BAG_ROWS)) {
        return void ui.notifications.warn("此位置无法放置（超出背包边界或与其他物品重叠）");
      }
      if (entry) { entry.x = x; entry.y = y; entry.rotated = newRot; }
      else       { layout.push({ itemId, x, y, rotated: newRot }); }
      return void await actor.update({ "system.bagLayout": layout });
    }

    // ── 仓库 → 背包（取出） ───────────────────────────────────────────
    if (raw?.fromCampWarehouse?.campActorId !== this.actor.id) return;
    const idx  = raw.fromCampWarehouse.placementIdx;
    const item = await fromUuid(raw.uuid ?? "").catch(() => null);
    if (!item) return;
    const qty = item.system?.quantity ?? 1;

    // 落点与旋转一路带到取出流程：取出后物品是**新 id**，不写一条 bagLayout
    // 的话渲染时只能自动补位，于是"放哪儿它都自己找地方"。抓取偏移与 R 的
    // 口径与仓库内移动一致（按过 R 则偏移作废，按转后的尺寸落地）。
    const srcRot = !!raw.rotated;
    const rot    = raw.rotatePending ? !srcRot : srcRot;
    const offX   = raw.rotatePending ? 0 : (raw.fromCampWarehouse.offX ?? 0);
    const offY   = raw.rotatePending ? 0 : (raw.fromCampWarehouse.offY ?? 0);
    await this._executeItemTake(this.actor.id, raw.uuid, idx, qty,
      { x: x - offX, y: y - offY, rotated: rot });
  }

  /* ─── 网格尺寸编辑（GM） ─────────────────────────────────────────────── */

  async _onGridSizeChange(event) {
    const field = event.currentTarget;
    const axis  = field.dataset.axis; // "width" | "height"
    const val   = Math.max(1, Math.min(20, parseInt(field.value) || 7));
    await this.actor.update({ [`system.warehouseSize.${axis}`]: val });
  }

  /* ─── 网格拖放 ───────────────────────────────────────────────────────── */

  _onCgCellDragOver(event) {
    event.preventDefault();
    event.originalEvent.dataTransfer.dropEffect = "move";
    $(event.currentTarget).addClass("cg-drag-over");
  }

  _onCgCellDragLeave(event) {
    $(event.currentTarget).removeClass("cg-drag-over");
  }

  async _onCgCellDrop(event) {
    event.preventDefault();
    $(event.currentTarget).removeClass("cg-drag-over");

    const cell    = event.currentTarget;
    const targetX = parseInt(cell.dataset.x ?? 0);
    const targetY = parseInt(cell.dataset.y ?? 0);
    const sys     = this.actor.system;
    const cols    = sys.warehouseSize?.width  ?? 7;
    const rows    = sys.warehouseSize?.height ?? 7;

    let raw;
    try { raw = JSON.parse(event.originalEvent.dataTransfer.getData("text/plain")); }
    catch { return; }

    // ── 仓库内图块移动 ────────────────────────────────────────────────
    if (raw.type === "Item" && raw.fromCampWarehouse?.campActorId === this.actor.id) {
      const { placementIdx: idx, offX = 0, offY = 0 } = raw.fromCampWarehouse;
      // GridDnD：拖动中按过 R —— 按旋转后的尺寸落地，抓取偏移随之作废
      const rot = !!raw.rotatePending;
      const nx  = rot ? targetX : targetX - offX;
      const ny  = rot ? targetY : targetY - offY;

      if (game.user.isGM) {
        const contents = foundry.utils.deepClone(sys.warehouseContents ?? []);
        const p = contents[idx];
        if (!p) return;
        const pw = rot ? (p.h ?? 1) : (p.w ?? 1);
        const ph = rot ? (p.w ?? 1) : (p.h ?? 1);
        if (!this._whCanPlace(nx, ny, pw, ph, cols, rows, idx))
          return void ui.notifications.warn("此位置无法放置（超出边界或与其他物品重叠）");
        p.x = nx; p.y = ny;
        if (rot) { p.w = pw; p.h = ph; p.rotated = !p.rotated; }
        return void await this.actor.update({ "system.warehouseContents": contents });
      } else {
        // 玩家通过 socket 委托 GM 执行移动
        game.socket.emit("system.limbusCompany_FVTT", {
          type: "campMoveItem",
          campActorId: this.actor.id, placementIdx: idx, nx, ny, rot,
          userId: game.user.id,
        });
        return;
      }
    }

    // ── 外部物品拖入 ──────────────────────────────────────────────────
    const dropped = await Item.fromDropData(raw).catch(() => null);
    if (!dropped) return;
    if (dropped.type === "camp") return;

    const sourceActor = dropped.parent;

    if (!game.user.isGM) {
      // 玩家把本营地容器内的物品移回仓库（物品本就属于 camp actor）
      if (raw.fromContainer && raw.fromContainer.actorId === this.actor.id) {
        game.socket.emit("system.limbusCompany_FVTT", {
          type:            "campContainerToWarehouse",
          campActorId:     this.actor.id,
          containerItemId: raw.fromContainer.containerId,
          placementIdx:    raw.fromContainer.placementIdx,
          itemUuid:        raw.uuid ?? "",
          targetX, targetY,
          userId: game.user.id,
        });
        return;
      }

      // 玩家只能拖入自己背包中的物品，通过 socket 委托 GM 执行
      const myChar = game.user.character;
      if (!myChar || !sourceActor || sourceActor.id !== myChar.id) {
        ui.notifications.warn("只能将自己背包中的物品存入仓库。");
        return;
      }
      game.socket.emit("system.limbusCompany_FVTT", {
        type:          "campDropItem",
        campActorId:   this.actor.id,
        itemUuid:      dropped.uuid,
        sourceActorId: sourceActor.id,
        itemData:      dropped.toObject(),
        targetX, targetY,
        rotated:       raw.rotatePending ? !raw.rotated : !!raw.rotated,
        userId: game.user.id,
      });
      return;
    }

    // GM 直接执行。旋转态来自 payload（背包图块转过 90°）再叠加拖动中按下的 R——
    // 两个都不看的话，转过的物品一进仓库就变回原来的朝向。
    const cap    = dropped.system?.capacity ?? { w: 1, h: 1 };
    const srcRot = !!raw.rotated;
    const rot    = raw.rotatePending ? !srcRot : srcRot;
    const w = Math.max(1, rot ? (cap.h ?? 1) : (cap.w ?? 1));
    const h = Math.max(1, rot ? (cap.w ?? 1) : (cap.h ?? 1));

    const place = this._whCanPlace(targetX, targetY, w, h, cols, rows)
      ? { x: targetX, y: targetY, w, h, rotated: rot }
      : this._whAutoPlace(w, h);
    if (!place) return void ui.notifications.warn("仓库空间不足，无法放置该物品。");

    let storedUuid = dropped.uuid;

    if (sourceActor && sourceActor.id !== this.actor.id) {
      // 跨 Actor 拖入：复制到仓库并从源角色删除
      const itemData = dropped.toObject();
      const [newItem] = await this.actor.createEmbeddedDocuments("Item", [itemData]);
      storedUuid = newItem.uuid;
      // 容器：迁移源角色身上的内容物到 camp actor
      if (newItem.type === "container") {
        await LimbusCampSheet._migrateContainerContents(this.actor, newItem, sourceActor.id);
      }
      await dropped.delete();
    } else if (!sourceActor) {
      // 世界物品（无 actor）：复制数据
      const itemData = dropped.toObject();
      const [newItem] = await this.actor.createEmbeddedDocuments("Item", [itemData]);
      storedUuid = newItem.uuid;
    }

    // ── 若来自本营地的容器，移除容器内的占位记录 ──────────────────────
    if (raw.fromContainer && raw.fromContainer.actorId === this.actor.id) {
      const { containerId, placementIdx: srcIdx } = raw.fromContainer;
      const containerItem = this.actor.items.get(containerId);
      if (containerItem) {
        const sc = foundry.utils.deepClone(containerItem.system.contents ?? []);
        sc.splice(srcIdx, 1);
        await containerItem.update({ "system.contents": sc });
      }
    }

    const contents = foundry.utils.deepClone(sys.warehouseContents ?? []);
    contents.push({ uuid: storedUuid, x: place.x, y: place.y, w: place.w, h: place.h, rotated: place.rotated });
    await this.actor.update({ "system.warehouseContents": contents });
  }

  /* ─── 仓库图块拖拽开始 ───────────────────────────────────────────────── */

  _onCgTileDragStart(event) {
    this._onCgTileHoverEnd(null, true); // 拖动开始即强制关闭 Title 卡（忽略锁定）
    const tile = event.currentTarget;
    const idx  = parseInt(tile.dataset.placementIdx ?? "-1");
    if (idx < 0) return;

    const step = 46;   // --cg-cell(44px) + --cg-gap(2px)，与容器保持一致
    const rect = tile.getBoundingClientRect();
    const offX = Math.floor((event.clientX - rect.left)  / step);
    const offY = Math.floor((event.clientY - rect.top)   / step);

    const dragData = {
      type:             "Item",
      uuid:             tile.dataset.itemUuid ?? "",
      fromCampWarehouse: {
        campActorId:  this.actor.id,
        placementIdx: idx,
        offX, offY,
      },
    };
    event.originalEvent.dataTransfer.setData("text/plain", JSON.stringify(dragData));
    event.originalEvent.dataTransfer.effectAllowed = "move";
  }

  /* ─── 仓库图块 Hover（轮廓高亮 + Title 卡） ─────────────────────────── */

  async _onCgTileHoverStart(event) {
    const tile = event.currentTarget;
    $(tile).addClass("cg-tile-hover");

    // 拖动中不建卡：一次拖拽会扫过十几个图块，每扫一个就重建一整张 Title 卡
    // （解析 BUFF 图标、拼描述），这正是拖动发卡顿的原因。
    if (GridDnD.dragging || document.body.classList.contains("cg-dragging-active")) return;

    // 轻微防抖：鼠标快速掠过一排图块时只建最后停住的那一张
    clearTimeout(this._campHoverTimer);
    await new Promise((r) => { this._campHoverTimer = setTimeout(r, 70); });
    if (!tile.isConnected || !tile.matches(":hover")) return;

    // 序号守卫：await 期间若已 hoverEnd/dragstart（序号推进），放弃追加，
    // 避免拖动中出现无法关闭的孤儿 Title 卡
    const seq = this._campHoverSeq = (this._campHoverSeq ?? 0) + 1;

    const uuid = tile.dataset.itemUuid ?? "";
    const item = await fromUuid(uuid).catch(() => null);
    if (!item || seq !== this._campHoverSeq) return;

    this._onCgTileHoverEnd(null, true);
    this._campTitleCard = buildItemTitleCard(item);
    if (!this._campTitleCard) return;

    // 定位：营地卡右侧，不够则左侧
    const rect  = this.element[0].getBoundingClientRect();
    const cardW = 280, cardH = 500;
    let left = rect.right + 8;
    if (left + cardW > window.innerWidth - 8) left = rect.left - cardW - 8;
    const top = Math.max(8, Math.min(rect.top, window.innerHeight - cardH - 8));

    this._campTitleCard.css({ position: "fixed", left, top, zIndex: 99998 });
    $("body").append(this._campTitleCard);
    this._campTitleCard.on("mouseenter", () => clearTimeout(this._campCloseTimer));
    this._campTitleCard.on("mouseleave", () => this._onCgTileHoverEnd(null));
  }

  /**
   * @param {jQuery.Event|null} event
   * @param {boolean} [force=false]  true=立即强制关闭（忽略锁定）；
   *   false=延迟 150ms 软关闭（锁定的卡片会被 closeTitleCardUnlessLocked 拦下）
   */
  _onCgTileHoverEnd(event, force = false) {
    if (event?.currentTarget) $(event.currentTarget).removeClass("cg-tile-hover");
    clearTimeout(this._campHoverTimer);
    if (!force) {
      clearTimeout(this._campCloseTimer);
      this._campCloseTimer = setTimeout(() => this._onCgTileHoverEnd(null, true), 150);
      return;
    }
    clearTimeout(this._campCloseTimer);
    this._campHoverSeq = (this._campHoverSeq ?? 0) + 1; // 使进行中的 hoverStart 失效
    closeTitleCardUnlessLocked(this._campTitleCard);
    if (!this._campTitleCard?.data("tcLocked")) this._campTitleCard = null;
  }

  /* ─── 仓库图块双击：容器直接打开 ────────────────────────────────────── */

  async _onCgTileDblClick(event) {
    const uuid = event.currentTarget.dataset.itemUuid ?? "";
    const item = await fromUuid(uuid).catch(() => null);
    // 配方表只能在营地用：双击即把表内配方录进这座营地
    if (item?.type === "recipebook") return void this._useRecipeBook(item);
    if (item?.type !== "container") return;
    // 强制重新渲染（重读 contents），避免已打开的容器卡持有过期的
    // 放置索引导致"此位置无法放置"误报
    await item.sheet?.render(true, { focus: true });
  }

  /* ─── 拖放到仓库容器图块上：存入容器 ────────────────────────────────── */

  async _onCgTileDropOnTile(event) {
    const tileUuid  = event.currentTarget.dataset.itemUuid ?? "";
    const container = await fromUuid(tileUuid).catch(() => null);
    // 目标不是容器：不拦截，让事件继续走格子的 drop 逻辑
    if (container?.type !== "container") return;

    event.preventDefault();
    event.stopPropagation();
    this._onCgTileHoverEnd(null, true);

    let raw;
    try { raw = JSON.parse(event.originalEvent.dataTransfer.getData("text/plain")); }
    catch { return; }
    if (raw?.type !== "Item" || !raw.uuid) return;
    if (raw.uuid === tileUuid) return;

    const dragged = await fromUuid(raw.uuid).catch(() => null);
    if (!dragged) return;
    // 存放限制（类型 AND 分类；容器套容器也由类型限制决定）+ 环检测
    const verdict = canContainerAccept(container, dragged);
    if (!verdict.ok) return void ui.notifications.warn(verdict.reason);
    if (await wouldNest(container, dragged)) {
      return void ui.notifications.warn("不能把容器放进它自己或它内部的容器里。");
    }

    const fromWarehouseIdx =
      raw.fromCampWarehouse?.campActorId === this.actor.id
        ? raw.fromCampWarehouse.placementIdx : null;

    // 来自角色背包时校验归属
    if (fromWarehouseIdx === null) {
      const srcActor = dragged.parent;
      if (!game.user.isGM) {
        const myChar = game.user.character;
        if (!myChar || !srcActor || srcActor.id !== myChar.id) {
          ui.notifications.warn("只能存入自己背包中的物品。");
          return;
        }
      }
      if (!srcActor) return;
    }

    const payload = {
      type:            "campStoreToContainer",
      campActorId:     this.actor.id,
      containerItemId: container.id,
      itemUuid:        raw.uuid,
      fromWarehouseIdx,
      sourceActorId:   dragged.parent?.id ?? null,
      userId:          game.user.id,
    };
    if (game.user.isGM) {
      await LimbusCampSheet._gmExecuteStoreToContainer(payload);
    } else {
      game.socket.emit("system.limbusCompany_FVTT", payload);
    }
  }

  /* ─── 背包里的容器：接住"存入容器"的拖放 ─────────────────────────────
   *
   * 仓库那侧一直支持容器套容器（由容器自己的类型限制决定），营地里的背包却
   * 没有这条路——图块连 cg-tile-container 类都没有，更没有 drop 监听，于是
   * 同一个包在角色卡里能塞、在营地里塞不进去。这里补齐，规则与
   * actor-sheet 的 _onBagTileDropOnContainer 完全一致（限制 + 环检测 + 自动寻位）。
   */
  async _onCharTileDropOnContainer(event) {
    const grid  = this._charGridCache;
    const actor = grid ? game.actors.get(grid.actorId) : null;
    if (!actor?.isOwner) return;

    const container = await fromUuid(event.currentTarget.dataset.itemUuid ?? "").catch(() => null);
    if (container?.type !== "container") return;

    let raw;
    try { raw = JSON.parse(event.originalEvent.dataTransfer.getData("text/plain")); }
    catch { return; }
    if (raw?.type !== "Item" || !raw.uuid) return;

    const dragged = await fromUuid(raw.uuid).catch(() => null);
    if (!dragged || dragged.id === container.id) return;
    // 只处理这个角色背包内的物品；仓库 → 背包容器请先取出再塞，
    // 否则要在一次操作里同时改两个 Actor，权限与竞态都不好收拾
    if (dragged.parent?.id !== actor.id) return;

    event.preventDefault();
    event.stopPropagation();
    this._onCgTileHoverEnd(null, true);

    const verdict = canContainerAccept(container, dragged);
    if (!verdict.ok) return void ui.notifications.warn(verdict.reason);
    if (await wouldNest(container, dragged)) {
      return void ui.notifications.warn("不能把容器放进它自己或它内部的容器里。");
    }

    const gw       = container.system.gridSize?.width  ?? 3;
    const gh       = container.system.gridSize?.height ?? 3;
    const contents = foundry.utils.deepClone(container.system.contents ?? []);
    if (contents.some(p => p.uuid === dragged.uuid)) return;   // 已在里面
    const cap = dragged.system?.capacity ?? { w: 1, h: 1 };
    const place = autoPlace(contents, Math.max(1, cap.w ?? 1), Math.max(1, cap.h ?? 1), gw, gh, {
      lockedSet: makeLockedSet(container.system.lockedCells ?? []),
    });
    if (!place) return void ui.notifications.warn(`【${container.name}】容量空间已满，无法存入。`);

    contents.push({ uuid: dragged.uuid, x: place.x, y: place.y, w: place.w, h: place.h, rotated: place.rotated });
    await container.update({ "system.contents": contents });
    await unequipStoredItem(container, dragged);
  }

  /* ─── 仓库图块旋转（GM） ─────────────────────────────────────────────── */

  async _onCgTileRotate(event) {
    event.preventDefault();
    event.stopPropagation();
    const idx = parseInt(event.currentTarget.dataset.placementIdx ?? "-1");
    if (idx < 0) return;

    if (game.user.isGM) {
      const contents = foundry.utils.deepClone(this.actor.system.warehouseContents ?? []);
      const p = contents[idx];
      if (!p) return;
      const sys  = this.actor.system;
      const cols = sys.warehouseSize?.width  ?? 7;
      const rows = sys.warehouseSize?.height ?? 7;
      const newW = p.h ?? 1, newH = p.w ?? 1;
      if (!this._whCanPlace(p.x, p.y, newW, newH, cols, rows, idx))
        return void ui.notifications.warn("无法旋转：此位置放不下旋转后的物品。");
      p.w = newW; p.h = newH; p.rotated = !(p.rotated ?? false);
      await this.actor.update({ "system.warehouseContents": contents });
    } else {
      game.socket.emit("system.limbusCompany_FVTT", {
        type: "campRotateItem", campActorId: this.actor.id,
        placementIdx: idx, userId: game.user.id,
      });
    }
  }

  /* ─── 图块右键菜单（与容器保持一致） ────────────────────────────────── */

  async _onCgTileMenu(event) {
    event.preventDefault();
    const tile  = $(event.currentTarget);
    const idx   = parseInt(tile.data("placementIdx") ?? tile.data("placement-idx") ?? -1);
    const uuid  = tile.data("itemUuid") ?? tile.data("item-uuid") ?? "";
    const iname = tile.data("itemName") ?? tile.data("item-name") ?? "";
    if (idx < 0) return;

    $(".cg-ctx-menu").remove();

    const tileItem = await fromUuid(uuid).catch(() => null);
    const recipeRow = tileItem?.type === "recipebook"
      ? `<li data-action="userecipe"><i class="fas fa-scroll"></i> 添加营地配方</li>` : "";

    const menu = $(`<ul class="cg-ctx-menu">
      ${recipeRow}
      <li data-action="takeout"><i class="fas fa-box-open"></i> 取出到我的角色</li>
      <li data-action="edit"><i class="fas fa-edit"></i> 编辑 / 查看</li>
      <li data-action="chat"><i class="fas fa-comment"></i> 发送聊天框</li>
      <li class="cg-ctx-sep"></li>
      <li data-action="delete" class="cg-ctx-danger"><i class="fas fa-trash"></i> 删除</li>
    </ul>`).css({ top: event.clientY, left: event.clientX });
    $("body").append(menu);

    const close = () => { menu.remove(); $(document).off("click.cgctx"); };
    setTimeout(() => $(document).on("click.cgctx", close), 10);

    const sheet = this;
    menu.on("click", "li[data-action]", async e => {
      e.stopPropagation();
      const action = $(e.currentTarget).data("action");
      close();

      if (action === "userecipe") {
        const item = await fromUuid(uuid).catch(() => null);
        return void sheet._useRecipeBook(item);
      }

      if (action === "takeout") {
        const item = await fromUuid(uuid).catch(() => null);
        if (!item) { ui.notifications.warn(`找不到物品「${iname}」，可能已被删除。`); return; }
        const maxQty = item.system?.quantity ?? 1;
        new Dialog({
          title: `取出 — ${item.name}`,
          content: `<div class="limbuscompany" style="padding:6px 0">
            <p>将物品移至你的角色背包。</p>
            <label style="display:flex;align-items:center;gap:8px">
              取出数量：
              <input type="number" id="take-qty" value="1" min="1" max="${maxQty}" style="width:60px"/>
              <span>（仓库剩余：${maxQty}）</span>
            </label>
          </div>`,
          buttons: {
            take: {
              label: "取出",
              callback: async (html) => {
                const qty = Math.min(maxQty, Math.max(1, parseInt(html.find("#take-qty").val()) || 1));
                await sheet._executeItemTake(sheet.actor.id, uuid, idx, qty);
              },
            },
            cancel: { label: "取消" },
          },
          default: "take",
        }).render(true);

      } else if (action === "edit") {
        const itm = await fromUuid(uuid).catch(() => null);
        itm?.sheet?.render(true);

      } else if (action === "chat") {
        const itm = await fromUuid(uuid).catch(() => null);
        if (itm?.sendToChat) await itm.sendToChat();
        else ChatMessage.create({ content: `<b>${iname}</b>`, speaker: ChatMessage.getSpeaker() });

      } else if (action === "delete") {
        const confirmed = await Dialog.confirm({
          title: "删除物品",
          content: `<p>确定从仓库删除 <strong>${iname}</strong>？</p>`,
        });
        if (!confirmed) return;
        const contents = foundry.utils.deepClone(sheet.actor.system.warehouseContents ?? []);
        contents.splice(idx, 1);
        await sheet.actor.update({ "system.warehouseContents": contents });
        const itm = await fromUuid(uuid).catch(() => null);
        if (itm?.parent?.id === sheet.actor.id) await itm.delete();
      }
    });
  }

  /**
   * 取出物品执行：GM 直接执行，玩家通过 socket 委托 GM。
   */
  async _executeItemTake(campActorId, itemUuid, placementIdx, quantity, place = null) {
    if (game.user.isGM) {
      await LimbusCampSheet._gmExecuteTakeItem({
        campActorId, itemUuid, placementIdx, quantity, place, userId: game.user.id,
        charId: game.user.character?.id ?? null,
      });
    } else {
      const myChar = game.user.character;
      if (!myChar) { ui.notifications.warn("找不到你的角色。"); return; }
      game.socket.emit("system.limbusCompany_FVTT", {
        type: "campTakeItem",
        campActorId, itemUuid, placementIdx, quantity, place,
        userId: game.user.id,
        charId: myChar.id,
      });
    }
  }

  /* ─── 配方表：在营地使用 ─────────────────────────────────────────── */

  /** 右键配方表图块时的小菜单（背包侧用；仓库侧并进原有菜单） */
  _showRecipeBookMenu(event, item) {
    $(".cg-ctx-menu").remove();
    const menu = $(`<ul class="cg-ctx-menu">
      <li data-action="userecipe"><i class="fas fa-scroll"></i> 添加营地配方</li>
      <li data-action="edit"><i class="fas fa-edit"></i> 编辑 / 查看</li>
    </ul>`).css({ top: event.clientY, left: event.clientX });
    $("body").append(menu);
    const close = () => { menu.remove(); $(document).off("click.cgctx", close); };
    setTimeout(() => $(document).on("click.cgctx", close), 10);
    menu.on("click", "li[data-action]", (e) => {
      e.stopPropagation();
      const action = $(e.currentTarget).data("action");
      close();
      if (action === "userecipe") this._useRecipeBook(item);
      else item.sheet?.render(true);
    });
  }

  /**
   * 把配方表里的配方录入**这座**营地（营地不止一座，所以入口只在营地面板内）。
   * 同名配方视为已有，不重复录入；配方表本身不消耗。
   */
  async _useRecipeBook(book) {
    if (!book || book.type !== "recipebook") return;
    const recipes = book.system.recipes ?? [];
    if (!recipes.length) return void ui.notifications.warn(`「${book.name}」里还没有配方。`);

    const camp = this.actor;
    const have = new Set((camp.system.recipes ?? []).map(r => (r.name ?? "").trim()));
    const add  = recipes
      .filter(r => !have.has((r.name ?? "").trim()))
      .map(r => ({ ...foundry.utils.deepClone(r), id: foundry.utils.randomID() }));

    if (!add.length) {
      return void ui.notifications.info(`营地「${camp.name}」已经有这张表上的全部配方了。`);
    }

    const payload = { "system.recipes": [...(camp.system.recipes ?? []), ...add] };
    if (camp.canUserModify(game.user, "update")) await camp.update(payload);
    else game.socket.emit("system.limbusCompany_FVTT",
      { type: "gmDocUpdate", uuid: camp.uuid, data: payload });

    ui.notifications.info(`已向营地「${camp.name}」录入 ${add.length} 条配方，配方表已用尽。`);
    ChatMessage.create({
      content: `<p>在营地「${camp.name}」翻开了《${book.name}》，`
             + `录入了 ${add.length} 条新配方：${add.map(r => r.name).join("、")}。</p>`,
    });

    // 用过即销毁：若它就摆在本营地仓库里，先把摆放记录摘掉再删物品
    const bookUuid = book.uuid;
    const shelf    = camp.system.warehouseContents ?? [];
    if (shelf.some(p => p.uuid === bookUuid)) {
      const rest = { "system.warehouseContents": shelf.filter(p => p.uuid !== bookUuid) };
      if (camp.canUserModify(game.user, "update")) await camp.update(rest);
      else game.socket.emit("system.limbusCompany_FVTT",
        { type: "gmDocUpdate", uuid: camp.uuid, data: rest });
    }
    if (book.canUserModify?.(game.user, "delete") ?? book.isOwner) await book.delete();
    else game.socket.emit("system.limbusCompany_FVTT", { type: "gmDocDelete", uuid: bookUuid });

    this.render(false);
  }

  /* ─── 配方操作 ─────────────────────────────────────────────────────── */

  async _onAddRecipe() {
    const recipes = foundry.utils.deepClone(this.actor.system.recipes ?? []);
    recipes.push({
      id: foundry.utils.randomID(), name: "新配方", hidden: false,
      ingredients: [], outputName: "", outputImg: "icons/svg/item-bag.svg",
      outputQuantity: 1, outputItemData: null,
    });
    await this.actor.update({ "system.recipes": recipes });
  }

  async _onDeleteRecipe(event) {
    event.stopPropagation();
    const recipeId = event.currentTarget.dataset.recipeId;
    await this.actor.update({
      "system.recipes": (this.actor.system.recipes ?? []).filter(r => r.id !== recipeId),
    });
  }

  async _onToggleRecipeHidden(event) {
    event.stopPropagation();
    const recipeId = event.currentTarget.dataset.recipeId;
    await this.actor.update({
      "system.recipes": (this.actor.system.recipes ?? []).map(r =>
        r.id === recipeId ? { ...r, hidden: !r.hidden } : r),
    });
  }

  /* ─── 配方编辑 Dialog ─────────────────────────────────────────────── */

  async _onEditRecipe(event) {
    event.stopPropagation();
    const recipeId = event.currentTarget.dataset.recipeId;
    const recipe   = (this.actor.system.recipes ?? []).find(r => r.id === recipeId);
    if (!recipe) return;
    const campActor = this.actor;
    // 编辑界面与配方表物品共用（helpers/recipe-editor.mjs）
    openRecipeEditor(foundry.utils.deepClone(recipe), async (r) => {
      await campActor.update({
        "system.recipes": (campActor.system.recipes ?? []).map(x => x.id === r.id ? r : x),
      });
    });
  }

  /* ─── 制作 ─────────────────────────────────────────────────────────── */

  /**
   * 点【制作】：先问产出放哪儿，再在按钮内部走一条**只有自己看得见**的进度条，
   * 进度条走满才真正制作（发聊天卡 + 生成物品）。
   * 进度条纯本地：不写文档、不发 socket，所以别人的界面不会动。
   */
  async _onCraft(event) {
    const btn      = event.currentTarget;
    const recipeId = btn.dataset.recipeId;
    if (this._pendingCraftIds.has(recipeId)) return;

    const dest = await this._askCraftDestination();
    if (!dest) return;                       // 取消

    // 乐观锁：本地立刻锁住这条配方，防止重复点击
    this._pendingCraftIds.add(recipeId);
    const ok = await this._runCraftProgress(btn);
    if (!ok) {                               // 进度条中途被打断（面板重渲染/关闭）
      this._pendingCraftIds.delete(recipeId);
      return;
    }
    this.render(false);

    const charId = this._craftCharId();
    if (dest === "bag" && !charId) {
      this._pendingCraftIds.delete(recipeId);
      return void ui.notifications.warn("没有主控角色，无法放进背包。");
    }

    if (game.user.isGM) {
      try {
        await LimbusCampSheet._gmExecuteCraft({
          campActorId: this.actor.id, recipeId, userId: game.user.id, dest, charId,
        });
      } finally {
        // GM 侧：制作完成（成功或失败）后立即解锁
        this._pendingCraftIds.delete(recipeId);
        this.render(false);
      }
    } else {
      game.socket.emit("system.limbusCompany_FVTT", {
        type: "campCraft", campActorId: this.actor.id, recipeId, userId: game.user.id, dest, charId,
      });
      // 玩家侧：1 秒超时保底解锁（正常情况下服务端同步会更新按钮状态）
      setTimeout(() => {
        if (this._pendingCraftIds.delete(recipeId)) this.render(false);
      }, 1000);
    }
  }

  /** 当前用户用来收物品的角色 */
  _craftCharId() {
    const c = game.user.character
      ?? game.actors.find(a => a.type === "character" && a.isOwner);
    return c?.id ?? "";
  }

  /** 产出去向选择 → "camp" | "bag" | null（取消） */
  async _askCraftDestination() {
    const hasChar = !!this._craftCharId();
    return new Promise((resolve) => {
      new Dialog({
        title: "制作",
        content: `<div class="limbuscompany" style="padding:4px 2px">
            <p style="margin:0 0 6px">做好的东西放到哪儿？</p>
          </div>`,
        buttons: {
          camp: { label: "营地仓库", callback: () => resolve("camp") },
          bag:  { label: hasChar ? "角色背包" : "角色背包（无主控角色）",
                  callback: () => resolve(hasChar ? "bag" : null) },
        },
        default: "camp",
        close: () => resolve(null),
      }).render(true);
    });
  }

  /**
   * 按钮内部的本地进度条。用 CSS 变量 --craft-p 驱动一层伪元素宽度。
   * @returns {Promise<boolean>} 走满 = true；中途按钮从 DOM 消失 = false
   */
  _runCraftProgress(btn, duration = 1600) {
    return new Promise((resolve) => {
      const $btn = $(btn).addClass("crafting");
      const t0   = performance.now();
      const tick = () => {
        if (!document.body.contains(btn)) return resolve(false);
        const p = Math.min(1, (performance.now() - t0) / duration);
        $btn.css("--craft-p", `${(p * 100).toFixed(1)}%`);
        if (p < 1) return requestAnimationFrame(tick);
        $btn.removeClass("crafting").css("--craft-p", "");
        resolve(true);
      };
      requestAnimationFrame(tick);
    });
  }

  /* ─── 静态：GM 端执行制作 ────────────────────────────────────────────── */

  static async _gmExecuteCraft({ campActorId, recipeId, userId, dest = "camp", charId = "" }) {
    const campActor = game.actors.get(campActorId);
    const recipe    = (campActor?.system?.recipes ?? []).find(r => r.id === recipeId);
    if (!campActor || !recipe) return;
    _CRAFTING.add(campActorId);
    try {

    // ── 1. 检查原料（网格上的 + 仓库里各容器内部的，与 getData 同一套） ──
    const { items: currentItems, hostOf } = LimbusCampSheet._collectWarehouseStock(campActor);
    const ingDetails   = (recipe.ingredients ?? []).map(ing => {
      const matches = currentItems.filter(i => i.name === ing.name);
      const hasInfinite = matches.some(i => i.system?.infinite);
      const available = hasInfinite
        ? ing.quantity
        : matches.reduce((s, i) => {
            const qty = i.system?.quantity ?? 1;
            return s + (i.system?.reusable ? Math.max(qty, 1) : qty);
          }, 0);
      return { ...ing, available, sufficient: available >= ing.quantity };
    });

    if (!ingDetails.every(d => d.sufficient) || ingDetails.length === 0 || !recipe.outputItemData) {
      ui.notifications.warn("原料不足或配方未配置产出，无法制作。");
      return;
    }

    // ── 2. 计算要删除/更新的物品 ────────────────────────────────────
    const idsToDelete = [];
    const bulkUpdates = [];

    for (const ing of (recipe.ingredients ?? [])) {
      const ingItems = currentItems.filter(i => i.name === ing.name);
      // 无限耐久：仓库中存在即满足，完全不消耗数量
      if (ingItems.some(i => i.system?.infinite)) continue;

      let remaining = ing.quantity;
      for (const item of ingItems) {
        if (remaining <= 0) break;
        const qty      = item.system?.quantity ?? 1;
        const reusable = item.system?.reusable  ?? false;
        if (qty <= remaining) {
          remaining -= qty;
          if (reusable) {
            // 可复用物品：数量归零保留，与正常使用语义一致
            bulkUpdates.push({ _id: item.id, "system.quantity": 0 });
          } else {
            idsToDelete.push(item.id);
          }
        } else {
          bulkUpdates.push({ _id: item.id, "system.quantity": qty - remaining });
          remaining = 0;
        }
      }
    }

    // ── 3. 执行原料消耗 ──────────────────────────────────────────────
    // 删物品之前先把容器里的占位记录摘掉：留着就成了孤儿格，
    // 箱子里会空出一块点不动的位置（仓库那侧的记录在第 4 步统一处理）
    if (idsToDelete.length) {
      const byHost = new Map();
      for (const id of idsToDelete) {
        const host = hostOf.get(id);
        if (!host) continue;                       // 直接摆在网格上的走仓库那条路
        if (!byHost.has(host.id)) byHost.set(host.id, []);
        byHost.get(host.id).push(id);
      }
      for (const [hostId, ids] of byHost) {
        const host = campActor.items.get(hostId);
        if (!host) continue;
        const dead = new Set(ids);
        const kept = (host.system?.contents ?? [])
          .filter(c => !dead.has(String(c.uuid ?? "").split(".").pop()));
        await host.update({ "system.contents": kept });
      }
    }
    if (idsToDelete.length)
      await campActor.deleteEmbeddedDocuments("Item", idsToDelete);
    if (bulkUpdates.length)
      await campActor.updateEmbeddedDocuments("Item", bulkUpdates);

    // ── 4. 创建产出物品 ──────────────────────────────────────────────
    const outData = foundry.utils.deepClone(recipe.outputItemData);
    delete outData._id;
    if (outData.system?.quantity !== undefined) outData.system.quantity = recipe.outputQuantity;

    // 产出去向：角色背包 / 营地仓库（背包分支不碰 warehouseContents）
    const toBagActor = dest === "bag" ? game.actors.get(charId) : null;
    if (dest === "bag" && !toBagActor) {
      ui.notifications.warn("[营地] 找不到目标角色，产出改存营地仓库。");
    }
    if (toBagActor) {
      await LimbusCampSheet._placeCraftOutput(toBagActor, outData, recipe.outputQuantity);
      // 原料记录仍要从仓库摘掉
      const deadIds = new Set(idsToDelete);
      await campActor.update({
        "system.warehouseContents": (campActor.system.warehouseContents ?? [])
          .filter(p => !deadIds.has(p.uuid.split(".").pop())),
      });
      await LimbusCampSheet._sendCraftCard(campActor, recipe, userId, "背包");
      return;
    }

    // 仓库里已经摆着的同名可堆叠物品直接加数量，不再多占一格
    const placedIdsNow = new Set(
      (campActor.system.warehouseContents ?? []).map(p => p.uuid.split(".").pop()));
    const { item: outItem, merged: outMerged } =
      await LimbusCampSheet._placeCraftOutput(campActor, outData, recipe.outputQuantity,
        { onlyIds: placedIdsNow });

    // ── 5. 用预先计算的 idsToDelete 集合过滤 warehouseContents ──────
    // 不依赖 campActor.items.contents 的即时刷新状态（EmbeddedCollection
    // 在 deleteEmbeddedDocuments resolve 时可能仍有短暂缓存延迟），
    // 而是明确排除本次制作中已标记删除的物品 ID。
    const deletedIds  = new Set(idsToDelete);
    const newContents = (campActor.system.warehouseContents ?? []).filter(p =>
      !deletedIds.has(p.uuid.split(".").pop())
    );

    const sys  = campActor.system;
    const cols = sys.warehouseSize?.width  ?? 7;
    const rows = sys.warehouseSize?.height ?? 7;
    const cap  = outData.system?.capacity ?? { w: 1, h: 1 };
    const ow   = Math.max(1, cap.w ?? 1), oh = Math.max(1, cap.h ?? 1);

    const canPlaceStatic = (x, y, w, h, cur) => {
      if (x < 0 || y < 0 || x + w > cols || y + h > rows) return false;
      for (const p of cur) {
        const pw = p.w ?? 1, ph = p.h ?? 1;
        for (let dy = 0; dy < h; dy++)
          for (let dx = 0; dx < w; dx++)
            if (p.x <= x + dx && x + dx < p.x + pw &&
                p.y <= y + dy && y + dy < p.y + ph) return false;
      }
      return true;
    };

    let place = null;
    if (outMerged) {
      // 并进了已有堆叠：只需把消耗掉的原料记录写回去
      await campActor.update({ "system.warehouseContents": newContents });
      await LimbusCampSheet._sendCraftCard(campActor, recipe, userId, "营地仓库");
      return;
    }
    outer: for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        if (canPlaceStatic(x, y, ow, oh, newContents)) { place = { x, y, w: ow, h: oh, rotated: false }; break outer; }
        if (ow !== oh && canPlaceStatic(x, y, oh, ow, newContents)) { place = { x, y, w: oh, h: ow, rotated: true }; break outer; }
      }
    }

    if (place) {
      newContents.push({ uuid: outItem.uuid, ...place });
      await campActor.update({ "system.warehouseContents": newContents });
      await LimbusCampSheet._sendCraftCard(campActor, recipe, userId, "营地仓库");
      return;
    }

    // 仓库摆不下：改放制作者的背包（找不到人才退回悬空物品）
    const fallbackChar = game.actors.get(charId) ?? game.users.get(userId)?.character ?? null;
    await campActor.update({ "system.warehouseContents": newContents });
    if (fallbackChar) {
      const moved = outItem.toObject();
      delete moved._id;
      await campActor.deleteEmbeddedDocuments("Item", [outItem.id]);
      await LimbusCampSheet._placeCraftOutput(fallbackChar, moved, recipe.outputQuantity);
      ui.notifications.info(
        `[营地] 仓库放不下 ${recipe.outputName}，已改放进【${fallbackChar.name}】的背包。`);
      await LimbusCampSheet._sendCraftCard(campActor, recipe, userId, `${fallbackChar.name} 的背包`);
      return;
    }

    ui.notifications.warn(`[营地] 产出 ${recipe.outputName} 无法放入仓库（空间不足），已创建为悬空物品。`);
    await LimbusCampSheet._sendCraftCard(campActor, recipe, userId, "营地仓库");
    } finally {
      // 闸门再多留一会儿：制作触发的那几次重渲染的孤儿清理都排在后面
      setTimeout(() => _CRAFTING.delete(campActorId), 1500);
    }
  }

  /** 制作完成的聊天卡（商人交易卡同款风格） */
  static async _sendCraftCard(campActor, recipe, userId, whereLabel) {
    const triggerUser = game.users.get(userId);
    const triggerChar = triggerUser?.character;
    await ChatMessage.create({
      content: `
        <div class="limbus-merchant-purchase-card">
          <div class="purchase-header">
            <img src="${campActor.img}" class="purchase-merchant-img" alt="${campActor.name}">
            <div class="purchase-title">
              <span class="purchase-name">${triggerChar?.name ?? triggerUser?.name ?? "营地"}</span>
              <span class="purchase-sub">在营地【${campActor.name}】制作，已存入${whereLabel}</span>
            </div>
          </div>
          <div class="ic-gold-divider"></div>
          <div class="purchase-item-row">
            <img src="${recipe.outputImg}" class="purchase-item-icon" alt="${recipe.outputName}">
            <span class="purchase-item-name">${recipe.outputName}${recipe.outputQuantity > 1 ? ` ×${recipe.outputQuantity}` : ""}</span>
          </div>
          <div class="ic-gold-divider"></div>
        </div>`,
      speaker: triggerChar ? ChatMessage.getSpeaker({ actor: triggerChar }) : undefined,
    });
  }

  /**
   * 产出落地：可堆叠的物品并进已有的同名同类物品（数量相加），
   * 不可堆叠的才新建一份。
   * @returns {Promise<{item: Item|null, merged: boolean}>}
   *          merged=true 表示并进了已有物品，调用方不需要再安排摆放位置
   */
  static async _placeCraftOutput(target, outData, qty, { onlyIds = null } = {}) {
    const stackable = outData.system?.stackable ?? true;
    if (stackable) {
      const same = target.items.find(i =>
        i.name === outData.name &&
        i.type === outData.type &&
        (i.system?.stackable ?? true) &&
        (!onlyIds || onlyIds.has(i.id)));
      if (same) {
        const cur = same.system?.quantity ?? 1;
        await same.update({ "system.quantity": cur + qty });
        return { item: same, merged: true };
      }
    }
    const [created] = await target.createEmbeddedDocuments("Item", [outData]);
    return { item: created, merged: false };
  }

  /* ─── 静态：GM 端执行取出物品 ──────────────────────────────────────── */

  static async _gmExecuteTakeItem({ campActorId, itemUuid, placementIdx, quantity, place = null, userId, charId }) {
    const campActor = game.actors.get(campActorId);
    if (!campActor) return;

    const item = await fromUuid(itemUuid).catch(() => null);
    if (!item || item.parent?.id !== campActorId) return;

    const playerChar = game.actors.get(charId) ??
      game.actors.find(a => a.type === "character" &&
        a.ownership?.[userId] >= CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER);
    if (!playerChar) { ui.notifications.warn("[营地] 找不到目标角色，取出失败。"); return; }

    const maxQty = item.system?.quantity ?? 1;
    const qty    = Math.min(maxQty, Math.max(1, quantity));
    const newQty = maxQty - qty;

    // 取出前快照物品数据（delete 后 toObject 仍可用，但提前保存更安全）
    const itemData = item.toObject();

    // 更新仓库 contents：若数量归零则同时移除放置记录并删除物品
    const contents = foundry.utils.deepClone(campActor.system.warehouseContents ?? []);
    if (newQty <= 0) {
      contents.splice(placementIdx, 1);
      await campActor.update({ "system.warehouseContents": contents });
      // 再次确认物品仍属于仓库（防竞态：可能已被并发制作消耗）
      const stillExists = campActor.items.get(item.id);
      if (!stillExists) {
        ui.notifications.warn(`[营地] ${item.name} 已被制作消耗，无法取回。`);
        return;
      }
      await item.delete();
    } else {
      await item.update({ "system.quantity": newQty });
    }

    // 创建物品到玩家角色
    if (itemData.system?.quantity !== undefined) itemData.system.quantity = qty;
    const [newItem] = await playerChar.createEmbeddedDocuments("Item", [itemData]);

    // 容器：把 camp actor 身上的内容物反向迁移到玩家角色（重写 contents uuid）
    if (newItem?.type === "container") {
      await LimbusCampSheet._migrateContainerContents(playerChar, newItem, campActorId);
    }

    // 落点：拖到哪格就摆哪格。新物品是新 id，不写 bagLayout 的话
    // packBagGrid 只能自动补位——那正是"放哪儿它都自己找地方"的原因。
    // 放不下（越界 / 压住别人）就不写，让自动补位兜底。
    if (newItem && place) {
      const cap  = newItem.system?.capacity ?? {};
      const rot  = !!place.rotated;
      const w    = Math.max(1, rot ? (cap.h ?? 1) : (cap.w ?? 1));
      const h    = Math.max(1, rot ? (cap.w ?? 1) : (cap.h ?? 1));
      const grid = packBagGrid(getBagItems(playerChar), BAG_COLS, BAG_ROWS,
        playerChar.system.bagLayout ?? []);
      const others = (grid.tiles ?? [])
        .filter(t => t.id !== newItem.id)
        .map(t => ({ x: t.x, y: t.y, w: t.w, h: t.h }));
      const x = Math.max(0, place.x ?? 0), y = Math.max(0, place.y ?? 0);
      if (canPlace(others, x, y, w, h, BAG_COLS, Math.max(BAG_ROWS, grid.rows ?? BAG_ROWS))) {
        const layout = foundry.utils.deepClone(playerChar.system.bagLayout ?? []);
        const hit = layout.find(e => e.itemId === newItem.id);
        if (hit) { hit.x = x; hit.y = y; hit.rotated = rot; }
        else layout.push({ itemId: newItem.id, x, y, rotated: rot });
        await playerChar.update({ "system.bagLayout": layout });
      }
    }

    ui.notifications.info(`${item.name} ×${qty} 已移至 ${playerChar.name} 的背包。`);
  }

  /* ─── 静态：GM 端执行玩家拖入物品 ─────────────────────────────────── */

  static async _gmExecuteDropItem({ campActorId, itemUuid, sourceActorId, itemData, targetX, targetY, rotated = false }) {
    const campActor = game.actors.get(campActorId);
    if (!campActor) return;

    const sys  = campActor.system;
    const cols = sys.warehouseSize?.width  ?? 7;
    const rows = sys.warehouseSize?.height ?? 7;
    const cur  = foundry.utils.deepClone(sys.warehouseContents ?? []);

    // 碰撞检测（内联静态版）
    const canPlace = (x, y, w, h) => {
      if (x < 0 || y < 0 || x + w > cols || y + h > rows) return false;
      for (const p of cur) {
        const pw = p.w ?? 1, ph = p.h ?? 1;
        for (let dy = 0; dy < h; dy++)
          for (let dx = 0; dx < w; dx++)
            if (p.x <= x + dx && x + dx < p.x + pw &&
                p.y <= y + dy && y + dy < p.y + ph) return false;
      }
      return true;
    };

    const data = foundry.utils.deepClone(itemData);
    delete data._id;
    const cap = data.system?.capacity ?? { w: 1, h: 1 };
    // 旋转态由拖动侧传来，这里照着摆——否则玩家拖进来的物品会转回原朝向
    const w = Math.max(1, rotated ? (cap.h ?? 1) : (cap.w ?? 1));
    const h = Math.max(1, rotated ? (cap.w ?? 1) : (cap.h ?? 1));

    // 优先放目标格，否则自动寻位
    let place = canPlace(targetX, targetY, w, h)
      ? { x: targetX, y: targetY, w, h, rotated }
      : null;
    if (!place) {
      outer: for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          if (canPlace(x, y, w, h)) { place = { x, y, w, h, rotated: false }; break outer; }
          if (w !== h && canPlace(x, y, h, w)) { place = { x, y, w: h, h: w, rotated: true }; break outer; }
        }
      }
    }
    if (!place) { ui.notifications.warn("仓库空间不足，无法存入。"); return; }

    // 在仓库创建物品
    const [newItem] = await campActor.createEmbeddedDocuments("Item", [data]);

    // 容器：把角色身上的内容物一并迁移到 camp actor（重写 contents uuid）
    if (newItem.type === "container") {
      await LimbusCampSheet._migrateContainerContents(campActor, newItem, sourceActorId);
    }

    cur.push({ uuid: newItem.uuid, x: place.x, y: place.y, w: place.w, h: place.h, rotated: place.rotated });
    await campActor.update({ "system.warehouseContents": cur });

    // 从源角色删除原物品
    const srcItem = await fromUuid(itemUuid).catch(() => null);
    if (srcItem && srcItem.parent?.id === sourceActorId) await srcItem.delete();
  }

  /* ─── 静态：GM 端执行玩家移动仓库物品 ──────────────────────────────── */

  static async _gmExecuteMoveItem({ campActorId, placementIdx, nx, ny, rot = false }) {
    const campActor = game.actors.get(campActorId);
    if (!campActor) return;

    const sys      = campActor.system;
    const cols     = sys.warehouseSize?.width  ?? 7;
    const rows     = sys.warehouseSize?.height ?? 7;
    const contents = foundry.utils.deepClone(sys.warehouseContents ?? []);
    const p        = contents[placementIdx];
    if (!p) return;

    // rot：玩家在 GridDnD 拖动中按过 R，落地时宽高对调
    const pw = rot ? (p.h ?? 1) : (p.w ?? 1);
    const ph = rot ? (p.w ?? 1) : (p.h ?? 1);
    if (nx < 0 || ny < 0 || nx + pw > cols || ny + ph > rows) {
      ui.notifications.warn("此位置超出仓库边界。"); return;
    }
    for (let i = 0; i < contents.length; i++) {
      if (i === placementIdx) continue;
      const q = contents[i], qw = q.w ?? 1, qh = q.h ?? 1;
      for (let dy = 0; dy < ph; dy++)
        for (let dx = 0; dx < pw; dx++)
          if (q.x <= nx + dx && nx + dx < q.x + qw &&
              q.y <= ny + dy && ny + dy < q.y + qh) {
            ui.notifications.warn("此位置与其他物品重叠。"); return;
          }
    }
    p.x = nx; p.y = ny;
    if (rot) { p.w = pw; p.h = ph; p.rotated = !p.rotated; }
    await campActor.update({ "system.warehouseContents": contents });
  }

  /* ─── 静态：GM 端执行玩家旋转仓库物品 ──────────────────────────────── */

  static async _gmExecuteRotateItem({ campActorId, placementIdx }) {
    const campActor = game.actors.get(campActorId);
    if (!campActor) return;
    const sys      = campActor.system;
    const cols     = sys.warehouseSize?.width  ?? 7;
    const rows     = sys.warehouseSize?.height ?? 7;
    const contents = foundry.utils.deepClone(sys.warehouseContents ?? []);
    const p        = contents[placementIdx];
    if (!p) return;
    const newW = p.h ?? 1, newH = p.w ?? 1;
    // 碰撞检测
    if (newW < 0 || newH < 0 || p.x + newW > cols || p.y + newH > rows) {
      return; // 超出边界，忽略
    }
    for (let i = 0; i < contents.length; i++) {
      if (i === placementIdx) continue;
      const q = contents[i], qw = q.w ?? 1, qh = q.h ?? 1;
      for (let dy = 0; dy < newH; dy++)
        for (let dx = 0; dx < newW; dx++)
          if (q.x <= p.x + dx && p.x + dx < q.x + qw &&
              q.y <= p.y + dy && p.y + dy < q.y + qh) return; // 重叠，忽略
    }
    p.w = newW; p.h = newH; p.rotated = !(p.rotated ?? false);
    await campActor.update({ "system.warehouseContents": contents });
  }

  /* ─── 静态：GM 端执行存入容器 ─────────────────────────────────────── */

  static async _gmExecuteStoreToContainer({ campActorId, containerItemId, itemUuid, fromWarehouseIdx, sourceActorId }) {
    const campActor = game.actors.get(campActorId);
    const container = campActor?.items.get(containerItemId);
    if (!container || container.type !== "container") return;

    const dragged = await fromUuid(itemUuid).catch(() => null);
    if (!dragged) return;
    // GM 端复核一次存放限制：玩家端已经拦过，但 socket 消息谁都能发，
    // 真正落库的这一步必须自己再判一遍。
    const verdict = canContainerAccept(container, dragged);
    if (!verdict.ok) return void ui.notifications.warn(verdict.reason);
    if (await wouldNest(container, dragged)) {
      return void ui.notifications.warn("不能把容器放进它自己或它内部的容器里。");
    }

    // 自动寻位（容器 gridSize 内首适应，支持旋转）
    const gw       = container.system.gridSize?.width  ?? 3;
    const gh       = container.system.gridSize?.height ?? 3;
    const contents = foundry.utils.deepClone(container.system.contents ?? []);
    const cap      = dragged.system?.capacity ?? { w: 1, h: 1 };
    const iw = Math.max(1, cap.w ?? 1), ih = Math.max(1, cap.h ?? 1);

    // 自动寻位：复用共用算法，**锁定格不可占用**（原来这份手写实现漏了这一条）
    const place = autoPlace(contents, iw, ih, gw, gh, {
      lockedSet: makeLockedSet(container.system.lockedCells ?? []),
    });
    if (!place) { ui.notifications.warn(`【${container.name}】容量空间已满，无法存入。`); return; }

    let storedUuid = itemUuid;

    if (fromWarehouseIdx !== null && fromWarehouseIdx !== undefined) {
      // 来自仓库：移除仓库放置记录（物品仍属 camp actor，uuid 不变）
      const wc = foundry.utils.deepClone(campActor.system.warehouseContents ?? []);
      const p  = wc[fromWarehouseIdx];
      if (!p || p.uuid !== itemUuid) return; // 防竞态：索引已变
      wc.splice(fromWarehouseIdx, 1);
      await campActor.update({ "system.warehouseContents": wc });
    } else {
      // 来自角色背包：复制到 camp actor 并删除原物品
      if (!dragged.parent || dragged.parent.id !== sourceActorId) return;
      const data = dragged.toObject();
      delete data._id;
      const [newItem] = await campActor.createEmbeddedDocuments("Item", [data]);
      storedUuid = newItem.uuid;
      await dragged.delete();
    }

    contents.push({ uuid: storedUuid, x: place.x, y: place.y, w: place.w, h: place.h, rotated: place.rotated });
    await container.update({ "system.contents": contents });
  }

  /* ─── 静态：GM 端移除仓库放置记录并删除物品（物品已复制到别处） ────── */

  static async _gmExecuteRemoveFromWarehouse({ campActorId, placementIdx, itemUuid }) {
    const campActor = game.actors.get(campActorId);
    if (!campActor) return;
    const wc = foundry.utils.deepClone(campActor.system.warehouseContents ?? []);
    const p  = wc[placementIdx];
    if (!p || p.uuid !== itemUuid) return; // 防竞态：索引已变
    wc.splice(placementIdx, 1);
    await campActor.update({ "system.warehouseContents": wc });
    const item = await fromUuid(itemUuid).catch(() => null);
    if (item && item.parent?.id === campActorId) await item.delete();
  }

  /* ─── 静态：GM 端把营地容器内物品移回仓库 ──────────────────────────── */

  static async _gmExecuteContainerToWarehouse({ campActorId, containerItemId, placementIdx, itemUuid, targetX, targetY }) {
    const campActor = game.actors.get(campActorId);
    const container = campActor?.items.get(containerItemId);
    if (!container || container.type !== "container") return;

    const contents = foundry.utils.deepClone(container.system.contents ?? []);
    const cp = contents[placementIdx];
    if (!cp || cp.uuid !== itemUuid) return; // 防竞态

    const item = await fromUuid(itemUuid).catch(() => null);
    if (!item || item.parent?.id !== campActorId) return;

    // 仓库寻位（目标格优先，含旋转回退）
    const sys  = campActor.system;
    const cols = sys.warehouseSize?.width  ?? 7;
    const rows = sys.warehouseSize?.height ?? 7;
    const wc   = foundry.utils.deepClone(sys.warehouseContents ?? []);
    const cap  = item.system?.capacity ?? { w: 1, h: 1 };
    const iw = Math.max(1, cap.w ?? 1), ih = Math.max(1, cap.h ?? 1);
    const canPlace = (x, y, w, h) => {
      if (x < 0 || y < 0 || x + w > cols || y + h > rows) return false;
      for (const p of wc) {
        const pw = p.w ?? 1, ph = p.h ?? 1;
        for (let dy = 0; dy < h; dy++)
          for (let dx = 0; dx < w; dx++)
            if (p.x <= x + dx && x + dx < p.x + pw &&
                p.y <= y + dy && y + dy < p.y + ph) return false;
      }
      return true;
    };
    let place = canPlace(targetX ?? 0, targetY ?? 0, iw, ih)
      ? { x: targetX, y: targetY, w: iw, h: ih, rotated: false } : null;
    if (!place) {
      outer: for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          if (canPlace(x, y, iw, ih))              { place = { x, y, w: iw, h: ih, rotated: false }; break outer; }
          if (iw !== ih && canPlace(x, y, ih, iw)) { place = { x, y, w: ih, h: iw, rotated: true  }; break outer; }
        }
      }
    }
    if (!place) { ui.notifications.warn("仓库空间不足，无法移出。"); return; }

    contents.splice(placementIdx, 1);
    await container.update({ "system.contents": contents });
    wc.push({ uuid: itemUuid, x: place.x, y: place.y, w: place.w, h: place.h, rotated: place.rotated });
    await campActor.update({ "system.warehouseContents": wc });
  }

  /* ─── 静态：角色容器存入仓库时，迁移容器内物品到 camp actor ────────── */

  static async _migrateContainerContents(campActor, containerItem, sourceActorId) {
    if (containerItem?.type !== "container") return;
    const contents = foundry.utils.deepClone(containerItem.system.contents ?? []);
    let changed = false;
    for (const p of contents) {
      if (!p?.uuid) continue;
      const src = await fromUuid(p.uuid).catch(() => null);
      // 只迁移仍挂在源角色身上的物品
      if (!src || src.parent?.id !== sourceActorId) continue;
      const data = src.toObject();
      delete data._id;
      const [newItem] = await campActor.createEmbeddedDocuments("Item", [data]);
      p.uuid  = newItem.uuid;
      changed = true;
      await src.delete();
    }
    if (changed) await containerItem.update({ "system.contents": contents });
  }

  /* ─── Socket 消息处理（操作序列化，防竞态） ──────────────────────── */

  static async handleSocketMsg(msg) {
    if (!game.user.isGM) return;
    const campActorId = msg.campActorId;
    if (!campActorId) return;

    // 将操作排入该营地 Actor 的串行队列，避免并发导致竞态
    const prev = LimbusCampSheet._opQueues.get(campActorId) ?? Promise.resolve();
    const next = prev.catch(() => {}).then(async () => {
      if      (msg.type === "campCraft")      await LimbusCampSheet._gmExecuteCraft(msg);
      else if (msg.type === "campTakeItem")   await LimbusCampSheet._gmExecuteTakeItem(msg);
      else if (msg.type === "campDropItem")   await LimbusCampSheet._gmExecuteDropItem(msg);
      else if (msg.type === "campMoveItem")   await LimbusCampSheet._gmExecuteMoveItem(msg);
      else if (msg.type === "campRotateItem") await LimbusCampSheet._gmExecuteRotateItem(msg);
      else if (msg.type === "campStoreToContainer")    await LimbusCampSheet._gmExecuteStoreToContainer(msg);
      else if (msg.type === "campRemoveFromWarehouse") await LimbusCampSheet._gmExecuteRemoveFromWarehouse(msg);
      else if (msg.type === "campContainerToWarehouse") await LimbusCampSheet._gmExecuteContainerToWarehouse(msg);
    }).finally(() => {
      if (LimbusCampSheet._opQueues.get(campActorId) === next)
        LimbusCampSheet._opQueues.delete(campActorId);
    });
    LimbusCampSheet._opQueues.set(campActorId, next);
  }

  /* ─── 工具 ─────────────────────────────────────────────────────────── */

  static _getDragData(event) {
    try { return JSON.parse(event.dataTransfer?.getData("text/plain") ?? "{}"); }
    catch { return null; }
  }
}
