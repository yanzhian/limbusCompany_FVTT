import { ensureItemStyles } from "./fullscreen-styles.mjs";
import { decorateItemButtons } from "./item-buttons.mjs";
import { inventoryMenu } from "./inventory-ui.mjs";
/**
 * item-sheet.mjs — 物品卡界面
 * LimbusItemSheet extends ItemSheet
 *
 * 支持类型：equipment / skill / consumable / material / container
 * 特性：
 *   - 🔒/🔓 编辑锁（runtime状态，不持久化）
 *   - 效果触发编辑器（Activity editor）
 *   - 装备：链接方向切换（黑/白）
 *   - 容器：自定义网格
 */

import { effectOptions } from "../helpers/vfx/lab-library.mjs";
import { bindSkillVfx } from "./skill-vfx.mjs";
import { ClashManager } from "../helpers/clash.mjs";
import { SKILLBOOK_MAX_SLOTS, buildDiceFormula } from "../documents/item.mjs";
import { bindActivityImport, openActivityEditor } from "../activity-editor/host.mjs";
import { linkifyHtml } from "../helpers/linkify.mjs";
import { hideMissingBuffIcons, resolveBuffMeta } from "../helpers/buff-display.mjs";
import { GridDnD } from "../helpers/grid-dnd.mjs";
import { openRecipeEditor, makeBlankRecipe } from "../helpers/recipe-editor.mjs";
import { containerPlacements, canContainerAccept, wouldNest, unequipStoredItem } from "../helpers/container-rules.mjs";
import { buildPlacementGrid, canPlace, autoPlace, makeLockedSet } from "../helpers/grid-layout.mjs";

/** 背景的等级物品不收这三类（背景由向导指定、恐慌卡走 panicSlots、技能走技能书） */
const BG_ITEM_BLOCKED_TYPES = ["background", "panic", "skill"];

/** 训练等级的罗马数字写法（规则书里 默认Ⅲ级 / 精通Ⅳ级 / 强化Ⅴ级） */
export const TRAIN_NUMERALS = { 1: "Ⅰ", 2: "Ⅱ", 3: "Ⅲ", 4: "Ⅳ", 5: "Ⅴ" };

/**
 * 训练等级徽章素材；素材缺失时模板会退回纯文字罗马数字。
 * Ⅰ～Ⅴ 都能取到路径——Ⅰ 目前没有素材，走的就是那条退回分支，
 * 哪天补上 阶段等级1.webp 直接就显示了，不用改代码。
 */
export const trainLevelIcon = (lv) => {
  const n = Math.min(5, Math.max(1, Number(lv) || 3));
  return `systems/limbusCompany_FVTT/assets/icons/Base_icon/阶段等级${n}.webp`;
};

/**
 * 拖动 payload 里随身携带的物品"身份卡"：容器限制判定只看类型/分类/子类型，
 * 悬停预览必须同步出结果（来不及 await fromUuid），所以起拖时就带上。
 */
function _itemMetaOf(itemLike) {
  return {
    type:   itemLike?.type ?? "",
    system: {
      category: itemLike?.system?.category ?? "",
      subtype:  itemLike?.system?.subtype  ?? "",
    },
  };
}

/** 有没有在线 GM 可以代执行写操作（权限不足时的兜底通道） */
const _hasActiveGM = () => game.users?.some(u => u.isGM && u.active) ?? false;

export { resolveBuffMeta };
const ITEM_SIZE = { width: 460, height: 500 };

export class LimbusItemSheet extends ItemSheet {

  /** 当前 sheet 绑定的所有 Title 卡 hover controller（activateListeners 时填充） */
  _titleCardCtrls = [];

  /**
   * 住在场景设施（营地 / 战利品 / 商人）身上的物品，观看门槛降到 NONE。
   *
   * 这些 Actor 对玩家的权限就是「无」——门槛交给距离守卫，写操作走 GM
   * socket 代执行。可**内嵌物品的权限跟着宿主走**，于是仓库里的箱子双击
   * 打不开：DocumentSheet.render 先拿 viewPermission（默认 LIMITED）挡下了。
   * 只放开"看"，能不能改仍由 isEditable 决定（对玩家依旧是否）。
   */
  constructor(...args) {
    super(...args);
    const hostType = this.object?.parent?.type;
    if (["camp", "loot", "merchant"].includes(hostType)) {
      this.options.viewPermission = CONST.DOCUMENT_OWNERSHIP_LEVELS.NONE;
    }
  }

  /* ─── 默认选项 ──────────────────────────────────────────────────────────── */

  static get defaultOptions() {
    return foundry.utils.mergeObject(super.defaultOptions, {
      classes:  ["limbuscompany", "sheet", "item", "lc-item-ui"],
      ...ITEM_SIZE,
      tabs:     [],
      resizable: true,
      // 卡内任意改动都会重渲染，需保留正文滚动位置，否则会回滚置顶
      scrollY:  [".equip-body", ".rewards-scroll", ".background-sheet .item-desc-display"],
    });
  }

  get template() {
    const typeMap = {
      equipment:  "equipment-sheet",
      skill:      "skill-sheet",
      consumable: "consumable-sheet",
      material:   "consumable-sheet",   // 共用一套模板
      container:  "container-sheet",
      skillbook:  "skillbook-sheet",
      recipebook: "recipebook-sheet",
      panic:      "panic-sheet",
      background: "background-sheet",
    };
    const name = typeMap[this.item.type] ?? "equipment-sheet";
    return `systems/limbusCompany_FVTT/templates/item/${name}.hbs`;
  }

  /* ─── 编辑锁 runtime 状态 ──────────────────────────────────────────────── */

  get isLocked() { return this._isLocked ?? true; }
  set isLocked(v) { this._isLocked = v; }

  /* ─── E.G.O 形态（觉醒 / 侵蚀） ─────────────────────────────────────────── */

  /** 当前编辑的是不是 EGO 的【侵蚀】形态 */
  get _editCorrode() {
    return this.item.type === "skill"
      && this.item.system?.type === "ego"
      && this.item.system?.egoForm === "corrode";
  }

  /**
   * 当前正在编辑的"变体"在 system 下的路径前缀（空串 = 顶层那一套）。
   *
   * 技能有两套互斥的多形态机制，都是「同一件物品挂多套数值」：
   *   · E.G.O    → 觉醒 / 侵蚀，前缀 "corrode."
   *   · 基础/守备 → 训练等级 Ⅰ-Ⅴ，前缀 "trainForms.lvN."
   * 未 initialized 的那一阶没有自己的数据，直接编辑顶层，因此前缀为空。
   */
  get _variantPrefix() {
    const it = this.item;
    if (it.type !== "skill") return "";
    const src = it.toObject().system ?? {};
    if (src.type === "ego") return src.egoForm === "corrode" ? "corrode." : "";
    const key = `lv${src.trainLevel ?? 2}`;
    return src.trainForms?.[key]?.initialized ? `trainForms.${key}.` : "";
  }

  /** 激活效果所在的字段名（每个形态各存一套） */
  get _actField() { return `${this._variantPrefix}activities`; }
  get _actPath()  { return `system.${this._actField}`; }
  /** 当前形态的激活效果列表（原始存档值） */
  get _actList() {
    const src = this.item.toObject().system ?? {};
    return foundry.utils.deepClone(
      foundry.utils.getProperty(src, this._actField) ?? []
    );
  }

  /** 右上角 [觉醒/侵蚀] 切换：首次切到侵蚀时用觉醒的数值打底 */
  async _onEgoFormToggle(event) {
    event.preventDefault();
    const sys  = this.item.toObject().system ?? {};
    const next = sys.egoForm === "corrode" ? "awaken" : "corrode";
    const update = { "system.egoForm": next };
    if (next === "corrode" && !sys.corrode?.initialized) {
      Object.assign(update, {
        "system.corrode.initialized": true,
        "system.corrode.category":    sys.category    ?? "slash",
        "system.corrode.baseValue":   sys.baseValue   ?? 0,
        "system.corrode.diceCount":   sys.diceCount   ?? 1,
        "system.corrode.diceFaces":   sys.diceFaces   ?? 4,
        "system.corrode.weight":      sys.weight      ?? 1,
        "system.corrode.sanityCost":  sys.sanityCost  ?? 0,
        "system.corrode.effectDesc":  sys.effectDesc  ?? "",
        "system.corrode.activities":  foundry.utils.deepClone(sys.activities ?? []),
      });
    }
    // 扩散设置一律"落成实值"再切形态：留 null 的话侵蚀会沿用觉醒那一套，
    // 而下拉框显示的就是继承来的值——此时选同一个选项不触发 change，
    // 玩家会以为设过了，实际上还是 null，改觉醒时侵蚀跟着一起变。
    if (next === "corrode") {
      const c = sys.corrode ?? {};
      if (c.spreadMode  === null || c.spreadMode  === undefined) {
        update["system.corrode.spreadMode"]  = sys.spreadMode  ?? "chain";
      }
      if (c.spreadRange === null || c.spreadRange === undefined) {
        update["system.corrode.spreadRange"] = sys.spreadRange ?? 1;
      }
    }
    await this.item.update(update);
  }

  /* ─── 训练等级（基础 / 守备技能）─────────────────────────────────────────── */

  /** 顶层数据代表的那一阶 */
  get _trainBaseLevel() {
    return this.item.toObject().system?.trainBaseLevel ?? 2;
  }

  /** 这张卡上已经写过数据的训练等级，从小到大；顶层那一套算作 baseLevel 一档 */
  get _trainLevels() {
    const src = this.item.toObject().system ?? {};
    const set = new Set([this._trainBaseLevel, src.trainLevel ?? 2]);
    for (let i = 1; i <= 5; i++) {
      if (src.trainForms?.[`lv${i}`]?.initialized) set.add(i);
    }
    return [...set].sort((a, b) => a - b);
  }

  /**
   * 训练等级徽章能不能点。
   *
   * 轮转会真的改写 system.trainLevel（整张卡换一套数值），不是纯展示，
   * 所以锁上时只留给 GM；玩家想切得先解锁，跟卡面其他可编辑项一个规矩。
   */
  get _canToggleTrain() {
    return this.isEditable && (game.user.isGM || !this.isLocked);
  }

  /**
   * 训练等级徽章：
   *   · 左键       —— 在这张卡已有的几阶之间轮转（锁定时仅 GM）
   *   · Shift+左键 —— 解锁时新开一阶（当前阶 +1，最高 Ⅴ），用当前那一套数值打底
   *   · 右键       —— 删掉当前这一阶（见 _onTrainLevelDelete）
   * 新建单独放在 Shift 上：轮转是高频操作，不该顺手就多出一阶数据。
   */
  async _onTrainLevelToggle(event) {
    event.preventDefault();
    const src     = this.item.toObject().system ?? {};
    const levels  = this._trainLevels;
    const cur     = src.trainLevel ?? 2;
    const idx     = levels.indexOf(cur);
    if (!this._canToggleTrain) return;
    const canEdit = this.isEditable && !this.isLocked;

    if (!(event.shiftKey && canEdit && cur < 5)) {
      const next = levels[(idx + 1) % levels.length] ?? cur;
      if (next === cur) return;
      return this.item.update({ "system.trainLevel": next });
    }

    // 新开一阶：拿"当前生效的那一套"打底，这样 Ⅳ 是在 Ⅲ 的基础上改
    const next = cur + 1;
    if (levels.includes(next)) return this.item.update({ "system.trainLevel": next });
    const key  = `lv${next}`;
    const from = src.trainForms?.[`lv${cur}`]?.initialized
      ? src.trainForms[`lv${cur}`] : src;
    const val = (k, dflt) => (from[k] !== null && from[k] !== undefined) ? from[k] : (src[k] ?? dflt);
    // 名称/类型/分类/罪孽/等级/标签跨阶共用，不进这一套
    await this.item.update({
      "system.trainLevel": next,
      [`system.trainForms.${key}.initialized`]:  true,
      [`system.trainForms.${key}.baseValue`]:    val("baseValue", 0),
      [`system.trainForms.${key}.diceCount`]:    val("diceCount", 1),
      [`system.trainForms.${key}.diceFaces`]:    val("diceFaces", 4),
      [`system.trainForms.${key}.negativeDice`]: !!val("negativeDice", false),
      [`system.trainForms.${key}.diceType`]:     val("diceType", "normal"),
      [`system.trainForms.${key}.counterType`]:  val("counterType", "slash"),
      [`system.trainForms.${key}.weight`]:       val("weight", 1),
      [`system.trainForms.${key}.spreadMode`]:   val("spreadMode", "chain"),
      [`system.trainForms.${key}.spreadRange`]:  val("spreadRange", 1),
      [`system.trainForms.${key}.indiscriminate`]: !!val("indiscriminate", false),
      [`system.trainForms.${key}.noEquip`]:      !!val("noEquip", false),
      [`system.trainForms.${key}.coverDefense`]: !!val("coverDefense", false),
      [`system.trainForms.${key}.noClash`]:      !!val("noClash", false),
      [`system.trainForms.${key}.duality`]:      !!val("duality", false),
      [`system.trainForms.${key}.sanityCost`]:   val("sanityCost", 0),
      [`system.trainForms.${key}.stellarCost`]:  val("stellarCost", 1),
      [`system.trainForms.${key}.weaponRestriction`]: val("weaponRestriction", "") || "",
      [`system.trainForms.${key}.effectDesc`]:   val("effectDesc", "") || "",
      [`system.trainForms.${key}.activities`]:
        foundry.utils.deepClone(val("activities", []) ?? []),
    });
  }

  /** 右键徽章：删掉当前这一阶（顶层那一套删不掉） */
  async _onTrainLevelDelete(event) {
    event.preventDefault();
    if (!this.isEditable || this.isLocked) return;
    const src = this.item.toObject().system ?? {};
    const cur = src.trainLevel ?? 2;
    if (!src.trainForms?.[`lv${cur}`]?.initialized) return;   // 顶层那一套
    const ok = await Dialog.confirm({
      title: "删除训练等级",
      content: `<p>删除本卡的 <b>${TRAIN_NUMERALS[cur] ?? cur}</b> 阶数值？顶层（基础）那一套不受影响。</p>`,
    });
    if (!ok) return;
    await this.item.update({
      "system.trainLevel": this._trainBaseLevel,
      [`system.trainForms.lv${cur}.initialized`]: false,
      [`system.trainForms.lv${cur}.activities`]:  [],
      [`system.trainForms.lv${cur}.effectDesc`]:  "",
    });
  }

  /* ─── 数据准备 ──────────────────────────────────────────────────────────── */

