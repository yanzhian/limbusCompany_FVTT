import { BackgroundWizard } from "./background-wizard.mjs";
import { ensureMenuStyles } from "./fullscreen-styles.mjs";

const resolve = uuid => uuid ? fromUuid(uuid).catch(() => null) : null;

// 等级奖励只用于浏览，最后一步仍由原向导发放初始物品。
function previewItems(refs = []) {
  return Promise.all(refs.map(async ref => {
    const item = await resolve(ref.uuid);
    return {
      uuid: ref.uuid,
      name: item?.name || ref.itemData?.name || "未知物品",
      img: item?.img || ref.itemData?.img || "icons/svg/item-bag.svg",
    };
  }));
}

export class FullscreenBackground extends BackgroundWizard {
  static get defaultOptions() {
    return {
      ...super.defaultOptions,
      classes: ["lc-character-menu"],
      template: "systems/limbusCompany_FVTT/templates/apps/fullscreen-background.hbs",
      resizable: false,
      scrollY: [".list", ".panic-column"],
    };
  }

  get id() { return "fullscreen-background-" + this.actor.id; }

  // 两个恐慌槽和搜索共用本次向导的索引，避免每次输入都遍历所有合集。
  _indexes = new Map();
  _gatherAll(type) {
    if (!this._indexes.has(type)) this._indexes.set(type, super._gatherAll(type));
    return this._indexes.get(type);
  }

  async getData(options) {
    await ensureMenuStyles();
    const ctx = await super.getData(options);
    ctx.actorName = this.actor.name;
    ctx.steps = ["选择背景", "分配属性", "选择恐慌", "确认物品"].map((name, i) => ({
      name, number: i + 1, current: this.step === i + 1, future: this.step < i + 1,
    }));
    if (ctx.step === 1) {
      const row = ctx.bgList.find(it => it.uuid === this.selectedBgUuid) ?? ctx.bgList[0];
      this.selectedBgUuid = ctx.selectedBgUuid = row?.uuid ?? "";
      const bg = await resolve(this.selectedBgUuid);
      ctx.canNext = bg?.type === "background";
      if (ctx.canNext) {
        const { subtitle, tags, description, startingItems, levelRewards } = bg.system;
        ctx.profile = {
          ...row, name: bg.name, subtitle, description,
          tags: (tags ?? "").split("/").map(tag => tag.trim()).filter(Boolean),
        };
        const levels = (levelRewards ?? []).filter(reward => reward.items?.length)
          .sort((a, b) => a.level - b.level);
        const [initial, ...groups] = await Promise.all([
          previewItems(startingItems), ...levels.map(reward => previewItems(reward.items)),
        ]);
        ctx.startingItems = initial;
        ctx.levelRewards = levels.map(({ level }, i) => ({ level, items: groups[i] }));
      }
    }
    if (ctx.step === 2) {
      this._initial ??= { ...this.attrs };
      ctx.budget = this.attrBudget;
      this._summary = ctx.attrs.map(({ label, value }) => ({ label, value }));
      for (const attr of ctx.attrs) {
        attr.bars = Array.from({ length: attr.value });
        attr.minus = attr.value > ctx.attrMin;
        attr.plus = attr.value < ctx.attrMax && ctx.remaining > 0;
      }
    }
    if (ctx.step === 3) {
      ctx.columns = ["lowMorale", "panic"].map((slot, i) => ({
        slot, title: i ? "陷入恐慌" : "士气低落", search: this.panicSearch[slot],
        rows: ctx[slot + "List"].map(row => ({ ...row, active: row.uuid === this.panicSelected[slot] })),
      }));
    }
    if (ctx.step === 4) {
      ctx.summary = this._summary;
      const cards = await Promise.all(["lowMorale", "panic"].map(slot => resolve(this.panicSelected[slot])));
      ctx.cards = cards.map(card => ({ name: card?.name, type: card?.type }));
      ctx.canNext = !!ctx.background && ctx.cards.every(card => card?.type === "panic");
    }
    return ctx;
  }

  activateListeners(html) {
    super.activateListeners(html);
    html.find(".exit").on("click", () => this.close());
    html.find("[data-step]").on("click", ev => {
      const step = Number(ev.currentTarget.dataset.step);
      if (step >= this.step) return;
      this._focusState = null;
      this.step = step;
      this.render();
    });
    html.find("select").on("change", ev => {
      this.bgCategoryFilter.clear();
      if (ev.target.value) this.bgCategoryFilter.add(ev.target.value);
      this._focusState = null;
      this.render();
    });
    html.find(".restore").on("click", () => {
      this.attrs = { ...this._initial };
      this.render();
    });
  }

  async _onFinish() {
    if (this._saving || this.step !== 4 || !this.actor.isOwner) return;
    if (this.actor.system.background?.uuid) return ui.notifications.warn("角色已有背景，请重新打开角色卡。");
    this._saving = true;
    const root = this.element.find(".lc-secondary");
    root.prop("inert", true);
    try {
      // 确认页停留期间，GM 可能移走了原卡，避免只写入一半背景。
      const [bg, low, panic] = await Promise.all([
        resolve(this.selectedBgUuid), resolve(this.panicSelected.lowMorale), resolve(this.panicSelected.panic),
      ]);
      if (bg?.type !== "background" || low?.type !== "panic" || panic?.type !== "panic") {
        this._indexes.clear();
        this.render();
        return;
      }
      await super._onFinish();
    } finally {
      root.prop("inert", false);
      this._saving = false;
    }
  }
}
