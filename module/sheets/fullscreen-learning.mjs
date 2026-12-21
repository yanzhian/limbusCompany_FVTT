import { LearnPointsDialog } from "./learn-points-dialog.mjs";
import { ensureMenuStyles } from "./fullscreen-styles.mjs";

function card(item, numeral, after = false) {
  const sys = item.system;
  const cfg = CONFIG.LIMBUSCOMPANY;
  return {
    name: item.name, img: item.img, numeral, after,
    category: cfg.CATEGORY_LABELS_ZH?.[sys.category] ?? sys.category,
    sin: cfg.SIN_LABELS_ZH?.[sys.sinType],
    dice: sys.diceFormula, weight: sys.weight, level: sys.level,
    effect: sys.effectDesc, sanity: sys.sanityCost,
  };
}

export class FullscreenLearning extends LearnPointsDialog {
  static get defaultOptions() {
    return {
      ...super.defaultOptions,
      classes: ["lc-character-menu"],
      template: "systems/limbusCompany_FVTT/templates/apps/fullscreen-learning.hbs",
      scrollY: [".list"],
    };
  }

  get id() { return "fullscreen-learning-" + this.actor.id; }

  async getData(options) {
    await ensureMenuStyles();
    const ctx = await super.getData(options);
    ctx.level = this.actor.system.level;
    ctx.only = this._only;
    ctx.last = this._done.at(-1);
    if (ctx.only) ctx.candidates = ctx.candidates.filter(row => row.canUpgrade);
    const row = ctx.candidates.find(row => row.id === this._selected) ?? ctx.candidates[0];
    if (!row) return ctx;
    this._selected = row.id;
    ctx.selected = row;
    const item = this.actor.items.get(row.id);
    ctx.color = CONFIG.LIMBUSCOMPANY.SIN_COLORS?.[item.system.sinType] ?? "#cda169";
    ctx.cards = [card(item, row.numeral)];
    if (row.hasNextData && !row.maxed) {
      // 与原版悬停预览一致，只在临时副本上投影下一阶。
      const next = item.clone({ "system.trainLevel": row.level + 1 }, { keepId: true });
      ctx.cards.push(card(next, row.nextNumeral, true));
      ctx.cost = row.cost;
    }
    if (row.maxed) ctx.reason = "已满阶";
    else if (!row.hasNextData) ctx.reason = "暂无下一阶";
    else if (row.levelLocked) ctx.reason = "需要 Lv." + row.minLevel;
    else if (!row.affordable) ctx.reason = "点数不足";
    return ctx;
  }

  activateListeners(html) {
    super.activateListeners(html);
    html.find(".only").on("change", ev => {
      this._only = ev.currentTarget.checked;
      this.render();
    });
    html.find(".row").on("click", ev => {
      this._selected = ev.currentTarget.dataset.itemId;
      this.render();
    });
    html.find(".learn").on("click", ev => this._onPick(ev));
  }

  async _commit(action) {
    if (this._saving || !this.actor.isOwner) return;
    this._saving = true;
    const root = this.element.find(".lc-secondary");
    root.prop("inert", true);
    try {
      await action();
    } finally {
      root.prop("inert", false);
      this._saving = false;
    }
  }

  _onPick(event) {
    const { itemId, cost, stage } = event.currentTarget.dataset;
    const row = this.actor.getTrainUpgradeCandidates().find(it => it.id === itemId);
    if (!row?.canUpgrade || row.level !== Number(stage) || row.cost !== Number(cost)) {
      ui.notifications.warn("技能或点数已变更，请重新确认。");
      return this.render();
    }
    return this._commit(() => super._onPick(event));
  }

  _onSavePoints(event) {
    const input = this.element.find(".lpd-input")[0];
    if (!game.user.isGM || !input?.reportValidity()) return;
    return this._commit(() => super._onSavePoints(event));
  }
}