  async getData() {
    if (typeof document !== "undefined") {
      await ensureItemStyles().catch(err => console.warn("[limbus] 物品卡样式加载失败", err));
    }
    const context  = await super.getData();
    const item     = this.item;
    const sys      = item.system;
    const cfg      = CONFIG.LIMBUSCOMPANY;

    context.system    = sys;
    context.config    = cfg;
    context.isLocked  = this.isLocked;
    context.isEditable = this.isEditable;

    // ── 稀有度标签（锁定时显示中文名）────────────────────────────────
    context.rarityLabel = (cfg.RARITY_LABELS ?? {})[sys.rarity] ?? "";

    // ── 配方表：配方列表 ─────────────────────────────────────────────
    if (item.type === "recipebook") {
      context.recipes     = sys.recipes ?? [];
      context.recipeCount = (sys.recipes ?? []).length;
    }

    // ── 恐慌卡：类型（士气低落 / 陷入恐慌）──────────────────────────────
    if (item.type === "panic") {
      context.panicTypes = cfg.PANIC_TYPES ?? {};
      context.panicTypeLabel = (cfg.PANIC_TYPES ?? {})[sys.panicType] ?? "未指定类型";
    }

    // ── 技能专用数据 ──────────────────────────────────────────────────────
    if (item.type === "skill") {
      context.vfxExpanded = !!this._vfxExpanded;
      context.vfxOptions = effectOptions;
      context.canEditVfx = this.isEditable && !this.isLocked;
      context.sinColor = cfg.SIN_COLORS?.[sys.sinType] ?? "#5F3E21";
      context.categoryIcon = _getCategoryIcon(sys.category);
      context.isBasic       = sys.type === "basic";
      context.isDefense     = sys.type === "defense";
      context.isEgo         = sys.type === "ego";
      context.isCounterType = sys.type === "defense" &&
        (sys.category === "counter" || sys.category === "clashCounter");

      // EGO 消耗行（罪孽消耗 / 调整抗性两形态共用）
      // 注意：schema 字段名为 sinCost[].sinType 和 egoResistanceAdj[].{sinType,multiplier}
      if (context.isEgo) {
        context.sinCosts      = sys.sinCost ?? [];
        context.egoResChanges = sys.egoResistanceAdj ?? [];
      }

      // 【觉醒】/【侵蚀】：卡面按 system.egoForm 决定编辑/展示哪一套。
      // 注意读的是 _source——持有者恐慌时 prepareDerivedData 会把侵蚀数据投影到
      // 顶层字段上，编辑器必须看原始存档值，否则会把投影结果写回觉醒那一套。
      const src   = item.toObject().system ?? {};
      const corrode = context.isEgo && sys.egoForm === "corrode";
      context.isCorrode    = corrode;
      context.egoFormLabel = corrode ? "侵蚀" : "觉醒";

      // ── 训练等级（基础 / 守备技能；E.G.O 用觉醒/侵蚀，两者不叠加）──────
      const tLv   = src.trainLevel ?? 2;
      const tBase = src.trainBaseLevel ?? 2;
      const tKey  = `lv${tLv}`;
      const tSrc  = (!context.isEgo && src.trainForms?.[tKey]?.initialized)
        ? src.trainForms[tKey] : null;
      context.showTrainLevel = !context.isEgo;
      context.trainLevel     = tLv;
      context.trainNumeral   = TRAIN_NUMERALS[tLv] ?? tLv;
      context.trainIcon      = trainLevelIcon(tLv);
      context.trainLevels    = this._trainLevels;
      context.trainIsBase    = tLv === tBase;
      // 这张卡到底有没有"同名卡"（多阶数值），有才值得显示成可点的轮转徽章
      context.trainMulti     = this._trainLevels.length > 1;
      // 锁定时只有 GM 能切阶；玩家看到的是个不可点的徽章
      context.trainCanToggle = this._canToggleTrain;

      // 表单字段前缀：写进当前形态自己那一套
      //   侵蚀 → system.corrode.*；非基础阶的训练等级 → system.trainForms.lvN.*
      context.fp = corrode ? "system.corrode."
                 : tSrc   ? `system.trainForms.${tKey}.`
                          : "system.";
      // {{editor}} 的 target 只能整串传，模板里拼不出来（没有 concat 助手），
      // 所以这里先拼好。少了它就会退回 system.effectDesc，把高阶的描述写进打底那一阶。
      context.fpDescTarget = `${context.fp}effectDesc`;
      // 侵蚀形态没有自己的 diceType / 三个布尔 / 反击类型（E.G.O 两形态共用这些），
      // 训练等级则每阶各存一份 —— 这两处前缀因此要分开算
      context.fpDice   = corrode ? "system." : context.fp;
      // 分类：训练等级共用顶层，侵蚀形态可以单独改
      context.fpCat    = corrode ? "system.corrode." : "system.";
      const cSrc = corrode ? (src.corrode ?? {}) : (tSrc ?? {});
      const inVariant = corrode || !!tSrc;
      const pick = (k) => (inVariant && cSrc[k] !== null && cSrc[k] !== undefined) ? cSrc[k] : src[k];
      // 当前形态下展示的那一套数值
      context.form = {
        // 分类跨训练等级共用（只有 E.G.O 的侵蚀形态能单独改），因此不走训练等级那一套
        category:   corrode ? pick("category") : src.category,
        weight:     pick("weight"),
        sanityCost: pick("sanityCost"),
        effectDesc: inVariant ? (cSrc.effectDesc ?? "") : (src.effectDesc ?? ""),
        // 【无差别攻击】：侵蚀形态可以单独开（null = 沿用觉醒）
        indiscriminate: !!(pick("indiscriminate") ?? false),
      };
      context.formDiceCount = pick("diceCount") ?? 1;
      context.formDiceFaces = pick("diceFaces") ?? 4;
      context.formBaseValue = pick("baseValue") ?? 0;
      context.formNegDice   = !!(pick("negativeDice") ?? false);

      // 攻击/守备类别选项：使用中文直接标签，避免模板渲染 i18n key 字符串
      const _catZh = cfg.CATEGORY_LABELS_ZH ?? {};
      context.attackCategories = Object.fromEntries(
        Object.keys(cfg.ATTACK_CATEGORIES ?? {}).map(k => [k, _catZh[k] ?? k])
      );
      context.defenseCategories = Object.fromEntries(
        Object.keys(cfg.DEFENSE_CATEGORIES ?? {}).map(k => [k, _catZh[k] ?? k])
      );
      // 罪孽类型：同样使用中文标签
      context.skillSinTypes = cfg.SIN_LABELS_ZH ?? {};

      // 技能骰公式（格式化为大写）——按当前展示的形态生成。
      // 这里是独立于 prepareDerivedData 的一份拼装（要区分觉醒/侵蚀形态），
      // 负面骰的方向必须在这里也照顾到，否则填 20-1D8 会被显示回 1D8+20。
      const _bv = context.formBaseValue;
      context.diceFormulaDisplay = context.formNegDice
        ? `${_bv}-${context.formDiceCount}D${context.formDiceFaces}`
        : `${context.formDiceCount}D${context.formDiceFaces}${_bv > 0 ? `+${_bv}` : ""}`;

      // 攻击容量小方块
      context.weightSquares = Array.from({ length: context.form.weight ?? 0 }, (_, i) => i);

      // 攻击容量 >= 2 时才给扩散方式 / 范围（1 格 = 5ft，半径 N → N×5+2.5 ft）。
      // 基础容量只有 1、靠效果临时增容的技能也可能需要指定方式，因此只要已经
      // 设过非默认值（广域乱射 / 范围 >1），这一栏就一直显示出来可编辑。
      // 扩散方式/范围与其它字段一样分形态：侵蚀填了就用侵蚀的，没填沿用觉醒的
      context.formSpreadMode  = pick("spreadMode")  ?? "chain";
      context.formSpreadRange = pick("spreadRange") ?? 1;
      const spreadSet = context.formSpreadMode === "spray" || context.formSpreadRange > 1;
      // E.G.O 一律显示：两套形态各有各的扩散方式，而侵蚀常常是"容量 1 + 链式"
      // ——只按 weight>=2 || 非默认值 判断的话，一旦把侵蚀设成【链式扩散】(默认值)
      // 这一栏就消失了，再也改不回来。
      context.showSpread      = (context.form.weight ?? 0) >= 2 || spreadSet || context.isEgo;
      context.spreadModeLabel = context.formSpreadMode === "spray" ? "广域乱射" : "链式扩散";
      context.spreadFt        = `${(context.formSpreadRange * 5 + 2.5).toFixed(1)}ft`;

      // 图标边框：与 HUD / 技能槽同一套（罪孽+等级空心框，EGO 为圆环）
      context.skillFrame = ClashManager._skillFrameIcon(item);
    }

    // ── 装备专用数据 ──────────────────────────────────────────────────────
    if (item.type === "equipment") {
      context.isWeapon    = sys.subtype === "weapon";
      // 武器的攻击方式与射程（1 格 = 5ft，沿用容量扩散那套换算口径）
      context.rangeTypeLabel = sys.rangeType === "ranged" ? "远程" : "近战";
      context.rangeFt        = `${((sys.range ?? 1) * 5 + 2.5).toFixed(1)}ft`;
      context.isUpper     = sys.subtype === "upper";
      context.isLower     = sys.subtype === "lower";
      context.isAccessory = sys.subtype === "accessory";
      const subtypeZh = { upper: "上装", lower: "下装", weapon: "武器", accessory: "饰品" };
      context.subtypes    = Object.fromEntries(Object.entries(cfg.EQUIPMENT_SUBTYPES ?? {}).map(([k, v]) => {
        const localized = game.i18n.localize(v);
        return [k, (localized && localized !== v) ? localized : (subtypeZh[k] ?? k)];
      }));
      // 必须传 object 而非 array：Foundry selectOptions 对纯数组会用索引(0/1/2)作为 value，
      // 导致表单提交的是整数字符串而非 "x0.5" 等，无法通过 validResists 校验。
      const _resArr = cfg.RESISTANCE_VALUES ?? ["x0.5", "x1.0", "x2.0"];
      context.resistanceValues = Object.fromEntries(_resArr.map(v => [v, v]));
      context.subtypeLabel = ({ weapon: "武器", upper: "上装", lower: "下装", accessory: "饰品" })[sys.subtype] ?? "装备";

      // 汇总修正行（用于解锁编辑）
      context.modifiers = _parseModifiers(sys);
    }

    // ── 消耗品/材料专用数据 ───────────────────────────────────────────────
    if (item.type === "consumable" || item.type === "material") {
      context.isConsumable = item.type === "consumable";
      context.isMaterial   = item.type === "material";
      context.typeLabel    = item.type === "consumable" ? "消耗品" : "材料";
    }

    // ── 恐慌卡专用数据 ────────────────────────────────────────────────────
    if (item.type === "panic") {
      context.typeLabel = "恐慌";
    }

    // ── 容器专用数据 ──────────────────────────────────────────────────────
    if (item.type === "container") {
      const cols = Math.max(1, Math.min(10, sys.gridSize?.width  ?? 3));
      const rows = Math.max(1, Math.min(10, sys.gridSize?.height ?? 3));
      context.gridCols  = cols;
      context.gridRows  = rows;
      context.gridSizeLabel   = `${cols} × ${rows}`;
      context.containerSearch = this._containerSearch ?? "";
      const { placedItems, allCells } = await this._buildContainerGrid(sys.contents ?? [], cols, rows, sys.lockedCells ?? []);
      context.placedItems    = placedItems;
      context.allCells       = allCells;
      context.containerUsed  = placedItems.length;
      context.containerMax   = cols * rows;
      context.containerAvail = allCells.filter(c => !c.occupied && !c.locked).length;
    }

    // ── 技能书专用数据 ──────────────────────────────────────────────────────
    if (item.type === "skillbook") {
      context.skillSlots = await this._buildSkillBookSlots(sys.skills ?? []);
      context.skillBookMax  = SKILLBOOK_MAX_SLOTS;
      context.skillBookUsed = (sys.skills ?? []).length;
    }

    // ── 背景专用数据 ────────────────────────────────────────────────────────
    if (item.type === "background") {
      context.startingItems = await this._resolveItemRefs(sys.startingItems ?? []);
      context.levelRewards  = await Promise.all(
        (sys.levelRewards ?? []).map(async (lr) => ({
          id:    lr.id,
          level: lr.level,
          items: await this._resolveItemRefs(lr.items ?? []),
        }))
      );
    }

    return context;
  }

  /**
   * 容器数据写入。
   * 容器可能挂在**别人**的 Actor 上（最典型的是营地仓库里的箱子：物品属于营地
   * Actor，玩家对它只有"查看"权限），直接 `item.update()` 会被权限挡下。
   * 统一走 `_safeDocUpdate`：本人有权就直接写，没权就发 socket 请 GM 代执行。
   */
  async _containerUpdate(data) {
    return ClashManager._safeDocUpdate(this.item, data);
  }

  /**
   * 容器卡的实时刷新。
   * 容器格里画的是**别的物品**（按 uuid 引用），那些物品被移走/删除时 Foundry
   * 不会重渲染本卡，于是内容看着还在（其实早没了）。这里监听物品增删改，
   * 只要牵动本容器引用的 uuid 就重画；容器自己没了就直接关卡。
   */
  _registerContainerWatch() {
    if (this._containerWatchIds || this.item.type !== "container") return;
    const refresh = (doc) => {
      if (GridDnD.dragging) return;                 // 拖动中不打断
      const uuids = (this.item.system?.contents ?? []).map(p => p.uuid).filter(Boolean);
      if (!uuids.includes(doc?.uuid)) return;
      this.render(false);
    };
    const selfGone = (doc) => {
      if (doc?.id === this.item.id) this.close();
    };
    this._containerWatchIds = {
      createItem: Hooks.on("createItem", refresh),
      updateItem: Hooks.on("updateItem", refresh),
      deleteItem: Hooks.on("deleteItem", (doc) => { selfGone(doc); refresh(doc); }),
    };
  }

  /* ─── 容器网格构建 ──────────────────────────────────────────────────────── */

  /**
   * 将 contents 放置记录解析为模板所需数据（算法见 helpers/grid-layout.mjs）。
   * @returns {Promise<{ placedItems: Array, allCells: Array }>}
   */
  async _buildContainerGrid(placements, cols, rows, lockedCells = []) {
    const { placedItems, allCells } = await buildPlacementGrid(placements, {
      cols, rows, lockedCells,
      search: this._containerSearch ?? "",
      // 容器内孤儿记录直接忽略（不占格），与既有行为一致
      keepOrphanOccupancy: false,
    });
    return { placedItems, allCells };
  }

  /* ─── 技能书：解析存放的技能 ─────────────────────────────────────────────── */

  /**
   * 将 skillbook.system.skills 引用列表解析为模板所需数据。
   * @returns {Promise<Array>}
   */
  async _buildSkillBookSlots(entries) {
    const slots = [];
    for (let idx = 0; idx < entries.length; idx++) {
      const entry = entries[idx];
      let item = null;
      if (entry?.uuid) {
        item = await fromUuid(entry.uuid).catch(() => null);
      } else if (entry?.itemData) {
        item = { id: null, name: entry.itemData.name ?? "未知技能", img: entry.itemData.img ?? "icons/svg/book.svg", system: entry.itemData.system ?? {} };
      }
      if (!item) continue;
      const cfg = CONFIG.LIMBUSCOMPANY;
      slots.push({
        idx, uuid: entry.uuid ?? "",
        item: { _id: item.id, name: item.name, img: item.img },
        sinColor: cfg?.SIN_COLORS?.[item.system?.sinType] ?? "#5F3E21",
      });
    }
    return slots;
  }

  /**
   * 将通用物品引用条目（{id, uuid, itemData?}）解析为模板所需显示数据。
   * 用于背景物品的"初始物品"/"升级奖励物品"（可存放任意物品类型，含技能书）。
   * @returns {Promise<Array>}
   */
  async _resolveItemRefs(entries) {
    const out = [];
    for (const entry of entries) {
      let item = null;
      if (entry?.uuid) item = await fromUuid(entry.uuid).catch(() => null);
      if (!item && entry?.itemData) {
        item = { id: null, name: entry.itemData.name ?? "未知物品", img: entry.itemData.img ?? "icons/svg/item-bag.svg", type: entry.itemData.type ?? "" };
      }
      if (!item) continue;
      out.push({
        id:   entry.id,
        uuid: entry.uuid ?? "",
        item: { name: item.name, img: item.img, type: item.type },
      });
    }
    return out;
  }

