import { confirmAction, showSystemDialog } from "../helpers/system-dialog.mjs";
import { LimbusFullscreenSheet } from "./fullscreen-character.mjs";
import { LimbusFullscreenLootSheet } from "./fullscreen-loot.mjs";
import { ensureNPCStyles } from "./fullscreen-styles.mjs";
import { newCatalogState } from "./fullscreen-catalog.mjs";
import { skillTypes } from "./fullscreen-data.mjs";
import { disclosed, finalRank, observationRanks } from "../helpers/observation.mjs";
import { isUnit } from "../helpers/actor-types.mjs";
import { isCreature, isRemains, observationState, resetObservation, damagePatch } from "../helpers/npc.mjs";
import { AttributeCheckDialog } from "../helpers/dice.mjs";

function node(tag, text, cls) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (tag === "button") el.type = "button";
  if (text) el.textContent = text;
  return el;
}

// 遮蔽时只生成公开条目。未知格子没有 data-doc、物品名、图标、星芒或筛选入口。
function readOnlyCatalog(el, data) {
  const button = (item, cls, detail = false) => {
    if (!item) return node("button", "", cls);
    if (!disclosed(data.state, item.id) && ["skill", "equipment"].includes(item.type)) {
      const btn = node("button", "???", "unknown-doc");
      btn.dataset.observe = item.id;
      return btn;
    }
    const btn = node("button", "", cls);
    btn.dataset.doc = item.id;
    btn.title = item.name;
    const img = node("img");
    img.src = item.img;
    img.draggable = false;
    btn.append(img);
    if (detail) btn.append(node("b", item.name), node("small", item.system.diceFormula));
    return btn;
  };
  el["inventory-foot"].children[1].hidden = true;
  el["pane-2"].querySelector(".inv-detail").remove();
  el["bag-filter"].remove();
  el["view-mode"].remove();
  const grid = el["bag-grid"];
  for (const cell of data.bagGrid.cells) {
    const div = node("div", "", "cg-cell");
    div.style.gridArea = cell.row + " / " + cell.col;
    grid.append(div);
  }
  for (const tile of data.bagGrid.tiles) {
    const item = data.actor.items.get(tile.id);
    const btn = button(item, "cg-item-tile");
    btn.style.gridArea = [tile.row, tile.col, "span " + tile.h, "span " + tile.w].join(" / ");
    if (btn.dataset.doc) {
      btn.firstElementChild.className = "cg-tile-icon";
      btn.append(node("span", item.name, "cg-tile-name"));
      if (tile.showQty) btn.append(node("span", "×" + tile.quantity, "cg-tile-qty"));
    }
    grid.append(btn);
  }
  el["equipped-count"].textContent = data.gear.length + " / 9";
  for (const slot of data.equipmentGrid) el.equipment.append(button(slot.item, "equip-slot"));
  const board = node("section", "", "observed-skills");
  for (const [type, label] of Object.entries(skillTypes)) {
    const group = node("section");
    group.append(node("h2", label));
    for (const item of data.actor.items.contents)
      if (item.type === "skill" && item.system.type === type) group.append(button(item, "identified", true));
    board.append(group);
  }
  el["pane-3"].replaceChildren(board);
}

export class LimbusFullscreenNPCSheet extends LimbusFullscreenSheet {
  static get defaultOptions() {
    const opts = super.defaultOptions;
    return { ...opts, classes: [...opts.classes, "lc-npc-window"] };
  }

  mirrored = true;
  _gmView = false;
  _loot = null;

  render(force, options = {}) {
    // 正在查看角色时允许救治。只有关闭角色卡再打开才切换面板，重绘不会创建战利品副本。
    if (force && !this.rendered && !this._fullscreenRender && isRemains(this.actor) && !options.npcManage) {
      this._loot ??= new LimbusFullscreenLootSheet(this.actor);
      this._loot.render(true, options);
      return this;
    }
    if (options.npcManage && !game.user.isGM) return this;
    if (force && !this.rendered) {
      this._gmView = !!options.npcManage;
      this.page = isCreature(this.actor) ? 1 : 2;
    }
    this.options.viewPermission = isCreature(this.actor)
      ? CONST.DOCUMENT_OWNERSHIP_LEVELS.NONE
      : CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER;
    return super.render(force, options);
  }

  async _renderFullscreen(force, options) {
    if (!this._watchIds && force) await ensureNPCStyles();
    if (!isCreature(this.actor) && !this.actor.testUserPermission(game.user, "OBSERVER")) {
      if (this.rendered) void this.close();
      return;
    }
    return super._renderFullscreen(force, options);
  }

  async getData() {
    const creature = isCreature(this.actor);
    if (creature && this.page > 3) this.page = 1;
    const data = await super.getData();
    if (!creature) return data;
    const state = observationState(this.actor);
    const complete = state.observation.level >= finalRank;
    Object.assign(data, {
      state,
      npcCreature: true,
      observationComplete: complete,
      observationRank: observationRanks[state.observation.level],
      observing: !complete && !(game.user.isGM && this._gmView),
      fields: data.fields.filter((field) => field.key !== "system.sanity.value"),
      sheetPages: data.sheetPages.slice(0, 3),
    });
    if (!data.observing) return data;
    const hide = (rows) =>
      rows.map((row) =>
        disclosed(state, row.key ?? row.sin) ? row : { ...row, unknown: true, style: "unknown-resist" },
      );
    data.physical = hide(data.physical);
    data.sins = hide(data.sins);
    data.sinResistances = data.sinResistances.filter((row) => disclosed(state, row.sin));
    for (const slot of [...data.gear, ...data.grouped, ...data.egoSkills]) {
      slot.unknown = !!slot.item && !disclosed(state, slot.itemId);
    }
    return data;
  }

