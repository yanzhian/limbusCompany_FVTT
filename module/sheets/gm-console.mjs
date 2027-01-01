import { Application } from "../helpers/sheet-bases.mjs";
/**
 * gm-console.mjs — GM 控制台
 *
 * 快捷键 M 开启/关闭，仅限 GM 使用。
 * 功能：
 *   - 集体长休（HP / 理智 / AP / 混乱阈值 / 清除 BUFF 可单独勾选）
 *   - 经验分配（统一输入 XP 值分发给选中角色）
 *
 * 角色列表：默认显示所有 character 类型 Actor，支持从角色侧边栏拖入。
 */

export class GMConsole extends Application {

  /* ─── 单例 ────────────────────────────────────────────────────────── */

  static _instance = null;

  static toggle() {
    if (!game.user.isGM) return;
    if (GMConsole._instance?.rendered) {
      GMConsole._instance.close();
    } else {
      GMConsole._instance ??= new GMConsole();
      GMConsole._instance.render(true);
    }
  }

  /* ─── 默认选项 ───────────────────────────────────────────────────── */

  static get defaultOptions() {
    return foundry.utils.mergeObject(super.defaultOptions, {
      id:        "gm-console",
      title:     "GM 控制台",
      template:  "systems/limbusCompany_FVTT/templates/gm-console.hbs",
      width:     Math.min(756, (globalThis.innerWidth || 1024) - 32),
      height:    Math.min(574, (globalThis.innerHeight || 768) - 40),
      resizable: true,
      classes:   ["limbuscompany", "gm-console"],
    });
  }

  /* ─── 实例状态 ───────────────────────────────────────────────────── */

  constructor(...args) {
    super(...args);
    // 默认选中所有 character 角色
    this._selectedIds = new Set(
      game.actors.filter(a => a.type === "character").map(a => a.id)
    );
    // 长休勾选项
    this._lrOpts = { hp: true, sanity: true, ap: true, chaos: true, buffs: true };
    this._busy = false;
    this._xp = "100";
    // 第一次打开时先展示第一组角色。
    this._expanded = null;
    this._search = "";
  }

  /* ─── 数据准备 ───────────────────────────────────────────────────── */

  /** 角色所在文件夹的完整路径名（"外勤组 / 第二小队"），无文件夹则 null */
  static _folderPath(actor) {
    let f = actor.folder;
    if (!f) return null;
    const parts = [];
    let guard = 0;
    while (f && guard++ < 20) { parts.unshift(f.name); f = f.folder; }
    return parts.join(" / ");
  }

  getData() {
    const actors = game.actors.filter(a => a.type === "character")
      .map(a => ({
        id:       a.id,
        name:     a.name,
        img:      a.img,
        selected: this._selectedIds.has(a.id),
        folder:   GMConsole._folderPath(a) ?? "未分类",
      }));

    // 按文件夹分组（未分类永远排最后）
    const byFolder = new Map();
    for (const a of actors) {
      if (!byFolder.has(a.folder)) byFolder.set(a.folder, []);
      byFolder.get(a.folder).push(a);
    }
    const folders = [...byFolder.entries()]
      .sort((x, y) => x[0] === "未分类" ? 1 : y[0] === "未分类" ? -1 : x[0].localeCompare(y[0], "zh"))
      .map(([name, list]) => ({
        name,
        key:       name,
        actors:    list,
        total:     list.length,
        chosen:    list.filter(a => a.selected).length,
        collapsed: !this._expanded?.has(name),
      }));

    if (!this._expanded) {
      this._expanded = new Set();
      if (folders.length) {
        this._expanded.add(folders[0].key);
        folders[0].collapsed = false;
      }
    }
    return {
      actors, folders, xp: this._xp, search: this._search,
      selectedCount: actors.filter(actor => actor.selected).length,
      options: [
        ["hp","体力","恢复至上限"], ["sanity","理智值","归零"], ["ap","行动值","恢复至 3"],
        ["chaos","混乱阈值","重置"], ["buffs","BUFF / 状态","全部清除"],
      ].map(([key,name,effect]) => ({key,name,effect,checked:this._lrOpts[key]})),
    };
  }

  /* ─── 事件绑定 ───────────────────────────────────────────────────── */