  /**
   * 自动扫描容器，找到第一个可放入的位置。
   * @param {number} w @param {number} h @param {number} [excludeIdx=-1]
   * @returns {{ x:number, y:number, w:number, h:number, rotated:boolean }|null}
   */
  _cgAutoPlace(w, h, excludeIdx = -1) {
    const sys = this.item.system;
    return autoPlace(
      containerPlacements(this.item), w, h,
      sys.gridSize?.width ?? 3, sys.gridSize?.height ?? 3,
      { excludeIdx, lockedSet: makeLockedSet(sys.lockedCells ?? []) }
    );
  }

  /** 同步碰撞检测（使用已持久化的 w/h，同时检查锁定格）。 */
  _cgCanPlace(x, y, w, h, cols, rows, excludeIdx = -1) {
    const sys = this.item.system;
    return canPlace(containerPlacements(this.item), x, y, w, h, cols, rows, {
      excludeIdx, lockedSet: makeLockedSet(sys.lockedCells ?? []),
    });
  }

  /**
   * 容器网格的全部交互绑定。
   *
   * **必须在 `if (!this.isEditable) return;` 之前调用**：容器可能挂在别人的
   * Actor 上（营地仓库里的箱子最典型），玩家对它只有"查看"权限，isEditable
   * 恒为 false——绑定要是排在那道闸门后面，玩家端连拖动、右键菜单都不会挂上，
   * 表现就是"什么都点不动"。真正的权限判定不在这里，而在写入那一步：
   * `_containerUpdate()` 会在权限不足时转交在线 GM 代执行。
   */
  _bindContainerGrid(html) {
    html.find(".cg-cell").on("dragover",  this._onCgCellDragOver.bind(this));
    html.find(".cg-cell").on("dragleave", this._onCgCellDragLeave.bind(this));
    html.find(".cg-cell").on("drop",      this._onCgCellDrop.bind(this));
    html.find(".cg-cell").on("click",     this._onCgCellClick.bind(this));
    html.find(".cg-item-tile").on("dragstart",   this._onCgTileDragStart.bind(this));
    html.find(".cg-item-tile").on("contextmenu", this._onCgTileMenu.bind(this));
    html.find(".cg-item-tile").on("dblclick",    this._onCgTileDblClick.bind(this));
    // pointer 自绘拖放：图块的拖动交给 GridDnD（幽灵块 / 落点预览 / R 旋转），
    // 格子上的原生 drop 监听保留不动——侧边栏、合集包拖进来仍走原生 DnD，
    // GridDnD 松手时也是合成一个原生 drop 事件投给格子，复用同一套转移逻辑。
    const cgRoot = html.find(".cg-wrap")[0];
    if (cgRoot && this.item.type === "container") {
      this._registerContainerWatch();
      GridDnD.register(cgRoot, {
        key:        `container:${this.item.uuid}`,
        cols:       this.item.system.gridSize?.width  ?? 3,
        rows:       this.item.system.gridSize?.height ?? 3,
        // 容器可能挂在营地等"只读"Actor 上：写操作会转交 GM 代执行，
        // 所以只要有在线 GM 就允许拖动，不能拿 isEditable 一票否决
        editable:   () => this.isEditable || _hasActiveGM(),
        placements: () => containerPlacements(this.item),
        lockedSet:  () => makeLockedSet(this.item.system.lockedCells ?? []),
        // 悬停在容器图块上时：这个容器收不收拖着的这件东西
        tileAccepts: (tileEl, payload) => {
          const uuid = tileEl.dataset.itemUuid ?? "";
          const box  = uuid ? fromUuidSync(uuid) : null;
          if (!box || !payload.itemMeta) return true;
          return canContainerAccept(box, payload.itemMeta).ok;
        },
        payloadFor: (tile) => {
          const idx = parseInt(tile.dataset.placementIdx ?? -1);
          const p   = this.item.system.contents?.[idx];
          if (!p) return null;
          const payload = {
            type: "Item",
            x: p.x, y: p.y, w: p.w ?? 1, h: p.h ?? 1,
            placementIdx: idx,
            fromContainer: {
              isWorldContainer: !this.item.parent,
              actorId:          this.item.parent?.id ?? null,
              containerId:      this.item.id,
              placementIdx:     idx,
              offX: 0, offY: 0,
            },
          };
          if (p.uuid)     payload.uuid     = p.uuid;
          if (p.itemData) payload.itemData = p.itemData;
          const doc = p.uuid ? fromUuidSync(p.uuid) : null;
          payload.itemMeta = _itemMetaOf(doc ?? p.itemData);
          return payload;
        },
      });
    }

  }

  /* ─── 事件绑定 ──────────────────────────────────────────────────────────── */

  activateListeners(html) {
    const root = html[0];
    const form = root.matches("form.item-sheet") ? root : root.querySelector("form.item-sheet");
    if (form) {
      decorateItemButtons(form);
      hideMissingBuffIcons(form);
    }
    super.activateListeners(html);

    // 使用原有操作节点，保留 V1 的监听和窗口拖动。标题栏会在 render 钩子里合并。
    html.find('.sheet-lock-icon, .ego-form-toggle, .skill-train-badge[role="button"], .stellar-cost-edit').on("keydown", event => {
      if (!["Enter", " "].includes(event.key) || event.target !== event.currentTarget) return;
      event.preventDefault();
      event.stopPropagation();
      event.currentTarget.click();
    });
    // ── 只读 ─────────────────────────────────────────────────────────────
    html.find(".item-send-chat").on("click", () => this.item.sendToChat?.());
    html.find(".item-use-btn").on("click",    this._onUseItem.bind(this));

    // ── 编辑锁切换 ────────────────────────────────────────────────────────
    // 容器网格：放在只读段里绑定——权限判定交给写入时的 GM 代执行通道
    this._bindContainerGrid(html);

    const lock = html.find(".sheet-lock-icon");
    if (this.isEditable) lock.on("click", this._onToggleLock.bind(this));
    else lock.attr({ "aria-disabled": "true", tabindex: "-1", title: "只读", "aria-label": "只读" });
    html.find(".ego-form-toggle").on("click", this._onEgoFormToggle.bind(this));
    html.find(".skill-train-badge").on("click", this._onTrainLevelToggle.bind(this));
    html.find(".skill-train-badge").on("contextmenu", this._onTrainLevelDelete.bind(this));

    // 攻击容量输入时即时切换扩散设置的显隐（不等重渲染）
    // 扩散设置写哪一套：EGO 在侵蚀形态下写 system.corrode.*，其余写 system.*
    // （不加这一层的话，改侵蚀的扩散方式会把觉醒的也一起改掉）
    const _spreadPath = (key) => `system.${this._variantPrefix}${key}`;
    const _curSpread = (key, dflt) => {
      const src = this.item.toObject().system ?? {};
      const vp  = this._variantPrefix;
      const cv  = vp ? foundry.utils.getProperty(src, `${vp}${key}`) : null;
      return (cv !== null && cv !== undefined) ? cv : (src[key] ?? dflt);
    };

    html.find(".weight-input[name$='weight']").on("input", (ev) => {
      const n = parseInt(ev.currentTarget.value) || 0;
      const set = _curSpread("spreadMode", "chain") === "spray"
               || _curSpread("spreadRange", 1) > 1;
      html.find(".spread-box").toggleClass("on", n >= 2 || set);
    });
    // 扩散方式 / 范围：不走表单提交，直接写回物品（避免与其它提交逻辑互相覆盖）
    // render:false —— 让这次写库不要触发重渲染。
    // 带渲染的话会和物品卡自身的 submitOnChange 重绘撞车：重绘用的是上一次的
    // 快照，选中的值会先被弹回旧值，得再点一次才生效（症状：选链式先跳成乱射）。
    // DOM 这边我们自己同步，值本来就已经是用户选的那个了。
    html.find(".spread-mode-sel").on("change", async (ev) => {
      ev.stopPropagation();
      const v = ev.currentTarget.value === "spray" ? "spray" : "chain";
      ev.currentTarget.value = v;
      await this.item.update({ [_spreadPath("spreadMode")]: v }, { render: false });
    });
    html.find(".spread-range-input").on("input", (ev) => {
      const n = Math.min(6, Math.max(1, parseInt(ev.currentTarget.value) || 1));
      html.find(".spread-ft").text(`${(n * 5 + 2.5).toFixed(1)}ft`);
    });
    html.find(".spread-range-input").on("change", async (ev) => {
      ev.stopPropagation();
      const n = Math.min(6, Math.max(1, parseInt(ev.currentTarget.value) || 1));
      ev.currentTarget.value = n;                      // 空值/越界时回填合法值
      html.find(".spread-ft").text(`${(n * 5 + 2.5).toFixed(1)}ft`);
      await this.item.update({ [_spreadPath("spreadRange")]: n }, { render: false });
    });

    // ── 图标点击：锁定时查看插图，解锁时由 Foundry data-edit 处理 ─────────
    html.find(".item-sheet-icon, .equip-icon-col .skill-slot-img").on("click", (event) => {
      if (!this.isLocked) return;       // 解锁状态：让 data-edit="img" 正常触发
      event.preventDefault();
      event.stopImmediatePropagation();
      const img = this.item.img;
      if (img) new ImagePopout(img, { title: this.item.name }).render(true);
    });

    // 根元素同步锁定 class（供 CSS 选择器使用）
    const app = root.closest(".window-app, .app") ?? this.element?.[0];
    app?.classList.toggle("item-sheet-locked", this.isLocked);

    if (this.item.type === "skill") {
      bindSkillVfx(this, html, ClashManager._vfxCategory(this.item));
    }

    const activityButton = html.find(".activity-edit-toggle");
    activityButton.on("click", this._onActivityToggle.bind(this));
    bindActivityImport(this, activityButton[0]);

    if (!this.isEditable) return;

    if (this.item.type === "consumable") {
      html.find('[name="system.stackable"]').on("input", event => {
        const enabled = event.currentTarget.checked;
        html.find(".stack-limit").prop("hidden", !enabled).find("input").prop("disabled", !enabled);
      });
    }

    // ── 装备子类型：强制同步当前值（避免浏览器回退首项） ───────────────
    if (this.item.type === "equipment") {
      const subtypeSel = html.find("select[name='system.subtype']");
      if (subtypeSel.length) {
        subtypeSel.val(this.item.system.subtype ?? "weapon");
        subtypeSel.on("change", (ev) => { this._debugSubtypeLast = ev.currentTarget.value; });
      }
    }

    // ── 技能各下拉菜单：强制同步当前值（原理同上，防止浏览器回退首项） ──
    if (this.item.type === "skill") {
      const sys = this.item.system;
      const _syncSel = (name, val) => {
        const el = html.find(`select[name='${name}']`);
        if (el.length) el.val(String(val ?? ""));
      };
      _syncSel("system.type",          sys.type           ?? "basic");
      _syncSel("system.category",      sys.category       ?? "slash");
      _syncSel("system.sinType",       sys.sinType        ?? "wrath");
      _syncSel("system.level",         sys.level          ?? 1);
      _syncSel("system.egoDiceRating", sys.egoDiceRating  ?? "");
      _syncSel("system.counterType",   sys.counterType    ?? "slash");
      _syncSel("system.diceType",      sys.diceType       ?? "normal");
    }

    // ── 链接方向箭头 ──────────────────────────────────────────────────────

    // ── 修正行 [+] ────────────────────────────────────────────────────────
    html.find(".modifier-add-btn").on("click", this._onModifierAdd.bind(this));
    html.find(".modifier-remove-btn").on("click", this._onModifierRemove.bind(this));

    // ── EGO 消耗行 ────────────────────────────────────────────────────────
    html.find(".sin-cost-add-btn").on("click", this._onSinCostAdd.bind(this));
    html.find(".sin-cost-remove-btn").on("click", this._onSinCostRemove.bind(this));
    html.find(".res-change-add-btn").on("click", this._onResChangeAdd.bind(this));
    html.find(".res-change-remove-btn").on("click", this._onResChangeRemove.bind(this));

    // ── 星芒数字直接点击修改（解锁状态） ─────────────────────────────────
    html.find(".stellar-cost-edit").on("click", this._onStellarCostEdit.bind(this));

    // ── 容器搜索 ──────────────────────────────────────────────────────────
    html.find(".container-search").on("input", this._onContainerSearch.bind(this));

    // 解锁状态下，空格子显示 pointer 光标（提示可点击锁定）
    if (!this.isLocked && this.item.type === "container") {
      html.find(".cg-wrap").addClass("cg-edit-unlocked");
    }

    // ── 技能书 ───────────────────────────────────────────────────────────
    html.find(".skillbook-dropzone").on("dragover",  this._onSkillBookDragOver.bind(this));
    html.find(".skillbook-dropzone").on("dragleave", this._onSkillBookDragLeave.bind(this));
    html.find(".skillbook-dropzone").on("drop",      this._onSkillBookDrop.bind(this));
    html.find(".skillbook-slot").on("contextmenu",   this._onSkillBookSlotMenu.bind(this));

    // ── 背景 ─────────────────────────────────────────────────────────────
    html.find(".bg-dropzone").on("dragover",  this._onSkillBookDragOver.bind(this));
    html.find(".bg-dropzone").on("dragleave", this._onSkillBookDragLeave.bind(this));
    html.find(".bg-dropzone").on("drop",      this._onBgItemDrop.bind(this));
    html.find(".bg-item-remove").on("click",  this._onBgItemRemove.bind(this));
    html.find(".bg-add-level").on("click",    this._onBgAddLevelReward.bind(this));
    html.find(".bg-level-remove").on("click", this._onBgRemoveLevelReward.bind(this));
    html.find(".bg-level-input").on("change", this._onBgLevelChange.bind(this));
    html.find(".bg-edit-rewards-btn").on("click", this._onToggleLock.bind(this));
    html.find(".skillbook-learn-btn").on("click",    this._onSkillBookLearn.bind(this));

    // ── 配方表 ───────────────────────────────────────────────────────────
    html.find(".rb-toggle-edit").on("click", (ev) => {
      ev.preventDefault();
      this.isLocked = !this.isLocked;
      this.render(false);
    });
    html.find(".rb-add").on("click",    this._onRecipeBookAdd.bind(this));
    html.find(".rb-edit").on("click",   this._onRecipeBookEdit.bind(this));
    html.find(".rb-delete").on("click", this._onRecipeBookDelete.bind(this));

    // ── 物品图块 / 描述文本内 BUFF/物品悬停 chip：统一 Title 卡绑定 ─────────
    this._titleCardCtrls = [];
    this._bindItemTitleCardHover(html, ".cg-item-tile, .skillbook-slot, .bg-item-chip");
    html.find(".desc-buff-chip").each((_i, el) => {
      this._titleCardCtrls.push(attachHoverableTitleCard(el, () => buildBuffTitleCard(el.dataset.buffName)));
    });
    html.find(".desc-item-chip").each((_i, el) => {
      this._titleCardCtrls.push(attachHoverableTitleCard(el, async () => {
        const item = await _findItemByName(el.dataset.itemName);
        return item ? _buildItemTitleCard(item) : null;
      }));
    });
  }