  _bindCatalog(root, el) {
    if (!this._fsData.observing) return super._bindCatalog(root, el);
    this._inventoryBox = null;
    this._catalog = newCatalogState();
    readOnlyCatalog(el, this._fsData);
    return () => {};
  }

  _nativeActions(container) {
    super._nativeActions(container);
    if (!game.user.isGM) return;
    const action = (label, fn) => {
      const btn = node("button", label, "kind-switch");
      btn.onclick = fn;
      return btn;
    };
    const creature = isCreature(this.actor);
    container.prepend(
      action(creature ? "切换为普通 NPC" : "切换为非理智生物", () => {
        this.page = creature ? 2 : 1;
        this._gmView = false;
        this._inventoryBox = null;
        this._catalog = newCatalogState();
        return this.actor.setFlag("limbusCompany_FVTT", "npcCreature", !creature);
      }),
    );
    if (!creature) return;
    if (!this._fsData.observationComplete)
      container.append(
        action(this._gmView ? "返回观察视角" : "GM 查看完整资料", () => {
          this._gmView = !this._gmView;
          this.render(false);
        }),
      );
    container.append(
      action("重置观察", async () => {
        if (
          !(await confirmAction({
            title: "重置观察",
            content: "<p>恢复观察等级 Ⅰ，隐藏已揭露的抗性、装备和技能？</p>",
          }))
        )
          return;
        this._gmView = false;
        await resetObservation(this.actor);
      }),
    );
  }

  activateListeners(html) {
    super.activateListeners(html);
    this.element[0].classList.add("lc-npc-window");
    const root = this._fullscreenRoot;
    const data = this._fsData;
    if (!data.npcCreature) return;
    root.classList.add("creature");
    for (const btn of root.querySelectorAll("[data-observe]")) {
      btn.disabled = data.observationComplete;
      btn.title = data.observationComplete
        ? "全部信息已公开"
        : btn.dataset.observe
          ? "感知鉴定 · 揭露此项"
          : "成功时揭露一项信息，观察等级 +1";
      btn.onclick = () => this._observe(btn.dataset.observe || null);
    }
    if (game.user.isGM) {
      const hurt = node("button", "受到伤害", "hurt-button");
      hurt.onclick = () => this._damage();
      root.querySelector(".lc-ap").append(hurt);
      const rows = [...data.physical, ...data.sins];
      root.querySelectorAll(".lc-damage > span,.lc-sins .lc-values > span").forEach((span, i) => {
        span.dataset.resistance = rows[i].key ?? rows[i].sin;
        span.title += " · 记录受伤";
        span.tabIndex = 0;
        span.setAttribute("role", "button");
        span.onclick = () => this._damage(span.dataset.resistance);
      });
    }
  }

  _onAttributeCheck(event) {
    if (event.currentTarget.dataset.attr === "per" && this._fsData.observing) return this._observe();
    return super._onAttributeCheck(event);
  }

  async _observe(target = null) {
    if (this._checking || this._fsData.observationComplete || !isCreature(this.actor)) return;
    if (isRemains(this.actor)) return ui.notifications.warn("体力已归零，请重新打开战利品。");
    const controlled = globalThis.canvas?.tokens?.controlled?.map((t) => t.actor) ?? [];
    const observer = [game.user.character, ...controlled, game.user.isGM && this.actor].find(
      (a) => isUnit(a) && a.isOwner && (game.user.isGM || a.id !== this.actor.id),
    );
    if (!observer) return ui.notifications.warn("请先绑定或选中进行感知鉴定的角色。");
    if (!game.user.isGM && !game.users.some(u => u.isGM && u.active)) return ui.notifications.warn("需要 GM 在线才能记录观察进度。");
    this._checking = true;
    try {
      await AttributeCheckDialog.show(observer, "per", observer.system.attributes.per ?? 0, "感知", {
        actorId: this.actor.id,
        target,
      });
    } finally {
      this._checking = false;
    }
  }

  _damage(selected) {
    const actor = this.actor;
    if (!game.user.isGM || !actor.system.hp.value) return;
    const options = (rows) =>
      '<option value="">无</option>' +
      rows
        .map((r) => {
          const id = r.key ?? r.sin;
          return '<option value="' + id + '"' + (id === selected ? " selected" : "") + ">" + r.label + "</option>";
        })
        .join("");
    showSystemDialog({
      title: "记录受到的伤害",
      content:
        '<div class="form-group"><label>物理类型</label><select name="physical">' +
        options(this._fsData.physical) +
        '</select></div><div class="form-group"><label>罪孽属性</label><select name="sin">' +
        options(this._fsData.sins) +
        '</select></div><div class="form-group"><label>实际扣除体力</label><input name="loss" type="number" min="1" value="1"></div>',
      buttons: {
        cancel: { label: "取消" },
        apply: {
          label: "扣除体力",
          callback: async (html) => {
            const loss = Number(html.find("[name=loss]").val());
            const old = actor.system.hp.value;
            if (!old || !isCreature(actor) || !Number.isSafeInteger(loss) || loss <= 0) return;
            const hp = Math.max(0, old - loss);
            await actor.update(
              damagePatch(actor, hp, html.find("[name=physical]").val(), html.find("[name=sin]").val()),
            );
            await actor.checkAndTriggerChaos(hp, old);
          },
        },
      },
    });
  }
}