  activateListeners(html) {
    super.activateListeners(html);

    const zone = html.find(".gmc-drop-zone")[0];
    const body = zone.closest(".gmc-body");
    const search = body.querySelector(".gmc-search");
    const xp = body.querySelector(".gmc-xp-input");
    const rest = body.querySelector(".gmc-btn-long-rest");
    const give = body.querySelector(".gmc-btn-xp");
    const groups = Array.from(zone.querySelectorAll(".gmc-folder"), el => ({
      el, key:el.dataset.folder, toggle:el.querySelector(".gmc-folder-toggle"),
      list:el.querySelector(".gmc-folder-body"), tiles:Array.from(el.querySelectorAll(".gmc-actor-tile")),
    }));
    const matches = new Set();
    const select = (ids, on) => {
      for (const id of ids) {
        if (on) this._selectedIds.add(id);
        else this._selectedIds.delete(id);
      }
      refresh();
    };
    const updateButtons = () => {
      const count = this._getSelectedActors().length;
      body.querySelector(".gmc-selected-count b").textContent = count;
      rest.disabled = this._busy || !count || !Object.values(this._lrOpts).some(Boolean);
      give.disabled = this._busy || !count || !Number.isSafeInteger(+xp.value) || +xp.value < 1;
      rest.textContent = `执行长休（${count} 人）`;
      give.textContent = `分配经验（${count} 人）`;
    };
    // 原位更新，保留列表位置、搜索输入法和已填写的经验值。
    const refresh = () => {
      const q = this._search.trim().toLowerCase();
      matches.clear();
      for (const {el,key,toggle,list,tiles} of groups) {
        let visible = 0, chosen = 0;
        const groupHit = key.toLowerCase().includes(q);
        for (const tile of tiles) {
          const id = tile.dataset.actorId;
          const active = this._selectedIds.has(id);
          tile.setAttribute("aria-pressed", active);
          tile.hidden = !groupHit && !tile.dataset.name.toLowerCase().includes(q);
          if (tile.hidden) continue;
          visible++;
          if (active) chosen++;
          matches.add(id);
        }
        el.hidden = !visible;
        list.hidden = !q && !this._expanded.has(key);
        toggle.setAttribute("aria-expanded", !list.hidden);
        toggle.disabled = !!q;
        el.querySelector(".gmc-folder-count").textContent = `${chosen} / ${visible}`;
      }
      zone.querySelector(".gm-empty").hidden = !!matches.size;
      const all = body.querySelector(".gmc-select-all");
      all.textContent = q ? "仅选匹配" : "全选";
      all.disabled = !matches.size;
      const hidden = [...this._selectedIds].filter(id => !matches.has(id)).length;
      body.querySelector(".gmc-hint").textContent = q
        ? `匹配 ${matches.size} 人 · 已选中其他 ${hidden} 人` : "从角色目录拖入即可选中";
      updateButtons();
    };
    for (const {el,key,toggle,tiles} of groups) {
      toggle.addEventListener("click", () => {
        if (this._expanded.has(key)) this._expanded.delete(key);
        else this._expanded.add(key);
        refresh();
      });
      for (const btn of el.querySelectorAll(".gmc-folder-btn")) {
        btn.addEventListener("click", () => select(tiles.filter(t => !t.hidden).map(t => t.dataset.actorId),btn.dataset.act === "all"));
      }
    }
    html.find(".gmc-actor-tile").on("click", e => {
      const id = e.currentTarget.dataset.actorId;
      select([id], !this._selectedIds.has(id));
    });
    html.find(".gmc-select-all").on("click", () => {
      this._selectedIds = new Set(matches);
      refresh();
    });
    html.find(".gmc-deselect-all").on("click", () => {
      this._selectedIds.clear();
      refresh();
    });
    search.addEventListener("input", () => {
      this._search = search.value;
      refresh();
    });
    html.find(".gmc-lr-cb").on("change", e => {
      this._lrOpts[e.currentTarget.dataset.key] = e.currentTarget.checked;
      updateButtons();
    });
    xp.addEventListener("input", () => {
      this._xp = xp.value;
      updateButtons();
    });
    html.find("[data-step]").on("click", e => {
      xp.value = Math.max(1, (Number(xp.value) || 0) + Number(e.currentTarget.dataset.step));
      xp.dispatchEvent(new Event("input"));
    });
    const run = async (button, fn) => {
      if (this._busy || button.disabled || !game.user.isGM) return;
      this._busy = true;
      updateButtons();
      button.textContent = "执行中…";
      try { await fn.call(this); }
      catch (error) {
        console.error("limbusCompany_FVTT | 批量操作中断", error);
        ui.notifications.error("操作中断，请核对已处理的角色后再试。");
      } finally {
        this._busy = false;
        refresh();
      }
    };
    rest.addEventListener("click", () => run(rest,this._onLongRest));
    give.addEventListener("click", () => run(give,this._onAddXP));
    xp.addEventListener("keydown", e => {
      if (e.key !== "Enter" || e.isComposing || e.repeat) return;
      e.preventDefault();
      give.click();
    });
    refresh();

    html.find(".gmc-btn-check").on("click", async event => {
      const button = event.currentTarget;
      button.disabled = true;
      try {
        const { showWorldCheck } = await import("./world-check.mjs");
        await showWorldCheck();
      } catch (error) {
        console.error("limbusCompany_FVTT | 升级检查失败", error);
        ui.notifications.error("升级检查失败，请查看控制台。");
      } finally {
        button.disabled = false;
      }
    });

    // ── 批量导入物品（CSV / 表格）─────────────────────────────────
    html.find(".gmc-btn-csv-import").on("click", async () => {
      const { CSVImportDialog } = await import("./csv-import-dialog.mjs");
      CSVImportDialog.open();
    });

    // ── 拖放区域：接收侧边栏角色 ──────────────────────────────────
    zone.addEventListener("dragover", e => { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; });
    zone.addEventListener("drop", async event => {
      const actor = await this._onDropActor(event);
      if (!actor) return;
      this._search = search.value = "";
      this._expanded.add(GMConsole._folderPath(actor) ?? "未分类");
      const tile = [...zone.querySelectorAll(".gmc-actor-tile")].find(el => el.dataset.actorId === actor.id);
      if (!tile) return this.render(false);
      refresh();
      tile.scrollIntoView({ block:"nearest" });
    });
  }