  async _updateObject(event, formData) {
    if (this.item.type === "consumable") {
      const data = formData.system ?? formData;
      const field = key => formData.system ? key : "system." + key;
      const limitKey = field("stackLimit");
      const qtyKey = field("quantity");
      const stackable = data[field("stackable")] ?? this.item.system.stackable;
      if (!stackable) {
        // 关闭再开启可沿用原上限。禁用的数字输入在部分版本中可能仍被提交。
        delete data[limitKey];
      } else if (limitKey in data || qtyKey in data || field("stackable") in data) {
        const raw = limitKey in data
          ? (this.form?.elements?.namedItem?.("system.stackLimit")?.value ?? data[limitKey])
          : this.item.system.stackLimit;
        const limit = raw == null || raw === "" ? null : Number(raw);
        if (limit !== null && (!Number.isSafeInteger(limit) || limit < 1)) {
          ui.notifications.warn("堆叠上限请填写正整数，留空表示不限。");
          return this.render(false);
        }
        if (limit !== null && Number(data[qtyKey] ?? this.item.system.quantity) > limit) {
          ui.notifications.warn("当前数量超过堆叠上限，请先拆分或调整数量。");
          return this.render(false);
        }
        if (limitKey in data) data[limitKey] = limit;
      }
    }

    if (this.item.type === "equipment") {
      const validSubtypes = ["upper", "lower", "weapon", "accessory"];
      const validResists  = ["x0.5", "x1.0", "x2.0"];

      // Foundry 版本差异下，formData 可能是扁平对象或嵌套对象
      const expanded = formData.system ? foundry.utils.deepClone(formData) : foundry.utils.expandObject(formData);
      expanded.system ??= {};

      const flatSubtype = formData["system.subtype"];
      const domSubtype = this.element?.find?.("[name='system.subtype']")?.val?.();
      const nextSubtype = expanded.system.subtype ?? flatSubtype;
      if (!validSubtypes.includes(nextSubtype)) {
        expanded.system.subtype = this.item.system.subtype ?? "weapon";
      } else {
        expanded.system.subtype = nextSubtype;
      }

      // 关键修复：只应用“当前变化字段”，其余抗性沿用当前值，避免未改字段被回写成 x0.5
      const currentRes = this.item.system.resistanceAdj ?? {};
      expanded.system.resistanceAdj ??= {};
      const changedName = event?.target?.name ?? event?.currentTarget?.name ?? null;
      const changedResKey = changedName?.startsWith("system.resistanceAdj.")
        ? changedName.replace("system.resistanceAdj.", "")
        : null;

      for (const key of ["slash", "blunt", "pierce"]) {
        const nextRes = expanded.system.resistanceAdj[key];

        // 单字段变更提交：非当前字段一律继承旧值
        // 注意：用 || 而非 ??，因为 schema 默认值是 ""（空字符串），?? 不会触发回退
        if (changedResKey && key !== changedResKey) {
          expanded.system.resistanceAdj[key] = currentRes[key] || "x1.0";
          continue;
        }

        if (nextRes === undefined || nextRes === "") {
          expanded.system.resistanceAdj[key] = currentRes[key] || "x1.0";
          continue;
        }
        if (!validResists.includes(nextRes)) {
          expanded.system.resistanceAdj[key] = currentRes[key] || "x1.0";
        }
      }

      // 调试：请把这条日志（equipment submit）内容反馈给我定位现场数据
      console.warn("[LimbusItemSheet][equipment submit]", {
        itemId: this.item.id,
        itemName: this.item.name,
        isLocked: this.isLocked,
        subtypeBefore: this.item.system.subtype,
        subtypeAfter: expanded.system?.subtype,
        subtypeFlat: flatSubtype,
        subtypeDOM: domSubtype,
        subtypeLastChanged: this._debugSubtypeLast,
        changedInputName: event?.target?.name ?? event?.currentTarget?.name ?? null,
        resistanceBefore: this.item.system.resistanceAdj,
        resistanceAfter: expanded.system?.resistanceAdj,
      });

      if (formData.system) {
        Object.assign(formData, expanded);
      } else {
        const flattened = foundry.utils.flattenObject(expanded);
        for (const k of Object.keys(formData)) delete formData[k];
        Object.assign(formData, flattened);
      }
    }

    // ── 标签：输入框里是 "标签1/标签2"，数组型字段要先切成数组再写库 ────────
    // 不切的话 ArrayField 会把整串当成一个元素（["标签1/标签2"]），
    // 卡面上就成了一个连在一起的标签。
    {
      const splitTags = (raw) => String(raw)
        .split(/[\/,，;；]/).map(t => t.trim()).filter(Boolean);
      // 该物品的 tags 是不是数组字段：优先看 schema，其次看当前存的值
      let isArr = Array.isArray(this.item.system?.tags);
      try {
        const field = this.item.system?.schema?.getField?.("tags");
        if (field) isArr = field instanceof foundry.data.fields.ArrayField;
      } catch { /* schema 取不到就沿用上面的判断 */ }

      if (isArr) {
        // 扁平 / 嵌套两种提交形态都要处理（同一次提交里可能只出现其中一种）
        if (typeof formData["system.tags"] === "string") {
          formData["system.tags"] = splitTags(formData["system.tags"]);
        }
        if (typeof formData.system?.tags === "string") {
          formData.system.tags = splitTags(formData.system.tags);
        }
      }
    }

    // ── skill：将用户输入的 diceFormula 文本解析为真正的 schema 字段
    if (this.item.type === "skill") {
      // 非顶层形态（侵蚀 / 非基础阶的训练等级）编辑时，骰数写进那一套自己的字段
      const vp       = this._variantPrefix;          // "" | "corrode." | "trainForms.lvN."
      const pre      = `system.${vp}`;
      const _isFlat  = !formData.system;
      const nested   = () => {
        let o = formData.system;
        for (const seg of vp.split(".").filter(Boolean)) o = o?.[seg];
        return o ?? {};
      };
      const rawFml   = _isFlat ? formData[`${pre}diceFormula`] : nested().diceFormula;
      if (rawFml !== undefined) {
        const parsed = _parseDiceFormula(String(rawFml));
        if (parsed) {
          if (_isFlat) {
            formData[`${pre}diceCount`]    = parsed.diceCount;
            formData[`${pre}diceFaces`]    = parsed.diceFaces;
            formData[`${pre}baseValue`]    = parsed.baseValue;
            formData[`${pre}negativeDice`] = parsed.negativeDice;
          } else {
            Object.assign(nested(), {
              diceCount:    parsed.diceCount,
              diceFaces:    parsed.diceFaces,
              baseValue:    parsed.baseValue,
              negativeDice: parsed.negativeDice,
            });
          }
        }
        // 无论解析成功与否都丢弃原始文本（prepareDerivedData 会重新生成）
        if (_isFlat) delete formData[`${pre}diceFormula`];
        else         delete nested().diceFormula;
      }
    }

    return super._updateObject(event, formData);
  }


  /* ─── 关闭时清理 ───────────────────────────────────────────────────────── */

  async close(options = {}) {
    this._forceCloseAllTitleCards();
    for (const [hook, id] of Object.entries(this._containerWatchIds ?? {})) Hooks.off(hook, id);
    this._containerWatchIds = null;
    return super.close(options);
  }

  /* ─── 锁切换 ────────────────────────────────────────────────────────────── */

  async _onToggleLock(event) {
    // 只切换编辑状态，不重复提交表单。
    this.isLocked = !this.isLocked;
    const pos = this.position;
    if (pos && this.element?.[0]?.querySelector(".item-desc-block")) {
      const { width, height } = pos;
      // 只放大未手动调整过的默认窗口。交给 Foundry 限制坐标并保留原生拖拽。
      if (!this.isLocked && width === ITEM_SIZE.width && height === ITEM_SIZE.height) {
        const size = { width: Math.min(536, window.innerWidth), height: Math.min(720, window.innerHeight) };
        this._descriptionSize = { original: { width, height }, ...size };
        this.setPosition(size);
      } else if (this.isLocked && this._descriptionSize) {
        const edit = this._descriptionSize;
        if (width === edit.width && height === edit.height) this.setPosition(edit.original);
        this._descriptionSize = null;
      }
    }
    this.render(false);
  }

  /* ─── 发送聊天框 ────────────────────────────────────────────────────────── */

  async _onSendToChat(event) {
    const item = this.item;
    const sys  = item.system;

    let content = "";
    if (item.type === "skill") {
      const sinColor = CONFIG.LIMBUSCOMPANY.SIN_COLORS?.[sys.sinType] ?? "#5F3E21";
      content = `
        <div class="limbuscompany-card">
          <div class="card-title" style="background:${sinColor}">${item.name}</div>
          <div class="card-body">
            <div><img src="${_getCategoryIcon(sys.category)}" width="16" alt=""> ${(sys.diceFormula ?? "").toUpperCase()}</div>
            <div style="color:var(--text-sub);font-size:.75rem">${ClashManager._itemTags(item).join(" / ")}</div>
            <div style="margin-top:4px">${sys.description ?? sys.effectDesc ?? ""}</div>
          </div>
        </div>`;
    } else if (item.type === "equipment") {
      content = `
        <div class="limbuscompany-card">
          <div class="card-title tc-equip-header">${item.name}</div>
          <div class="card-body">
            <div>${_subtypeLabel(sys.subtype)}　${sys.category ?? ""}</div>
            <div style="margin-top:4px">${sys.description ?? ""}</div>
          </div>
        </div>`;
    } else {
      content = `
        <div class="limbuscompany-card">
          <div class="card-title">${item.name} × ${sys.quantity ?? 1}</div>
          <div class="card-body">${sys.description ?? ""}</div>
        </div>`;
    }

    ChatMessage.create({
      speaker: { alias: game.user.name },
      content,
    });
  }

  /* ─── 使用消耗品（旧路径，保留备用）──────────────────────────────────────── */

  async _onUseItem(event) {
    const item     = this.item;
    const qty      = item.system.quantity ?? 0;
    const reusable = item.system.reusable ?? false;
    if (qty <= 0) { ui.notifications.warn("数量不足。"); return; }

    const newQty = qty - 1;
    await item.update({ "system.quantity": newQty });
    ChatMessage.create({
      content: `<div class="limbuscompany-card"><div class="card-title">${item.name}</div><div class="card-body">使用了 1 个 ${item.name}。</div></div>`,
    });

    // 普通消耗品数量归零时，自动从拥有者背包中移除
    if (newQty <= 0 && !reusable && item.parent) {
      await item.delete();
    }

    // 触发消耗品的效果（Activity 系统在阶段7实现）
  }

  /* ─── Activity 编辑区 ───────────────────────────────────────────────────── */

  _onActivityToggle(event) {
    event.preventDefault();
    const frame = this.item.type === "skill" ? ClashManager._skillFrameIcon(this.item) : "";
    return openActivityEditor(this, frame);
  }

  /* ─── 修正行 ────────────────────────────────────────────────────────────── */

  async _onModifierAdd(event) {
    const mods = foundry.utils.deepClone(this.item.system.modifiers ?? []);
    mods.push({ type: "atk", value: 0 });
    await this.item.update({ "system.modifiers": mods });
  }

  async _onModifierRemove(event) {
    const idx  = parseInt(event.currentTarget.dataset.idx ?? -1);
    const mods = foundry.utils.deepClone(this.item.system.modifiers ?? []);
    if (idx >= 0) { mods.splice(idx, 1); await this.item.update({ "system.modifiers": mods }); }
  }

  /* ─── EGO 罪孽消耗行 ────────────────────────────────────────────────────── */

  async _onSinCostAdd(event) {
    const costs = foundry.utils.deepClone(this.item.system.sinCost ?? []);
    costs.push({ sinType: "wrath", amount: 1 }); // schema 字段名为 sinType
    await this.item.update({ "system.sinCost": costs });
  }

  async _onSinCostRemove(event) {
    const idx   = parseInt(event.currentTarget.dataset.idx ?? -1);
    const costs = foundry.utils.deepClone(this.item.system.sinCost ?? []);
    if (idx >= 0) { costs.splice(idx, 1); await this.item.update({ "system.sinCost": costs }); }
  }

  async _onResChangeAdd(event) {
    // 条目属性为 {sinType, multiplier}
    const changes = foundry.utils.deepClone(this.item.system.egoResistanceAdj ?? []);
    changes.push({ sinType: "wrath", multiplier: "x1.0" });
    await this.item.update({ "system.egoResistanceAdj": changes });
  }

  async _onResChangeRemove(event) {
    const idx     = parseInt(event.currentTarget.dataset.idx ?? -1);
    const changes = foundry.utils.deepClone(this.item.system.egoResistanceAdj ?? []);
    if (idx >= 0) { changes.splice(idx, 1); await this.item.update({ "system.egoResistanceAdj": changes }); }
  }

  /* ─── 星芒费用编辑 ──────────────────────────────────────────────────────── */

  async _onStellarCostEdit(event) {
    const newVal = parseInt(prompt("星芒费用", this.item.system.stellarCost ?? 0));
    if (!isNaN(newVal)) await this.item.update({ "system.stellarCost": Math.max(0, newVal) });
  }

  /* ─── 容器搜索 ──────────────────────────────────────────────────────────── */

  _onContainerSearch(event) {
    this._containerSearch = event.target.value;
    const q = this._containerSearch.toLowerCase();
    this.element.find(".cg-item-tile").each((_, tile) => {
      const name = $(tile).data("item-name") ?? "";
      $(tile).toggle(!q || name.toLowerCase().includes(q));
    });
  }

  /* ─── 容器格：拖入高亮 ──────────────────────────────────────────────────── */

  _onCgCellDragOver(event) {
    event.preventDefault();
    event.originalEvent.dataTransfer.dropEffect = "move";
    $(event.currentTarget).addClass("cg-drag-over");
  }

  _onCgCellDragLeave(event) {
    $(event.currentTarget).removeClass("cg-drag-over");
  }

  /* ─── 容器格：放置 ──────────────────────────────────────────────────────── */

  async _onCgCellDrop(event) {
    event.preventDefault();
    $(event.currentTarget).removeClass("cg-drag-over");

    const cell    = event.currentTarget;
    const targetX = parseInt(cell.dataset.x ?? 0);
    const targetY = parseInt(cell.dataset.y ?? 0);
    const sys     = this.item.system;
    const cols    = sys.gridSize?.width  ?? 3;
    const rows    = sys.gridSize?.height ?? 3;

    let raw;
    try { raw = JSON.parse(event.originalEvent.dataTransfer.getData("text/plain")); }
    catch { return; }

    // ── 容器图块：同容器内部重新定位 ───────────────────────────────────
    if (raw.type === "Item" && raw.fromContainer?.containerId === this.item.id) {
      const { placementIdx: idx, offX = 0, offY = 0 } = raw.fromContainer;
      const contents = foundry.utils.deepClone(sys.contents ?? []);
      const p = contents[idx];
      if (!p) return;
      // GridDnD：拖动中按过 R —— 按旋转后的尺寸落地，抓取偏移随之作废
      const rot = !!raw.rotatePending;
      const pw  = rot ? (p.h ?? 1) : (p.w ?? 1);
      const ph  = rot ? (p.w ?? 1) : (p.h ?? 1);
      const nx  = rot ? targetX : targetX - offX;
      const ny  = rot ? targetY : targetY - offY;
      if (!this._cgCanPlace(nx, ny, pw, ph, cols, rows, idx))
        return void ui.notifications.warn("此位置无法放置（超出边界或与其他物品重叠）");
      p.x = nx; p.y = ny;
      if (rot) { p.w = pw; p.h = ph; p.rotated = !p.rotated; }
      return void await this._containerUpdate({ "system.contents": contents });
    }

    // ── 金库物品拖入（带 itemData，无 UUID）────────────────────────────────
    // 来自世界金库的物品没有有效 UUID，fromDropData 无法解析，需在此提前处理
    if (raw.type === "Item" && raw.itemData && raw.fromContainer
        && raw.fromContainer.containerId !== this.item.id) {
      const itemDataSrc = raw.itemData;
      // 存放限制（类型 AND 分类；容器套容器由类型限制决定）
      const vaultVerdict = canContainerAccept(this.item, itemDataSrc);
      if (!vaultVerdict.ok) return void ui.notifications.warn(vaultVerdict.reason);

      const cap  = itemDataSrc.system?.capacity ?? { w: 1, h: 1 };
      const rot0 = !!raw.rotatePending;                        // GridDnD 的待定旋转
      const w = Math.max(1, (rot0 ? cap.h : cap.w) ?? 1);
      const h = Math.max(1, (rot0 ? cap.w : cap.h) ?? 1);
      // 目标格有效则直接用，否则自动寻找第一个可放入的位置（含旋转尝试）
      const place = this._cgCanPlace(targetX, targetY, w, h, cols, rows)
        ? { x: targetX, y: targetY, w, h, rotated: rot0 }
        : this._cgAutoPlace(w, h);
      if (!place) return void ui.notifications.warn("容器容量空间已满，无法放入。");

      // 从源容器移除占位
      const { containerId: srcId, placementIdx: srcIdx,
              isWorldContainer: srcIsWorld, actorId: srcActorId } = raw.fromContainer;
      if (srcIsWorld) {
        const srcVault = game.items.get(srcId);
        if (srcVault) {
          const sc = foundry.utils.deepClone(srcVault.system.contents ?? []);
          sc.splice(srcIdx, 1);
          await srcVault.update({ "system.contents": sc });
        }
      } else {
        const srcActor2 = srcActorId ? game.actors?.get(srcActorId) : null;
        const srcCont   = srcActor2?.items.get(srcId);
        if (srcCont) {
          const sc = foundry.utils.deepClone(srcCont.system.contents ?? []);
          sc.splice(srcIdx, 1);
          await srcCont.update({ "system.contents": sc });
        }
      }

      // 放入目标容器
      const dstActor  = this.item.parent;
      const contents  = foundry.utils.deepClone(sys.contents ?? []);
      if (dstActor) {
        // 目标是 Actor 内容器：创建嵌入物品，存 UUID
        const newData = foundry.utils.deepClone(itemDataSrc);
        delete newData._id;
        const [newItem] = await dstActor.createEmbeddedDocuments("Item", [newData]);
        contents.push({ uuid: newItem.uuid, x: place.x, y: place.y, w: place.w, h: place.h, rotated: place.rotated });
      } else {
        // 目标也是世界金库：保持 itemData 存储
        contents.push({ uuid: "", itemData: itemDataSrc, x: place.x, y: place.y, w: place.w, h: place.h, rotated: place.rotated });
      }
      return void await this._containerUpdate({ "system.contents": contents });
    }

    // ── 从物品列表或其他容器拖入 ────────────────────────────────────────
    const dropped = await Item.fromDropData(raw).catch(() => null);
    if (!dropped) return;
    if (dropped.uuid === this.item.uuid) return;            // 禁止自引用
    if (dropped.type === "equipment" && sys.contents.some(p => p.uuid === dropped.uuid)) {
      return unequipStoredItem(this.item, dropped);
    }
    // 存放限制（类型 AND 分类）+ 环检测（容器不能装进自己或自己的后代）
    const verdict = canContainerAccept(this.item, dropped);
    if (!verdict.ok) return void ui.notifications.warn(verdict.reason);
    if (await wouldNest(this.item, dropped)) {
      return void ui.notifications.warn("不能把容器放进它自己或它内部的容器里。");
    }

    // 玩家把营地仓库物品拖入营地自身的容器：全程需 GM 权限，走 socket
    if (raw.fromCampWarehouse && !game.user.isGM
        && this.item.parent?.id === raw.fromCampWarehouse.campActorId) {
      game.socket.emit("system.limbusCompany_FVTT", {
        type:             "campStoreToContainer",
        campActorId:      raw.fromCampWarehouse.campActorId,
        containerItemId:  this.item.id,
        itemUuid:         dropped.uuid,
        fromWarehouseIdx: raw.fromCampWarehouse.placementIdx,
        sourceActorId:    null,
        userId:           game.user.id,
      });
      return;
    }

    const cap  = dropped.system?.capacity ?? { w: 1, h: 1 };
    const rot1 = !!raw.rotatePending;                          // GridDnD 的待定旋转
    const w = Math.max(1, (rot1 ? cap.h : cap.w) ?? 1);
    const h = Math.max(1, (rot1 ? cap.w : cap.h) ?? 1);

    // 目标格有效则直接用，否则自动寻找第一个可放入的位置（含旋转尝试）
    const place = this._cgCanPlace(targetX, targetY, w, h, cols, rows)
      ? { x: targetX, y: targetY, w, h, rotated: rot1 }
      : this._cgAutoPlace(w, h);
    if (!place) return void ui.notifications.warn("容器容量空间已满，无法放入。");

    const containerActor = this.item.parent;
    const sourceActor    = dropped.parent;
    let storedUuid       = dropped.uuid;
    let storedItemData   = null;

    // 跨 Actor 拖入：将物品转移到容器所属 Actor，删除源物品
    if (containerActor && sourceActor && sourceActor.id !== containerActor.id) {
      const itemData = dropped.toObject();
      const [newItem] = await containerActor.createEmbeddedDocuments("Item", [itemData]);
      storedUuid = newItem.uuid;
      if (raw.fromCampWarehouse) {
        // 来自营地仓库：camp 侧清理（移除放置记录 + 删除物品）需 GM 权限
        const { LimbusCampSheet } = await import("./camp-sheet.mjs");
        const payload = {
          type:         "campRemoveFromWarehouse",
          campActorId:  raw.fromCampWarehouse.campActorId,
          placementIdx: raw.fromCampWarehouse.placementIdx,
          itemUuid:     dropped.uuid,
          userId:       game.user.id,
        };
        if (game.user.isGM) await LimbusCampSheet._gmExecuteRemoveFromWarehouse(payload);
        else game.socket.emit("system.limbusCompany_FVTT", payload);
      } else {
        // 若物品来自另一容器，先从源容器移除
        if (raw.fromContainer) {
          const { containerId, placementIdx } = raw.fromContainer;
          const srcContainer = sourceActor.items.get(containerId);
          if (srcContainer) {
            const srcContents = foundry.utils.deepClone(srcContainer.system.contents ?? []);
            srcContents.splice(placementIdx, 1);
            await srcContainer.update({ "system.contents": srcContents });
          }
        }
        await dropped.delete();
      }
    }
    // 世界金库拖入：容器为世界物品（无 Actor），物品来自某个 Actor → 存储完整数据并删除源物品
    else if (!containerActor && sourceActor) {
      storedItemData = dropped.toObject();
      storedUuid = "";
      // 若物品来自某个 Actor 内的容器，先从源容器移除占位
      if (raw.fromContainer) {
        const { containerId: srcId, placementIdx: srcIdx, actorId: srcActId } = raw.fromContainer;
        const srcActor2 = srcActId ? (game.actors?.get(srcActId) ?? sourceActor) : sourceActor;
        const srcCont = srcActor2?.items.get(srcId);
        if (srcCont) {
          const sc = foundry.utils.deepClone(srcCont.system.contents ?? []);
          sc.splice(srcIdx, 1);
          await srcCont.update({ "system.contents": sc });
        }
      }
      await dropped.delete();
    }
    // 同 Actor 从另一容器图块拖入：先从源容器移除占用，物品不删除
    else if (raw.fromContainer && raw.fromContainer.containerId !== this.item.id) {
      const { containerId, placementIdx } = raw.fromContainer;
      const srcContainer = containerActor?.items.get(containerId)
        ?? sourceActor?.items.get(containerId);
      if (srcContainer) {
        const srcContents = foundry.utils.deepClone(srcContainer.system.contents ?? []);
        srcContents.splice(placementIdx, 1);
        await srcContainer.update({ "system.contents": srcContents });
      }
    }
    // 来自仓库网格：移除仓库占位记录，物品本身留在 campActor 中不删除
    else if (raw.fromCampWarehouse) {
      const { campActorId, placementIdx: srcIdx } = raw.fromCampWarehouse;
      const campActor = game.actors?.get(campActorId);
      if (campActor) {
        const wc = foundry.utils.deepClone(campActor.system.warehouseContents ?? []);
        wc.splice(srcIdx, 1);
        await campActor.update({ "system.warehouseContents": wc });
      }
    }

    const contents = foundry.utils.deepClone(sys.contents ?? []);
    const entry = { uuid: storedUuid, x: place.x, y: place.y, w: place.w, h: place.h, rotated: place.rotated };
    if (storedItemData) entry.itemData = storedItemData;
    contents.push(entry);
    await this._containerUpdate({ "system.contents": contents });
    await unequipStoredItem(this.item, dropped);
  }

  /* ─── 技能书：拖入高亮 ──────────────────────────────────────────────────── */

  _onSkillBookDragOver(event) {
    event.preventDefault();
    event.originalEvent.dataTransfer.dropEffect = "move";
    $(event.currentTarget).addClass("cg-drag-over");
  }

  _onSkillBookDragLeave(event) {
    $(event.currentTarget).removeClass("cg-drag-over");
  }

  /* ─── 技能书：放置（仅接受 skill 类型物品，上限 16） ────────────────────── */

  async _onSkillBookDrop(event) {
    event.preventDefault();
    $(event.currentTarget).removeClass("cg-drag-over");

    const sys     = this.item.system;
    const skills  = foundry.utils.deepClone(sys.skills ?? []);
    if (skills.length >= SKILLBOOK_MAX_SLOTS) {
      return void ui.notifications.warn(`技能书已满（最多 ${SKILLBOOK_MAX_SLOTS} 个技能）`);
    }

    let raw;
    try { raw = JSON.parse(event.originalEvent.dataTransfer.getData("text/plain")); }
    catch { return; }
    if (raw.type !== "Item") return;

    const dropped = await Item.fromDropData(raw).catch(() => null);
    const droppedType = dropped?.type ?? raw.itemData?.type;
    if (droppedType !== "skill") {
      return void ui.notifications.warn("技能书只能存放技能类型的物品。");
    }

    const bookActor   = this.item.parent;
    const sourceActor = dropped?.parent ?? null;

    // 同一角色背包内的技能：仅存引用，不复制不删除
    // 允许同一张技能重复收录——一本书可以放 3 份【鹤斩】（份数即重复条目，
    // 槽位按下标渲染，各占一格）。CSV 的「技能」列同样按份数写入，两边口径一致。
    if (dropped && bookActor && sourceActor && sourceActor.id === bookActor.id) {
      skills.push({ uuid: dropped.uuid, itemData: null });
      return void await this.item.update({ "system.skills": skills });
    }

    // 跨角色拖入：在技能书所属角色处创建嵌入副本，并删除源技能
    if (dropped && bookActor && sourceActor && sourceActor.id !== bookActor.id) {
      const itemData = dropped.toObject();
      const [newItem] = await bookActor.createEmbeddedDocuments("Item", [itemData]);
      skills.push({ uuid: newItem.uuid, itemData: null });
      await dropped.delete();
      return void await this.item.update({ "system.skills": skills });
    }

    // 技能书为世界金库物品（无所属角色）：保留完整数据快照
    if (dropped && !bookActor) {
      const itemData = dropped.toObject();
      skills.push({ uuid: "", itemData });
      if (sourceActor) await dropped.delete();
      return void await this.item.update({ "system.skills": skills });
    }

    // 直接来自世界金库的拖放数据（无法解析为 Document，仅有 itemData）
    if (!dropped && raw.itemData) {
      skills.push({ uuid: "", itemData: raw.itemData });
      return void await this.item.update({ "system.skills": skills });
    }
  }

  /* ─── 技能书：右键菜单（移除引用，不删除原技能） ─────────────────────────── */

  async _onSkillBookSlotMenu(event) {
    event.preventDefault();
    const slot  = $(event.currentTarget);
    const idx   = parseInt(slot.data("idx") ?? -1);
    const iname = slot.data("item-name") ?? "";
    if (idx < 0) return;

    $(".cg-ctx-menu").remove();
    const menu = $(`<ul class="cg-ctx-menu">
      <li data-action="edit"><i class="fas fa-edit"></i> 编辑 / 查看</li>
      <li class="cg-ctx-sep"></li>
      <li data-action="remove" class="cg-ctx-danger"><i class="fas fa-times"></i> 从技能书移除</li>
    </ul>`).css({ top: event.clientY, left: event.clientX });
    $("body").append(menu);

    const close = () => { menu.remove(); $(document).off("click.skbctx"); };
    setTimeout(() => $(document).on("click.skbctx", close), 10);

    menu.on("click", "li[data-action]", async e => {
      e.stopPropagation();
      const action = $(e.currentTarget).data("action");
      close();

      const skills = foundry.utils.deepClone(this.item.system.skills ?? []);
      const entry  = skills[idx];
      if (!entry) return;

      if (action === "edit") {
        if (entry.uuid) {
          const itm = await fromUuid(entry.uuid).catch(() => null);
          itm?.sheet?.render(true);
        } else if (entry.itemData) {
          const tempData = foundry.utils.deepClone(entry.itemData);
          delete tempData._id;
          const tempItem = await Item.create(tempData, { temporary: true });
          tempItem?.sheet?.render(true);
        }
      } else if (action === "remove") {
        skills.splice(idx, 1);
        await this.item.update({ "system.skills": skills });
        ui.notifications.info(`已从技能书移除「${iname}」（技能本身未删除）`);
      }
    });
  }

  /* ─── 技能书：学习全部技能 ──────────────────────────────────────────────── */

  async _onSkillBookLearn(event) {
    if (!this.item.actor) {
      return void ui.notifications.warn("请将技能书放入角色背包后再学习。");
    }
    const confirmed = await Dialog.confirm({
      title: "学习技能",
      content: `<p>确定学习技能书「${this.item.name}」中的全部技能？技能书将被消耗。</p>`,
    });
    if (!confirmed) return;
    await this.item.learnAllSkills();
  }

  /* ─── 配方表 ─────────────────────────────────────────────────────────── */

  async _onRecipeBookAdd(event) {
    event.preventDefault();
    const recipes = foundry.utils.deepClone(this.item.system.recipes ?? []);
    const fresh   = makeBlankRecipe();
    recipes.push(fresh);
    await this.item.update({ "system.recipes": recipes });
    // 新建后直接打开编辑器，省一次点击
    openRecipeEditor(fresh, (r) => this._saveRecipe(r), "新建配方");
  }

  async _onRecipeBookEdit(event) {
    event.preventDefault(); event.stopPropagation();
    const id     = event.currentTarget.dataset.recipeId;
    const recipe = (this.item.system.recipes ?? []).find(r => r.id === id);
    if (!recipe) return;
    openRecipeEditor(foundry.utils.deepClone(recipe), (r) => this._saveRecipe(r));
  }