  /* ─── 关闭时清理单例 ─────────────────────────────────────────── */

  async close(options = {}) {
    GMConsole._instance = null;
    return super.close(options);
  }

  /* ─── 集体长休 ───────────────────────────────────────────────────── */

  async _onLongRest() {
    const actors = this._getSelectedActors();
    if (!actors.length) { ui.notifications.warn("没有选中角色。"); return; }

    const o = { ...this._lrOpts };
    let count = 0;

    for (const actor of actors) {
      const sys     = actor.system;
      const updates = {};

      if (o.hp)     updates["system.hp.value"]        = sys.hp.max;
      if (o.sanity) updates["system.sanity.value"]     = 0;
      if (o.ap)     updates["system.ap.value"]         = 3;
      if (o.chaos) {
        updates["system.chaosThresholds"] =
          sys.getDefaultChaosThresholds?.() ??
          [{ percent: 60, triggered: false }, { percent: 30, triggered: false }];
      }
      if (o.buffs)  updates["system.buffs"]            = [];

      if (Object.keys(updates).length) {
        await actor.update(updates);
        count++;
      }
    }

    ui.notifications.info(`已对 ${count} 名角色执行长休。`);
  }

  /* ─── 经验分配 ───────────────────────────────────────────────────── */

  async _onAddXP() {
    const amount = Number(this._xp);
    if (!Number.isSafeInteger(amount) || amount <= 0) { ui.notifications.warn("请输入大于 0 的经验值。"); return; }

    const actors = this._getSelectedActors();
    if (!actors.length) { ui.notifications.warn("没有选中角色。"); return; }

    for (const actor of actors) await actor.addXP(amount);

    ui.notifications.info(`已为 ${actors.length} 名角色分配 ${amount} 点经验。`);
  }

  /* ─── 拖入角色 ───────────────────────────────────────────────────── */

  async _onDropActor(event) {
    event.preventDefault();
    let raw;
    try { raw = JSON.parse(event.dataTransfer.getData("text/plain")); }
    catch { return; }

    if (raw.type !== "Actor") return;

    const actor = (raw.uuid ? await fromUuid(raw.uuid).catch(() => null) : null)
      ?? game.actors.get(raw.id);
    if (!actor || actor.type !== "character") return;

    if (!game.actors.has(actor.id)) return;
    this._selectedIds.add(actor.id);
    return actor;
  }

  /* ─── 私有辅助 ───────────────────────────────────────────────────── */

  _getSelectedActors() {
    return [...this._selectedIds]
      .map(id => game.actors.get(id))
      .filter(a => a?.type === "character");
  }
}