  async _onRecipeBookDelete(event) {
    event.preventDefault(); event.stopPropagation();
    const id = event.currentTarget.dataset.recipeId;
    const ok = await Dialog.confirm({ title: "删除配方", content: "<p>确定从这张配方表里删掉该配方？</p>" });
    if (!ok) return;
    await this.item.update({
      "system.recipes": (this.item.system.recipes ?? []).filter(r => r.id !== id),
    });
  }

  /** 把编辑器交回来的配方写回本物品（不存在则追加） */
  async _saveRecipe(recipe) {
    const list = foundry.utils.deepClone(this.item.system.recipes ?? []);
    const idx  = list.findIndex(r => r.id === recipe.id);
    if (idx >= 0) list[idx] = recipe;
    else          list.push(recipe);
    await this.item.update({ "system.recipes": list });
  }

  /* ─── 背景：初始物品 / 升级奖励物品 拖入放置（不移动/删除源物品，仅引用+快照） ── */

  async _onBgItemDrop(event) {
    event.preventDefault();
    const $zone = $(event.currentTarget).removeClass("cg-drag-over");
    const levelId = $zone.data("levelId") || null;

    let raw;
    try { raw = JSON.parse(event.originalEvent.dataTransfer.getData("text/plain")); }
    catch { return; }
    if (raw.type !== "Item") {
      return void ui.notifications.warn(`这里只接受物品（收到的是 ${raw.type ?? "未知内容"}）。`);
    }

    // 容器内物品等来源没有可解析的 UUID，只带 itemData 快照——这类同样收下，
    // 只是没有 uuid 就无法跟随源物品更新，只能用快照。
    const dropped  = await Item.fromDropData(raw).catch(() => null);
    const itemData = dropped ? dropped.toObject() : foundry.utils.deepClone(raw.itemData ?? null);
    if (!itemData) {
      return void ui.notifications.warn("无法解析拖入的物品（既取不到 UUID，也没有物品数据）。");
    }
    // 背景的等级物品只收"实物"：背景本身、恐慌卡、技能这三类不能作为奖励物品发放
    // （背景由创建向导指定，恐慌卡走 panicSlots 嵌入，技能靠技能书或直接授予）。
    const droppedType = dropped?.type ?? itemData.type ?? "";
    if (BG_ITEM_BLOCKED_TYPES.includes(droppedType)) {
      const zh = { background: "背景", panic: "恐慌卡", skill: "技能" }[droppedType] ?? droppedType;
      return void ui.notifications.warn(`背景的等级物品不能放入${zh}（技能请改用技能书）。`);
    }

    delete itemData._id;
    const entry = { id: foundry.utils.randomID(), uuid: dropped?.uuid ?? "", itemData };

    if (levelId) {
      const rewards = foundry.utils.deepClone(this.item.system.levelRewards ?? []);
      const lr = rewards.find(r => r.id === levelId);
      if (!lr) return;
      lr.items.push(entry);
      await this.item.update({ "system.levelRewards": rewards });
    } else {
      const items = foundry.utils.deepClone(this.item.system.startingItems ?? []);
      items.push(entry);
      await this.item.update({ "system.startingItems": items });
    }
  }

  async _onBgItemRemove(event) {
    event.stopPropagation();
    const refId   = event.currentTarget.dataset.refId;
    const levelId = event.currentTarget.dataset.levelId || null;
    if (levelId) {
      const rewards = foundry.utils.deepClone(this.item.system.levelRewards ?? []);
      const lr = rewards.find(r => r.id === levelId);
      if (!lr) return;
      lr.items = lr.items.filter(i => i.id !== refId);
      await this.item.update({ "system.levelRewards": rewards });
    } else {
      const items = (this.item.system.startingItems ?? []).filter(i => i.id !== refId);
      await this.item.update({ "system.startingItems": items });
    }
  }

  async _onBgAddLevelReward() {
    const rewards = foundry.utils.deepClone(this.item.system.levelRewards ?? []);
    const nextLevel = rewards.length ? Math.max(...rewards.map(r => r.level)) + 5 : 5;
    rewards.push({ id: foundry.utils.randomID(), level: nextLevel, items: [] });
    await this.item.update({ "system.levelRewards": rewards });
  }

  async _onBgRemoveLevelReward(event) {
    const levelId = event.currentTarget.dataset.levelId;
    const rewards = (this.item.system.levelRewards ?? []).filter(r => r.id !== levelId);
    await this.item.update({ "system.levelRewards": rewards });
  }

  async _onBgLevelChange(event) {
    const levelId = event.currentTarget.dataset.levelId;
    const val = Math.max(1, parseInt(event.currentTarget.value) || 1);
    const rewards = foundry.utils.deepClone(this.item.system.levelRewards ?? []);
    const lr = rewards.find(r => r.id === levelId);
    if (!lr) return;
    lr.level = val;
    await this.item.update({ "system.levelRewards": rewards });
  }

  /* ─── 物品格：开始拖拽（内部重定位）────────────────────────────────────── */

  _onCgTileDragStart(event) {
    this._forceCloseAllTitleCards(); // 拖动开始即关闭 Title 卡
    const tile  = event.currentTarget;
    const idx   = parseInt(tile.dataset.placementIdx ?? 0);
    const uuid  = tile.dataset.itemUuid ?? "";
    const rect  = tile.getBoundingClientRect();
    const step  = 46;   // --cg-cell + --cg-gap
    const offX  = Math.floor((event.clientX - rect.left)  / step);
    const offY  = Math.floor((event.clientY - rect.top)   / step);
    // 世界金库物品：携带 itemData 供拖出时创建
    const p = this.item.system?.contents?.[idx] ?? {};
    const payload = {
      type: "Item",
      fromContainer: {
        isWorldContainer: !this.item.parent,
        actorId:          this.item.parent?.id ?? null,
        containerId:      this.item.id,
        placementIdx:     idx,
        offX, offY,
      },
    };
    if (uuid) payload.uuid = uuid;
    if (p.itemData) payload.itemData = p.itemData;
    event.originalEvent.dataTransfer.setData("text/plain", JSON.stringify(payload));
    event.originalEvent.dataTransfer.effectAllowed = "move";
  }

  /* ─── 物品格：旋转 ──────────────────────────────────────────────────────── */

  async _onCgTileRotate(event) {
    event.preventDefault();
    event.stopPropagation();
    const idx  = parseInt(event.currentTarget.dataset.placementIdx ?? -1);
    if (idx < 0) return;
    const sys  = this.item.system;
    const cols = sys.gridSize?.width  ?? 3;
    const rows = sys.gridSize?.height ?? 3;
    const contents = foundry.utils.deepClone(sys.contents ?? []);
    const p = contents[idx];
    if (!p) return;
    const nw = p.h ?? 1, nh = p.w ?? 1;
    if (!this._cgCanPlace(p.x, p.y, nw, nh, cols, rows, idx))
      return void ui.notifications.warn("旋转后无法放置（超出边界或与其他物品重叠）");
    p.w = nw; p.h = nh; p.rotated = !p.rotated;
    await this._containerUpdate({ "system.contents": contents });
  }

  /* ─── 容器格：左键锁定切换 ──────────────────────────────────────────────── */

  async _onCgCellClick(event) {
    // 仅当编辑锁已解开时才允许锁定/解锁格子
    if (this.isLocked) return;
    const cell = event.currentTarget;
    const x = parseInt(cell.dataset.x ?? 0);
    const y = parseInt(cell.dataset.y ?? 0);
    const lockedCells = foundry.utils.deepClone(this.item.system.lockedCells ?? []);
    const existIdx = lockedCells.findIndex(c => c.x === x && c.y === y);
    if (existIdx >= 0) lockedCells.splice(existIdx, 1);
    else lockedCells.push({ x, y });
    await this.item.update({ "system.lockedCells": lockedCells });
  }

  /* ─── 物品图块 / 描述文本 chip：悬停 Title 卡 ────────────────────────────
   * 统一走 attachHoverableTitleCard（含关闭延迟、鼠标中键锁定、卡片内嵌套
   * chip 悬停）。每次 activateListeners 重新绑定时清空旧 controller 列表，
   * 并在 close()/开始拖拽时统一强制关闭（忽略锁定，避免卡片残留）。
   * ────────────────────────────────────────────────────────────────────── */

  /** 绑定 [selector → 悬停解析 Item] 的 Title 卡；controller 收进 this._titleCardCtrls 统一管理 */
  _bindItemTitleCardHover(html, selector) {
    html.find(selector).each((_i, el) => {
      const ctrl = attachHoverableTitleCard(el, async () => {
        const uuid = el.dataset.itemUuid;
        if (!uuid) return null;
        const item = await fromUuid(uuid).catch(() => null);
        return item ? _buildItemTitleCard(item) : null;
      });
      this._titleCardCtrls.push(ctrl);
    });
  }

  /** 强制关闭当前 sheet 绑定的所有 Title 卡（忽略锁定），sheet 关闭/开始拖拽时调用 */
  _forceCloseAllTitleCards() {
    for (const ctrl of this._titleCardCtrls) ctrl.close();
    this._titleCardCtrls = [];
  }

  /* ─── 物品格：双击打开物品卡 ────────────────────────────────────────────── */

  /**
   * 容器网格里双击图块 → 打开该物品的物品卡（等同右键菜单的「编辑 / 查看」）。
   * 嵌套容器同样直接打开自己的卡（卡上就是它的网格）。
   * 世界金库物品只有 itemData、没有 UUID，临时造一份只读物品来渲染。
   */
  async _onCgTileDblClick(event) {
    event.preventDefault();
    const tile = event.currentTarget;
    const idx  = parseInt(tile.dataset.placementIdx ?? -1);
    const uuid = tile.dataset.itemUuid ?? "";
    if (idx < 0) return;

    // 拖动刚结束时浏览器仍可能补一发 dblclick，别把卡开出来
    if (GridDnD.dragging) return;

    if (uuid) {
      const itm = await fromUuid(uuid).catch(() => null);
      if (!itm) {
        ui.notifications.warn(`找不到物品「${tile.dataset.itemName ?? ""}」，可能已被删除。`);
        return;
      }
      itm.sheet?.render(true, { focus: true });
      return;
    }

    const entry = this.item.system?.contents?.[idx] ?? {};
    if (!entry.itemData) return;
    const tempData = foundry.utils.deepClone(entry.itemData);
    delete tempData._id;
    const tempItem = await Item.create(tempData, { temporary: true });
    tempItem?.sheet?.render(true);
  }

  /* ─── 物品格：右键菜单 ──────────────────────────────────────────────────── */

  async _onCgTileMenu(event) {
    event.preventDefault();
    const tile  = $(event.currentTarget);
    const idx   = parseInt(tile.data("placement-idx") ?? -1);
    const uuid  = tile.data("item-uuid") ?? "";
    const iname = tile.data("item-name") ?? "";
    if (idx < 0) return;

    // 判断是否世界金库物品（无 UUID，只有 itemData）
    const entry = this.item.system?.contents?.[idx] ?? {};
    const isVaultItem = !uuid && !!entry.itemData;

    const doc = isVaultItem ? entry.itemData : await fromUuid(uuid).catch(() => null);
    if (!doc) return;
    const run = async action => {

      const contents = foundry.utils.deepClone(this.item.system.contents ?? []);

      if (action === "takeout") {
        const character = game.user?.character;
        if (!character) {
          ui.notifications.warn("你没有绑定角色，无法取出物品。请在玩家设置中绑定角色。");
          return;
        }
        if (isVaultItem) {
          // itemData 直接存储（世界金库），创建新物品
          const newData = foundry.utils.deepClone(entry.itemData);
          delete newData._id;
          await Item.create(newData, { parent: character });
        } else {
          const srcItem = await fromUuid(uuid).catch(() => null);
          if (!srcItem) {
            ui.notifications.warn(`找不到物品「${iname}」，可能已被删除。`);
            return;
          }
          // 物品已属于该角色（拖入容器的角色自有物品），只需移除引用，不重复创建
          if (srcItem.parent?.id !== character.id) {
            const newData = srcItem.toObject();
            delete newData._id;
            await Item.create(newData, { parent: character });
            // 源物品属于别人（营地/世界容器）：搬走就得删掉原件，
            // 否则会凭空多出一份。没权限时交给在线 GM 代删。
            await ClashManager._safeDocDelete(srcItem);
          }
        }
        contents.splice(idx, 1);
        await this._containerUpdate({ "system.contents": contents });

      } else if (action === "edit") {
        if (isVaultItem) {
          // 临时创建世界物品以供查看（只读），查看后自动清理
          ui.notifications.info(`${iname}（查看模式）`);
          const tempData = foundry.utils.deepClone(entry.itemData);
          delete tempData._id;
          const tempItem = await Item.create(tempData, { temporary: true });
          tempItem?.sheet?.render(true);
        } else {
          const itm = await fromUuid(uuid).catch(() => null);
          itm?.sheet?.render(true);
        }

      } else if (action === "chat") {
        const itm = uuid ? await fromUuid(uuid).catch(() => null) : null;
        if (itm?.sendToChat) {
          await itm.sendToChat();
        } else if (isVaultItem && entry.itemData) {
          // 从存储数据生成聊天消息
          ChatMessage.create({ content: `<b>${iname}</b>`, speaker: ChatMessage.getSpeaker() });
        }

      } else if (action === "delete") {
        const confirmed = await Dialog.confirm({
          title: "删除物品",
          content: `<p>确定从金库删除 <strong>${iname}</strong>？${isVaultItem ? "该物品将永久消失。" : ""}</p>`,
        });
        if (!confirmed) return;
        contents.splice(idx, 1);
        await this._containerUpdate({ "system.contents": contents });
        if (!isVaultItem && uuid) {
          const itm = await fromUuid(uuid).catch(() => null);
          await itm?.delete();
        }
      }
    };
    const splitVault = async quantity => {
      const { gridSize, lockedCells } = this.item.system;
      const list = foundry.utils.deepClone(this.item.system.contents);
      const source = list[idx];
      if (!this.item.isOwner || source?.uuid || !source?.itemData || JSON.stringify(source) !== JSON.stringify(entry)
          || source.itemData.system.quantity <= quantity) throw Error("物品已改变，请重新拆分。");
      const spot = autoPlace(list, source.w, source.h, gridSize.width, gridSize.height, { lockedSet: makeLockedSet(lockedCells) });
      if (!spot) throw Error("没有空位可以拆分。");
      const itemData = foundry.utils.deepClone(source.itemData);
      itemData.system.quantity = quantity;
      source.itemData.system.quantity -= quantity;
      list.push({ ...spot, rotated: !!spot.rotated !== !!source.rotated, uuid: "", itemData });
      await this._containerUpdate({ "system.contents": list });
    };
    const target = isVaultItem ? { name: doc.name, type: doc.type, system: doc.system,
      sheet: { render: () => run("edit") }, sendToChat: () => run("chat") } : doc;
    inventoryMenu(event, target, { key: this.item.uuid,
      split: !this.item.isOwner ? false : isVaultItem ? splitVault : this.item.parent ? undefined : false,
      extra: [["取出到我的角色", "box-open", () => run("takeout")]],
      remove: this.item.isOwner ? () => run("delete") : null,
    });
  }
}

/* ─── 模块级辅助函数 ─────────────────────────────────────────────────────── */

/**
 * 将骰子公式字符串解析为 schema 实际字段值。**正/负面骰自动识别**，无需额外开关：
 *   "2d6+3" / "1D4"  → 普通骰（negativeDice: false）
 *   "20-1D8" / "30-d6" → 负面骰（negativeDice: true，基础值 20、1 个 d8 作减项）
 * 大小写均可，忽略空格。解析失败返回 null，调用方应保留旧值。
 */
function _parseDiceFormula(formula) {
  if (!formula) return null;
  const t = String(formula).toLowerCase().replace(/\s+/g, "");

  // 负面骰：基础值在前，骰子作为减项（骰数省略时视为 1）
  const neg = t.match(/^(\d+)-(\d*)d(\d+)$/);
  if (neg) {
    return {
      diceCount:    Math.max(0, parseInt(neg[2] === "" ? "1" : neg[2]) || 0),
      diceFaces:    Math.max(1, parseInt(neg[3]) || 4),
      baseValue:    Math.max(0, parseInt(neg[1]) || 0),
      negativeDice: true,
    };
  }

  const m = t.match(/^(\d+)d(\d+)(?:\+(\d+))?$/);
  if (!m) return null;
  return {
    diceCount:    Math.max(0, parseInt(m[1]) || 0),
    diceFaces:    Math.max(1, parseInt(m[2]) || 4),
    baseValue:    Math.max(0, parseInt(m[3] ?? 0) || 0),
    negativeDice: false,
  };
}

function _getCategoryIcon(category) {
  const cfg = CONFIG.LIMBUSCOMPANY;
  return cfg?.CATEGORY_ICON_PATHS?.[category] ?? "";
}

function _subtypeLabel(sub) {
  return { weapon:"武器", upper:"上装", lower:"下装", accessory:"饰品",
           consumable:"消耗品", material:"材料", container:"容器" }[sub] ?? sub;
}

/**
 * 为任意 Item 构建悬浮 Title 卡（与 actor-sheet._buildTitleCard 风格一致）。
 * 用于容器内物品图块的悬停提示。
 * @param {Item} item
 * @returns {jQuery|null}
 */
export function buildItemTitleCard(item) {
  return _buildItemTitleCard(item);
}

/**
 * 构建 BUFF Title 卡（图标+名字 / 金色渐变分割线 / 说明文字）。
 * @param {string} nameOrType
 * @returns {jQuery}
 */
export function buildBuffTitleCard(nameOrType) {
  const meta = resolveBuffMeta(nameOrType);
  const descHtml = meta.description
    ? linkifyHtml(_esc(meta.description).replace(/\n/g, "<br>"))
    : "（暂无说明）";
  return _wireCardInteractivity($(`<div class="limbus-title-card limbus-buff-title-card">
    <div class="btc-header">
      ${meta.icon ? `<img class="btc-icon" data-buff-icon src="${_esc(meta.icon)}" alt="">` : ""}
      <span class="btc-name">${_esc(meta.label)}</span>
    </div>
    <div class="btc-divider"></div>
    <div class="btc-desc">${descHtml}</div>
  </div>`));
}

/* ─── Title 卡交互：鼠标中键锁定 + 卡片内 chip 悬停显示嵌套卡 ──────────────
 * 所有由 buildItemTitleCard/buildBuffTitleCard 产出的卡片都自动带上这套交互，
 * 调用方（actor-sheet.mjs 等各处 hover 绑定）无需额外处理，只需把原来
 * "hoverEnd 时无条件 card?.remove()" 改成 closeTitleCardUnlessLocked(card)，
 * 让锁定后的卡片不会因为离开触发源就被摘掉。
 * ────────────────────────────────────────────────────────────────────── */

/** hoverEnd 时用这个代替 `card?.remove()`：卡片被锁定时保留，其余情况照常移除 */
export function closeTitleCardUnlessLocked(card) {
  if (!card || card.data("tcLocked")) return;
  card.remove();
}

/** 无条件关闭：用于"鼠标真正离开卡片本体"这一刻——无论是否锁定都该消失 */
export function closeTitleCard(card) {
  card?.remove();
}

/**
 * Title 卡基准层级。嵌套卡（从卡内 chip 悬停弹出的下一层）会在父卡基础上 +1，
 * 保证"从 A 卡里点开的 B 卡"永远盖在 A 卡上面，而不是被压在后面。
 * 仅作为"触发源不在任何卡片内"时的兜底基准；各调用方（角色卡/HUD/商店卡等）
 * 若自行设置了 z-index，嵌套卡会读取其实际值再 +1，因此不需要统一改成本常量。
 */
const TITLE_CARD_Z = 99990;

/** 定位规则：贴在触发元素左侧，不够则右侧（与既有各处 hover 定位逻辑一致） */
function _positionTitleCard(card, anchorEl) {
  // 网格里的物品图块：贴**整扇窗口**的外侧，而不是图块自己的左边——
  // 否则卡片会盖在网格上，正好挡住旁边那些格子，拖放时非常碍事。
  const gridWrap = anchorEl.closest?.(".cg-wrap");
  const winEl    = gridWrap ? anchorEl.closest(".app, .window-app, .application") : null;
  const rect     = (winEl ?? anchorEl).getBoundingClientRect();

  const cardW = 280, cardH = 500;
  let left = rect.left - cardW - 8;
  if (left < 8) left = rect.right + 8;
  // 右侧也放不下（窗口贴着屏幕右缘）时，夹回可视区内
  if (left + cardW > window.innerWidth - 8) {
    left = Math.max(8, window.innerWidth - cardW - 8);
  }
  const top = Math.max(8, Math.min(rect.top, window.innerHeight - cardH - 8));

  // 层级：
  // 1) 触发源在某张 Title 卡内部（chip → 嵌套卡）→ 取父卡 +1，保证盖在父卡上；
  // 2) 触发源在某个 Foundry 窗口内（对话框/角色卡等）→ 取该窗口 z-index +1，
  //    否则卡片会被窗口盖住（Foundry 的窗口 z-index 每次聚焦都会自增，
  //    可能超过我们的固定基准值，不能只靠常量）。
  let z;
  const parentCard = anchorEl.closest?.(".limbus-title-card");
  if (parentCard) {
    z = (parseInt(parentCard.style.zIndex) || TITLE_CARD_Z) + 1;
  } else {
    z = TITLE_CARD_Z;
    const appEl = anchorEl.closest?.(".app, .window-app, .application");
    const appZ  = appEl ? parseInt(window.getComputedStyle(appEl).zIndex) : NaN;
    if (!isNaN(appZ)) z = Math.max(z, appZ + 1);
  }
  card.css({ position: "fixed", left, top, zIndex: z });
}

/**
 * 给任意 Title 卡挂上：
 *   - 恒定 pointer-events:auto（不然鼠标中键点击等交互压根传不到卡片上）
 *   - 鼠标中键点击卡片本体 → 锁定（加 .tc-locked，之后离开触发源不再自动关闭）
 *   - 卡片描述文本 linkify 产生的 .desc-buff-chip/.desc-item-chip → 悬停展示嵌套卡
 * @param {jQuery} card
 * @returns {jQuery} 原样返回 card，方便链式调用
 */
/**
 * 中键切换锁定状态（BUFF Title 卡不支持锁定，直接忽略）。
 * 供卡片本体的中键点击、以及触发源（图标/格子）本身的中键点击共用。
 * @param {jQuery} card
 */
export function toggleTitleCardLock(card) {
  if (!card?.length || card.hasClass("limbus-buff-title-card")) return;
  if (card.data("tcLocked")) {
    closeTitleCard(card); // 已锁定：再次中键 = 关闭卡片
  } else {
    card.data("tcLocked", true);
    card.addClass("tc-locked");
  }
}

/** 长按卡片顶部（tc-header/btc-header）拖动整张卡片 */
function _wireCardDrag(card) {
  const header = card.find(".tc-header, .btc-header")[0];
  if (!header) return;
  header.style.cursor = "grab";

  let dragging = false, startX = 0, startY = 0, originLeft = 0, originTop = 0;
  const onMouseMove = (e) => {
    if (!dragging) return;
    card.css({
      left: originLeft + e.clientX - startX,
      top:  originTop  + e.clientY - startY,
    });
  };
  const onMouseUp = () => {
    dragging = false;
    header.style.cursor = "grab";
    $(document).off("mousemove", onMouseMove).off("mouseup", onMouseUp);
  };
  header.addEventListener("mousedown", (ev) => {
    if (ev.button !== 0) return; // 仅响应鼠标左键
    ev.preventDefault();
    startX = ev.clientX; startY = ev.clientY;
    originLeft = parseInt(card.css("left")) || 0;
    originTop  = parseInt(card.css("top"))  || 0;
    dragging = true;
    header.style.cursor = "grabbing";
    $(document).on("mousemove", onMouseMove).on("mouseup", onMouseUp);
  });
}

function _wireCardInteractivity(card) {
  if (!card?.length) return card;
  hideMissingBuffIcons(card[0]);
  card.css("pointer-events", "auto");

  card.on("mousedown", (ev) => {
    if (ev.button !== 1) return; // 仅响应鼠标中键
    ev.preventDefault();
    toggleTitleCardLock(card);
  });

  _wireCardDrag(card);

  card.find(".desc-buff-chip").each((_i, chipEl) => {
    attachHoverableTitleCard(chipEl, () => buildBuffTitleCard(chipEl.dataset.buffName));
  });
  card.find(".desc-item-chip").each((_i, chipEl) => {
    attachHoverableTitleCard(chipEl, async () => {
      const item = await _findItemByName(chipEl.dataset.itemName);
      return item ? _buildItemTitleCard(item) : null;
    });
  });

  return card;
}

/**
 * 通用「悬停出 Title 卡」绑定：处理开合时机（关闭前留一小段延迟，让鼠标来得及
 * 移到卡片上——否则贴着触发源摆放的卡片在鼠标离开触发源瞬间就被摘掉，永远够
 * 不到，鼠标中键锁定也就无从谈起），并自动接入 _wireCardInteractivity（锁定 +
 * 卡片内嵌套 chip 悬停，因此本函数天然支持递归嵌套）。
 * @param {HTMLElement} anchorEl
 * @param {() => (jQuery|null|Promise<jQuery|null>)} buildFn  构建卡片内容，可异步
 * @returns {{ close: () => void }}
 */
export function attachHoverableTitleCard(anchorEl, buildFn) {
  if (!anchorEl) return { close() {} };

  let card = null;
  let closeTimer = null;
  let seq = 0;

  // 锁定的卡片只有一种关闭方式：鼠标中键再点一次（见 _wireCardInteractivity）。
  // 离开触发源/离开卡片本体都不会关闭锁定的卡片，只对未锁定的普通悬停生效。
  const cancelClose = () => {
    if (closeTimer) { clearTimeout(closeTimer); closeTimer = null; }
  };
  const scheduleClose = () => {
    cancelClose();
    closeTimer = setTimeout(() => {
      if (card && !card.data("tcLocked")) { card.remove(); card = null; }
    }, 150);
  };

  const open = async () => {
    cancelClose();
    const mySeq = ++seq;
    const built = await buildFn();
    if (!built || mySeq !== seq) return;
    card?.remove();
    card = built; // _wireCardInteractivity 已经在 build 阶段挂好了
    _positionTitleCard(card, anchorEl);
    $("body").append(card);
    card.on("mouseenter", cancelClose);
    card.on("mouseleave", scheduleClose);
  };

  anchorEl.addEventListener("mouseenter", open);
  anchorEl.addEventListener("mouseleave", scheduleClose);
  // 触发源（图标/格子）本身也能中键锁定，不必先把鼠标挪到卡片上再点
  anchorEl.addEventListener("mousedown", (ev) => {
    if (ev.button !== 1 || !card) return;
    ev.preventDefault();
    toggleTitleCardLock(card);
  });

  return {
    close() {
      seq++;
      cancelClose();
      card?.remove();
      card = null;
    },
  };
}

/**
 * 按名字搜索物品（世界物品优先，其次全部合集包），供 "物品名字" 描述 chip 悬停解析使用。
 * 精确匹配优先；找不到精确匹配时退回第一个名字包含该文字的结果。
 * @param {string} name
 * @returns {Promise<Item|null>}
 */
async function _findItemByName(name) {
  const term = name.trim().toLowerCase();
  if (!term) return null;

  let fallback = null;
  for (const item of game.items) {
    if (item.name.toLowerCase() === term) return item;
    if (!fallback && item.name.toLowerCase().includes(term)) fallback = item;
  }
  for (const pack of game.packs) {
    if (pack.documentName !== "Item") continue;
    const index = await pack.getIndex({ fields: [] });
    for (const entry of index) {
      if (entry.name.toLowerCase() === term) return await fromUuid(entry.uuid).catch(() => null);
      if (!fallback && entry.name.toLowerCase().includes(term)) {
        fallback = await fromUuid(entry.uuid).catch(() => null);
      }
    }
  }
  return fallback;
}

/**
 * 技能 Title 卡。E.G.O 有【觉醒】/【侵蚀】两套数据，卡片按 `system.egoForm`
 * 显示当前那一套；悬停时按 **R** 可以在两套之间来回看（只改显示，不写文档）。
 *
 * @param {Item}        item
 * @param {string|null} formOverride 强制显示的形态（"awaken" / "corrode"），null = 跟随物品
 */
function _buildSkillTitleCard(item, formOverride = null) {
  const sysRaw = item.system;
  const cfg    = CONFIG.LIMBUSCOMPANY ?? {};
  // 侵蚀形态：没写过（initialized=false）就一律沿用觉醒那一套；写过的字段才覆盖
  const form   = formOverride ?? (sysRaw.egoForm ?? "awaken");
  const useCor = sysRaw.type === "ego" && form === "corrode" && !!sysRaw.corrode?.initialized;
  const canToggle = sysRaw.type === "ego" && !!sysRaw.corrode?.initialized;

  // 侵蚀里为 null / "" 的字段视为"没单独写"，继续沿用觉醒那一套
  const cor  = sysRaw.corrode ?? {};
  const pick = (k) => (cor[k] !== null && cor[k] !== undefined && cor[k] !== "") ? cor[k] : sysRaw[k];
  const OVERRIDE = new Set(["category", "baseValue", "diceCount", "diceFaces", "negativeDice",
                            "indiscriminate", "spreadMode", "spreadRange", "weight",
                            "sanityCost", "effectDesc"]);
  const sys = !useCor ? sysRaw : new Proxy(sysRaw, {
    get(t, k) {
      if (OVERRIDE.has(k)) return pick(k);
      // 骰式跟着覆盖后的三个数字重算
      if (k === "diceFormula") return buildDiceFormula({
        diceCount: pick("diceCount"), diceFaces: pick("diceFaces"),
        baseValue: pick("baseValue"), negativeDice: pick("negativeDice"),
      });
      return t[k];
    },
  });

  const ICON = "systems/limbusCompany_FVTT/assets/icons/Base_icon/";
const sinColor    = cfg.SIN_COLORS?.[sys.sinType] ?? "#5F3E21";
  const stellarCost = item.getStellarCost?.() ?? sys.stellarCost ?? 0;
  const tags = (Array.isArray(sys.tags) ? sys.tags : String(sys.tags ?? "").split("/"))
    .map(t => String(t).trim()).filter(Boolean);
  const weightCount = Number(sys.weight ?? 0);
  const descText    = linkifyHtml(sys.effectDesc ?? sys.description ?? "");

  // 训练等级徽章：基础/守备技能才有（E.G.O 走觉醒/侵蚀）。素材缺失时退回罗马数字。
  const trainLv = sys.type === "ego" ? 0 : (sys.trainLevel ?? 2);
  const trainIcoHtml = trainLv ? `<img src="${trainLevelIcon(trainLv)}" class="tc-train-ic"
       alt="${TRAIN_NUMERALS[trainLv] ?? trainLv}" title="训练等级 ${TRAIN_NUMERALS[trainLv] ?? trainLv}"
       onerror="this.outerHTML='<span class=&quot;tc-train-num&quot;>${TRAIN_NUMERALS[trainLv] ?? trainLv}</span>'">` : "";

  // 类型图标：基础 / E.G.O = 攻击等级图；守备 = 格挡图（靠右）
  const kindIcon  = sys.type === "defense" ? `${ICON}block.webp` : `${ICON}Offense_Level.webp`;
  const kindLabel = { basic: "基础技能", defense: "守备技能", ego: "E.G.O" }[sys.type] ?? "";

  const catLabel  = cfg.CATEGORY_LABELS_ZH?.[sys.category] ?? sys.category ?? "";
  const diceLabel = { unbreakable: "不可摧毁", severing: "斩断" }[sys.diceType] ?? "";

  // 容量扩散：攻击容量 ≥2 才有意义
  const spreadLabel = (weightCount >= 2 && sys.spreadMode)
    ? `${sys.spreadMode === "spray" ? "广域乱射" : "链式扩散"} ${sys.spreadRange ?? 1} 格` : "";

  // 标记（布尔）：只列为真的
  const flags = [];
  if (sys.noEquip)        flags.push(`<span class="tcs-flag f-noequip">无法装备</span>`);
  if (sys.noClash)        flags.push(`<span class="tcs-flag f-noclash">无法拼点</span>`);
  if (sys.duality)        flags.push(`<span class="tcs-flag f-duality">二元性</span>`);
  if (sys.coverDefense)   flags.push(`<span class="tcs-flag f-cover">援护防御</span>`);
  if (sys.indiscriminate) flags.push(`<span class="tcs-flag f-indis">无差别攻击</span>`);

  // 消耗：理智 + 罪孽资源
  const costs = [];
  if (sys.sanityCost) {
    costs.push(`<span class="tcs-cost-item"><span class="tcs-cost-label">理智</span>${sys.sanityCost}</span>`);
  }
  for (const c of (sys.sinCost ?? [])) {
    if (!c?.amount) continue;
    const ic = cfg.SIN_ICON_PATHS?.[c.sinType] ?? "";
    costs.push(`<span class="tcs-cost-item">${ic ? `<img src="${ic}" alt="">` : ""}`
      + `${cfg.SIN_LABELS_ZH?.[c.sinType] ?? ""} ${c.amount}</span>`);
  }

  // 罪孽抗性修改：只列改过的（x1.0 视为没改）
  const resists = (sys.egoResistanceAdj ?? [])
    .filter(r => r?.multiplier && r.multiplier !== "x1.0")
    .map(r => {
      const ic  = cfg.SIN_ICON_PATHS?.[r.sinType] ?? "";
      const col = cfg.SIN_COLORS?.[r.sinType] ?? "#E8CAA1";
      return `<span class="tcs-res-item" style="color:${col}">`
        + `${ic ? `<img src="${ic}" alt="">` : ""}${r.multiplier}</span>`;
    });

  // 排版：名称+训练等级（等级/罪孽在别处能看到，标题条不再重复）→ 分类·骰式·骰型（类型图标靠右）→ 攻击容量 →
  //       标记 → 消耗 → 抗性 → 武器限制 → 标签 → 金线 → 描述 → 金线 → 页脚
  // 没填的字段整块不渲染，空技能卡不会留下一堆空行
  const card = _wireCardInteractivity($(`<div class="limbus-title-card limbus-title-card-skill"
       data-ego-form="${useCor ? "corrode" : "awaken"}">
    <div class="tc-header" style="background:${sinColor}">
      <span class="tc-name">${item.name}</span>
      ${trainIcoHtml}
    </div>
    <div class="tcs-row">
      ${sys.category ? `<span class="tcs-cat"><img src="${_getCategoryIcon(sys.category)}" class="tc-cat-icon" alt="${catLabel}" title="${catLabel}"></span>` : ""}
      ${sys.diceFormula ? `<span class="tcs-formula">${String(sys.diceFormula).toUpperCase()}</span>` : ""}
      ${diceLabel ? `<span class="tcs-dice">${diceLabel}</span>` : ""}
      <img src="${kindIcon}" class="tcs-kind-ic" alt="${kindLabel}" title="${kindLabel}">
    </div>
    ${weightCount > 0 ? `<div class="tc-weight">
      <span class="tc-weight-label">攻击容量</span>
      ${Array.from({ length: weightCount }, () => '<span class="tc-weight-sq"></span>').join("")}
      ${spreadLabel ? `<span class="tcs-spread">${spreadLabel}</span>` : ""}
    </div>` : ""}
    ${flags.length   ? `<div class="tcs-flags">${flags.join("")}</div>` : ""}
    ${sys.weaponRestriction ? `<div class="tcs-row"><span class="tcs-cat">武器限制：${sys.weaponRestriction}</span></div>` : ""}
    ${tags.length ? `<div class="tc-tags">${tags.map(t => `<span class="tc-skill-tag">${t}</span>`).join("")}</div>` : ""}
    <div class="tc-gold-divider-skill"></div>
    <div class="tc-desc">${descText}</div>
    ${costs.length   ? `<div class="tcs-costs">${costs.join("")}</div>` : ""}
    ${resists.length ? `<div class="tcs-res">${resists.join("")}</div>` : ""}
    <div class="tc-gold-divider-skill"></div>
    <div class="tc-footer">
      <img src="${ICON}Starlight.webp" class="tc-starlight-icon" alt="星芒">
      <span class="tc-stellar-cost">${stellarCost}</span>
    </div>
    ${canToggle ? `<div class="tcs-form-hint">${useCor ? "【侵蚀】" : "【觉醒】"}　按 R 切换</div>` : ""}
  </div>`));

  // R 键在【觉醒】/【侵蚀】之间切换（只换显示内容，不写文档）
  if (canToggle) {
    const el = card[0];
    const onKey = (ev) => {
      if (!document.body.contains(el)) { document.removeEventListener("keydown", onKey); return; }
      if (ev.key !== "r" && ev.key !== "R") return;
      ev.preventDefault();
      const next  = el.dataset.egoForm === "corrode" ? "awaken" : "corrode";
      const fresh = _buildSkillTitleCard(item, next)[0];
      el.dataset.egoForm = next;
      el.innerHTML = fresh.innerHTML;
    };
    document.addEventListener("keydown", onKey);
  }
  return card;
}

function _buildItemTitleCard(item) {
  if (!item) return null;
  const sys = item.system;
  const cfg = CONFIG.LIMBUSCOMPANY ?? {};

  if (item.type === "skill") return _buildSkillTitleCard(item);

  // 装备 / 消耗品 / 材料 / 容器
  const typeLabels   = { equipment:"装备", consumable:"消耗品", material:"材料", container:"容器",
                         skillbook:"技能书", recipebook:"配方表", panic:"恐慌卡", background:"背景" };
  const ICON_BASE    = "systems/limbusCompany_FVTT/assets/icons/Base_icon/";

  /** 标题条：名称 + （可堆叠时）右端 ×N */
  const headerHtml = () => {
    const qty = sys.quantity ?? 1;
    const showQty = (sys.stackable ?? false) && qty >= 1;
    return `<div class="tc-header tce-header">
      <span class="tce-name">${item.name}</span>
      ${showQty ? `<span class="tce-qty">×${qty}</span>` : ""}
    </div>`;
  };

  /** 稀有度：挂在「类型 · 分类」同一排最右（设置里关掉就不显示） */
  const rarityHtml = () => {
    let show = true;
    try { show = game.settings.get("limbusCompany_FVTT", "showRarity"); } catch { /* 设置未注册 */ }
    const key = sys.rarity;
    if (!show || !key) return "";
    const cfg   = CONFIG.LIMBUSCOMPANY ?? {};
    const label = cfg.RARITY_LABELS?.[key];
    if (!label) return "";
    const color = cfg.RARITY_COLORS?.[key] ?? "#E8CAA1";
    return `<span class="tce-rarity" style="color:${color}">${label}</span>`;
  };

  /** 页脚：装备＝星芒 + 眼；其余只有眼 */
  const footerHtml = (isEquip) => `
    <div class="tc-footer tce-footer">
      ${isEquip ? `<img src="${ICON_BASE}Starlight.webp" class="tc-starlight-icon" alt="星芒">
        <span class="tc-stellar-cost">${sys.stellarCost ?? 0}</span>` : ""}
      <span class="tce-foot-sep"></span>
      <img src="${ICON_BASE}眼.webp" class="tc-eye-icon" alt="眼">
      <span class="tc-eye-cost">${sys.cost ?? 0}</span>
    </div>`;
  const stellarCost  = sys.stellarCost ?? 0;
  const tags = (Array.isArray(sys.tags) ? sys.tags : String(sys.tags ?? "").split("/"))
    .map(t => String(t).trim()).filter(Boolean);
  const descText     = linkifyHtml(sys.effect ?? sys.description ?? sys.effectDesc ?? "");

  if (item.type === "equipment") {
    const fmt = v => { const n = Number(v) || 0; return `${n > 0 ? "+" : ""}${n}`; };
    const modRows = [];
    if (sys.subtype === "upper") {
      modRows.push(`<div class="modifier-row">
        <img src="systems/limbusCompany_FVTT/assets/icons/Base_icon/slash.webp" class="mod-icon" alt="斩"><span class="resist-display">${sys.resistanceAdj?.slash ?? "1.0"}</span>
        <img src="systems/limbusCompany_FVTT/assets/icons/Base_icon/blunt.webp" class="mod-icon" alt="打"><span class="resist-display">${sys.resistanceAdj?.blunt ?? "1.0"}</span>
        <img src="systems/limbusCompany_FVTT/assets/icons/Base_icon/pierce.webp" class="mod-icon" alt="突"><span class="resist-display">${sys.resistanceAdj?.pierce ?? "1.0"}</span>
      </div>`);
      modRows.push(`<div class="modifier-row"><img src="systems/limbusCompany_FVTT/assets/icons/Base_icon/Defense_Level.webp" class="mod-icon" alt="DEF"><span class="mod-val">${fmt(sys.defAdj)}</span></div>`);
    } else {
      if (sys.subtype !== "lower") modRows.push(`<div class="modifier-row"><img src="systems/limbusCompany_FVTT/assets/icons/Base_icon/Offense_Level.webp" class="mod-icon" alt="ATK"><span class="mod-val">${fmt(sys.atkAdj)}</span></div>`);
      modRows.push(`<div class="modifier-row"><img src="systems/limbusCompany_FVTT/assets/icons/Base_icon/Defense_Level.webp" class="mod-icon" alt="DEF"><span class="mod-val">${fmt(sys.defAdj)}</span></div>`);
      if (sys.subtype !== "upper") modRows.push(`<div class="modifier-row"><img src="systems/limbusCompany_FVTT/assets/icons/Base_icon/Speed.webp" class="mod-icon" alt="SPD"><span class="mod-val">${fmt(sys.speedAdj)}</span></div>`);
    }
    const tagsHtml = tags.map(t => `<span class="tc-skill-tag">${t}</span>`).join("");
    // 排版顺序：名称 → 类型·分类·稀有度 → 修正值 → 标签 → 金线 → 描述 → 金线 → 页脚
    return _wireCardInteractivity($(`<div class="limbus-title-card limbus-title-card-equip">
      ${headerHtml()}
      <div class="tce-info-row">
        <div class="tce-info-left">
          <div class="tce-subrow">
            <span class="tce-subtype">${_subtypeLabel(sys.subtype ?? item.type)}</span>
            ${sys.category ? `<span class="tce-category">${sys.category}</span>` : ""}
            ${rarityHtml()}
          </div>
          ${modRows.length ? `<div class="tce-modifiers">${modRows.join("")}</div>` : ""}
          ${tagsHtml ? `<div class="tce-tags">${tagsHtml}</div>` : ""}
        </div>
      </div>
      <div class="tc-gold-divider-skill"></div>
      <div class="tc-desc tce-desc">${descText}</div>
      <div class="tc-gold-divider-skill"></div>
      ${footerHtml(true)}
    </div>`));
  }

  // 消耗品 / 材料 / 容器 / 技能书 / 配方表 — 简单卡片
  // 排版顺序：名称(×N) → 类型·分类·稀有度 → 容量/内部网格 → 标签 → 金线 → 描述 → 金线 → 页脚(眼)
  const typeLabel = typeLabels[item.type] ?? item.type;
  const tagsHtml  = tags.map(t => `<span class="tc-skill-tag">${t}</span>`).join("");
  const capW = sys.capacity?.w ?? 1, capH = sys.capacity?.h ?? 1;
  const gridStr = (item.type === "container" && sys.gridSize)
    ? `　内部 ${sys.gridSize.width ?? 0}×${sys.gridSize.height ?? 0}` : "";
  return _wireCardInteractivity($(`<div class="limbus-title-card limbus-title-card-equip">
    ${headerHtml()}
    <div class="tce-info-row">
      <div class="tce-info-left">
        <div class="tce-subrow">
          <span class="tce-subtype">${typeLabel}</span>
          ${sys.category ? `<span class="tce-category">${sys.category}</span>` : ""}
          ${rarityHtml()}
        </div>
        <div class="tce-subrow">
          <span class="tce-category">容量 ${capW}×${capH}${gridStr}</span>
        </div>
        ${tagsHtml ? `<div class="tce-tags">${tagsHtml}</div>` : ""}
      </div>
    </div>
    <div class="tc-gold-divider-skill"></div>
    <div class="tc-desc tce-desc">${descText}</div>
    <div class="tc-gold-divider-skill"></div>
    ${footerHtml(false)}
  </div>`));
}

function _parseGridSize(str) {
  const parts = String(str).toLowerCase().split(/[x×]/);
  const cols  = parseInt(parts[0]) || 6;
  const rows  = parseInt(parts[1]) || 6;
  return [cols, rows];
}

function _parseModifiers(sys) {
  const mods = [];
  if (sys.atkAdj)   mods.push({ type: "atk",   label: "攻击",    value: sys.atkAdj });
  if (sys.defAdj)   mods.push({ type: "def",    label: "防御",    value: sys.defAdj });
  if (sys.speedAdj) mods.push({ type: "speed",  label: "速度",    value: sys.speedAdj });
  if (sys.subtype === "upper") {
    if (sys.resistanceAdj?.slash)  mods.push({ type: "rSlash",  label: "斩击",  value: sys.resistanceAdj.slash });
    if (sys.resistanceAdj?.blunt)  mods.push({ type: "rBlunt",  label: "打击",  value: sys.resistanceAdj.blunt });
    if (sys.resistanceAdj?.pierce) mods.push({ type: "rPierce", label: "突刺",  value: sys.resistanceAdj.pierce });
  }
  return mods;
}

function _parseSinCosts(sinCost) {
  if (Array.isArray(sinCost)) return sinCost;
  // Legacy: might be object
  return Object.entries(sinCost).map(([sin, amount]) => ({ sin, amount }));
}

function _parseResistanceChanges(egoResistanceChange) {
  if (Array.isArray(egoResistanceChange)) return egoResistanceChange;
  return Object.entries(egoResistanceChange).map(([sin, value]) => ({ sin, value }));
}

/* ─── Activity 编辑器 V2 辅助函数 ────────────────────────────────────────── */

function _esc(s) { return String(s ?? "").replace(/"/g, "&quot;"); }
