import { sameLevel } from "./scene-level.mjs";
/**
 * clash.mjs — 对抗流程管理器
 * 全流程：发起对抗 → 聊天框 → 进行对抗确认 → 进行对抗 → 拼点结算 → 承受
 */

import { normalizeActivityTrigger } from "./activity-trigger.mjs";
import { isUnit } from "./actor-types.mjs";
import { damagePatch, isCreature } from "./npc.mjs";
import { SANITY, clampSanity } from "./sanity.mjs";
import { SinResourceHUD } from "./sin-resource-hud.mjs";
import { ClashTotalFX }   from "./clash-total-fx.mjs";
import { skillPanel } from "./clash-overlay.mjs";
import { TokenActions } from "./token-actions.mjs";
import { ClashKnockback } from "./knockback.mjs";
import { effectRef } from "./vfx/lab-library.mjs";
import { ClashVFX }       from "./clash-vfx.mjs";
import { activeVariantPrefix } from "../documents/item.mjs";
import {
  CustomBuffRegistry, resolveBuffHandler, FieldResourceRegistry,
  isTremorFamilyType, TREMOR_BASE_TYPE, TREMOR_DEPENDENT_TYPES,
} from "./custom-buffs.mjs";

export class ClashManager {
  static _egoSanityAfterCost(current, cost) {
    return clampSanity(current - cost);
  }


  /** 罪孽 → 技能边框图文件名前缀（见 _skillFrameIcon） */
  static SIN_FRAME_NAME = {
    wrath: "Wrath", lust: "Lust", sloth: "Sloth", gluttony: "Gluttony",
    gloom: "Gloom", pride: "Pride", envy: "Envy",
  };

  /**
   * 基础特殊类 BUFF：不存在"0层"或"0级"的这类 BUFF，_addBuff 会把传入的
   * 0 层数/0 强度自动订正为 1（见 _addBuff 内的判定）。
   * @type {Set<string>}
   */
  static ZERO_DEFAULT_BUFF_TYPES = new Set(["burn", "bleed", "rupture", "tremor", "sinking", "breathing"]);

  /* ─── 工具函数 ─────────────────────────────────────────────────────────── */

  /**
   * 将效果值解析为数字。若 val 包含骰子公式（如 "1D6+2"），则通过 Roll 求值；
   * 否则直接转换为 Number。
   * @param {string|number} val
   * @returns {Promise<number>}
   */
  static async _evalValue(val) {
    if (val === undefined || val === null || val === "") return 0;
    const n = Number(val);
    if (!Number.isNaN(n)) return n;
    // 包含骰子公式，用 Foundry Roll 求值
    try {
      const roll = new Roll(String(val));
      await roll.evaluate();
      return roll.total ?? 0;
    } catch (e) {
      console.warn("ClashManager._evalValue: 无法解析值", val, e);
      return 0;
    }
  }

  /**
   * 解析"相关数值"字段的符号语义：
   * - 无符号纯数字（如 "3"）→ 绝对赋值（mode:"absolute"）
   * - 带显式符号（如 "+3" / "-3"）→ 相对调整（mode:"relative"）
   * - 骰子公式（如 "1D4+2"）或其他表达式 → 始终视为相对调整
   * - 旧数据缺少 value 字段时，回退使用 intensity（数字），保持相对调整语义
   * @param {string|number} value
   * @param {number} [intensity]
   * @returns {Promise<{mode: "absolute"|"relative", value: number}>}
   */
  static async _evalSignedValue(value, intensity) {
    if (value === undefined || value === null) {
      return { mode: "relative", value: Math.round(Number(intensity ?? 0)) || 0 };
    }
    const str = String(value).trim();
    if (str === "") return { mode: "relative", value: 0 };
    const m = /^([+-]?)(\d+(?:\.\d+)?)$/.exec(str);
    if (m) {
      const [, sign, num] = m;
      const n = Number(num);
      if (sign === "") return { mode: "absolute", value: Math.round(n) };
      return { mode: "relative", value: Math.round(sign === "-" ? -n : n) };
    }
    const evaluated = Math.round(await ClashManager._evalValue(str));
    return { mode: "relative", value: evaluated };
  }

  static _catIcon(cat) {
    return CONFIG.LIMBUSCOMPANY?.CATEGORY_ICON_PATHS?.[cat] ?? "";
  }

  static _catLabel(cat) {
    return CONFIG.LIMBUSCOMPANY?.CATEGORY_LABELS_ZH?.[cat] ?? cat ?? "";
  }

  static _sinLabel(sinType) {
    return CONFIG.LIMBUSCOMPANY?.SIN_LABELS_ZH?.[sinType] ?? sinType ?? "";
  }

  /**
   * 技能边框图路径：assets/icons/Skill/{罪孽首字母大写}_lv{等级}.webp。
   * 注意这些是【中空边框】而非技能图本身——技能自身的图用 item.img 垫在底层，
   * 边框叠在其上（基础技能为七边形框，EGO 为圆环框 E.G.O.webp）。
   * 目前由快捷 HUD 使用；拼点选择器改用方形图 + 罪孽色描边，不走边框图。
   * @param {Item|null} item
   * @returns {string} 图片路径；item 为空时返回空串
   */
  /**
   * 找出某个角色对应的「骰主」用户——DiceSoNice 以该用户的骰子皮肤渲染，
   * 这样对抗时能一眼分清哪堆骰子是谁的。
   * 优先：把该角色设为「所选角色」的玩家 → 拥有该角色 OWNER 权限的玩家 → 当前用户。
   */
  static _diceUserFor(actor) {
    if (!actor) return game.user;
    const users  = game.users?.contents ?? [];
    const byChar = users.find(u => !u.isGM && u.character?.id === actor.id);
    if (byChar) return byChar;
    const owner  = users.find(u => !u.isGM && actor.testUserPermission?.(u, "OWNER"));
    return owner ?? game.user;
  }

  /**
   * 同时播放多组骰子动画，各自使用其拥有者的 DSN 皮肤。
   * @param {{roll: Roll, actor: Actor}[]} entries
   */
  static async _showDice(entries = []) {
    if (!game.dice3d) return;
    const jobs = entries
      .filter(e => e?.roll)
      .map(e => game.dice3d
        .showForRoll(e.roll, ClashManager._diceUserFor(e.actor), true, null, false)
        .catch(() => {}));
    if (jobs.length) await Promise.all(jobs);
  }

  /**
   * 组装 TOTAL 演出用的分段。第一项是骰值（骰子动画停下时定格的数），
   * 其余依次为手动加值与各 BUFF 修正，累加结果与 _computeResolution 的
   * 有效骰数完全一致（atkTotal + diceMod + lvBonus / defTotal + diceMod + pwrMod + lvBonus）。
   *
   * @param {object} o
   * @param {Actor}  o.actor      本方角色
   * @param {Actor}  o.opponent   对方角色（算等级差）
   * @param {Roll} [o.roll] 已掷出的实际骰面，仅用于逐骰演出
   * @param {number} o.rollTotal  掷骰总点数（含手动加值）
   * @param {number} o.bonus      手动加值
   * @param {string} o.baseFormula 骰子公式（作为骰值那条的名字，如 "3D6"）
   * @param {string} o.category   本次使用技能的分类
   * @param {boolean} o.isDefender 是否为防守方
   * @returns {{name:string, value:number}[]}
   */
  static _buildTotalParts({ actor, opponent, roll, rollTotal = 0, bonus = 0, baseFormula = "",
                            category = "", counterType = "", sinType = "",
                            isDefender = false, includeClashPower = true }) {
    const gs = (a, t) => ClashManager._getBuffVal(a, t).stacks;
    const parts = [{ name: baseFormula || "骰值", value: (rollTotal ?? 0) - (bonus ?? 0) }];
    // 技能公式只有一组骰（NdF+B 或 B-NdF）。只传有效骰面，不把 Roll 文档发给其他客户端。
    const dice = roll?.dice;
    if (dice?.length === 1 && Array.isArray(dice[0].results)) {
      const pips = dice[0].results
        .filter(r => r.active !== false && !r.discarded && !r.rerolled)
        .map(r => r.count ?? r.result);
      if (pips.length && pips.every(Number.isFinite)) parts[0].pips = pips;
    }
    if (bonus) parts.push({ name: "加值", value: bonus });
    if (!actor) return parts;

    const ALL_DEF_CATS = new Set(["dodge", "block", "counter", "clashBlock", "clashCounter"]);
    const DEF_LEVEL_CATS = new Set(["dodge", "block", "clashBlock"]);
    const isDefCat = isDefender && ALL_DEF_CATS.has(category);

    // 骰数类 BUFF：守备技能看忍耐/破绽，其余看强壮/虚弱
    const push = (label, v) => { if (v) parts.push({ name: label, value: v }); };
    if (isDefCat) {
      push("忍耐", gs(actor, "endure"));
      push("破绽", -gs(actor, "breach"));
    } else {
      push("强壮", gs(actor, "strong"));
      push("虚弱", -gs(actor, "weak"));
    }
    // 承受（单方面攻击）不拼点，拼点威力↑↓不计入
    if (includeClashPower) push("拼点威力", gs(actor, "clashPowerUp") - gs(actor, "clashPowerDown"));

    // 条件威力（斩/打/突 + 七宗罪各一对）：本骰对得上才计入，攻守骰都吃
    for (const p of ClashManager._condPowerParts(actor, { category, counterType, sinType })) {
      parts.push(p);
    }

    // 等级差：每 3 级 +1，仅高的一方获得
    if (opponent) {
      const myLv = (isDefender && DEF_LEVEL_CATS.has(category))
        ? ClashManager._effDefLv(actor) : ClashManager._effAtkLv(actor);
      const oppCat = isDefender ? "" : category;
      const oppLv  = (!isDefender && DEF_LEVEL_CATS.has(oppCat))
        ? ClashManager._effDefLv(opponent) : ClashManager._effAtkLv(opponent);
      push("等级差", Math.floor(Math.max(0, myLv - oppLv) / 3));
    }
    return parts;
  }

  /**
   * 与 _showDice 相同，但不等待——返回每一项各自的 Promise，
   * 供 TOTAL 分别控制双方的揭骰时间，不中断 Dice So Nice 动画。
   */
  static _showDiceEach(entries = []) {
    if (!game.dice3d) return entries.map(() => Promise.resolve());
    return entries.map(e => {
      // 只有真正的 Roll 才喂给 DiceSoNice——委托 GM 结算时防守骰可能只是
      // 一个 { total } 的替身对象，丢进去会在 DiceNotation 里炸
      const roll = e?.roll;
      if (!roll || !Array.isArray(roll.dice)) return Promise.resolve();
      try {
        return game.dice3d.showForRoll(roll, ClashManager._diceUserFor(e.actor), true, null, false)
          .catch(() => {});
      } catch (err) {
        console.warn("[ClashManager] DiceSoNice 播放失败，已跳过:", err);
        return Promise.resolve();
      }
    });
  }

  static _skillFrameIcon(item) {
    if (!item) return "";
    const base = "systems/limbusCompany_FVTT/assets/icons/Skill/";
    const sys  = item.system ?? {};
    if (sys.type === "ego") return `${base}E.G.O.webp`;
    const sinName = ClashManager.SIN_FRAME_NAME[sys.sinType];
    const lv      = Math.max(1, Math.min(3, sys.level ?? 1));
    return sinName ? `${base}${sinName}_lv${lv}.webp` : `${base}Normalsin.webp`;
  }

  static _sinColor(sinType) {
    return CONFIG.LIMBUSCOMPANY?.SIN_COLORS?.[sinType] ?? "#E8CAA2";
  }

  static _parseResistance(resStr) {
    if (!resStr) return 1.0;
    const m = String(resStr).match(/x?([0-9.]+)/i);
    return m ? parseFloat(m[1]) : 1.0;
  }

  /**
   * 返回角色的实际物理抗性（含上装 resistanceAdj 覆盖），
   * 与 actor-sheet.mjs getData() 中 displayResistances 逻辑完全一致。
   */
  static _getEffectiveResistances(actor) {
    const sys          = actor?.system ?? {};
    // 陷入混乱时，物理抗性强制提升（优先级最高，无视装备；仅本回合生效的混乱才计入）
    const buffs = (sys.buffs ?? []).filter(b => b.whenAdded !== "下回合");
    if (buffs.some(b => b.type === "chaos_double_plus")) return { slash: "x3.0", blunt: "x3.0", pierce: "x3.0" };
    if (buffs.some(b => b.type === "chaos_plus"))        return { slash: "x2.5", blunt: "x2.5", pierce: "x2.5" };
    if (buffs.some(b => b.type === "chaos"))             return { slash: "x2.0", blunt: "x2.0", pierce: "x2.0" };
    const equippedItems = Object.values(sys.equipment ?? {})
      .map(id => (id ? actor.items.get(id) : null))
      .filter(item => item?.type === "equipment");
    const upper = equippedItems.find(eq => eq.system?.subtype === "upper");
    const base = upper?.system?.resistanceAdj
      ? {
          slash:  upper.system.resistanceAdj.slash  ?? sys.resistances?.slash  ?? "x1.0",
          blunt:  upper.system.resistanceAdj.blunt  ?? sys.resistances?.blunt  ?? "x1.0",
          pierce: upper.system.resistanceAdj.pierce ?? sys.resistances?.pierce ?? "x1.0",
        }
      : {
          slash:  sys.resistances?.slash  ?? "x1.0",
          blunt:  sys.resistances?.blunt  ?? "x1.0",
          pierce: sys.resistances?.pierce ?? "x1.0",
        };
    // 自定义 BUFF modifyResistances 钩子：允许注册的 BUFF 修改物理抗性
    // 钩子签名：modifyResistances(actor, buff, res) → 返回新的 res 对象或直接原地修改
    for (const buff of buffs) {
      const handler = resolveBuffHandler(buff);
      if (typeof handler?.modifyResistances === "function") {
        const result = handler.modifyResistances(actor, buff, base);
        if (result && typeof result === "object") Object.assign(base, result);
      }
    }
    return base;
  }

  static _getBuff(actor, type) {
    // 只取"本回合"有效的 BUFF；"下回合"的尚未生效，不参与本回合计算
    return (actor?.system?.buffs ?? []).find(b => b.type === type && b.whenAdded !== "下回合") ?? null;
  }

  /**
   * 安全更新文档：若当前用户无权限，通过 socket 委托 GM 执行。
   * 用于跨所有权的 Actor/Item 更新（如攻击方客户端更新防御方 Actor/Item）。
   */
  static async _safeDocUpdate(doc, data, options = {}) {
    if (!doc) return;
    if (doc.canUserModify?.(game.user, "update")) {
      return doc.update(data, options);
    }
    game.socket?.emit("system.limbusCompany_FVTT", {
      type: "gmDocUpdate",
      uuid: doc.uuid,
      data,
      options,
    });
  }

  /**
   * 安全删除文档：若当前用户无权限，通过 socket 委托 GM 执行。
   * 与 _safeDocUpdate 成对——玩家把营地容器里的物品取走时，
   * 源物品属于营地 Actor，玩家删不掉，只能请 GM 代劳。
   */
  static async _safeDocDelete(doc) {
    if (!doc) return;
    if (doc.canUserModify?.(game.user, "delete")) {
      return doc.delete();
    }
    game.socket?.emit("system.limbusCompany_FVTT", {
      type: "gmDocDelete",
      uuid: doc.uuid,
    });
  }

  /**
   * 广播【流血/烧伤/破裂/沉沦/震颤】跳动伤害事件给所有已注册的场地资源。
   * 由 _processBleed / triggerBuff 效果分支 / 承伤结算中破裂沉沦震颤三处调用。
   * @param {string} buffType        跳动的状态 type（bleed/burn/rupture/sinking/tremor）
   * @param {number} intensity       该状态的强度
   * @param {number} [stacksConsumed=1] 本次消耗的层数
   */
  static async _tickFieldResources(buffType, intensity, stacksConsumed = 1) {
    for (const [name, def] of FieldResourceRegistry) {
      if (typeof def.onStatusTick !== "function") continue;
      // 只有已激活的场地资源才响应自动跳动事件——避免"血宴"这类靠背景标签
      // （triggerBackgroundTags，在 combatStart 时判定是否有对应背景在场）才
      // 出现的场地资源，因为任何角色触发一次流血/烧伤等跳动伤害就被无条件
      // 唤醒。显式的 Activity 效果「公用场地」仍可正常直接激活/操作，不受影响。
      if (!SinResourceHUD.isFieldResourceActive(name)) continue;
      try {
        await def.onStatusTick({
          buffType, intensity, stacksConsumed, name,
          addStacks: (delta) => SinResourceHUD.addFieldResourceStacks(name, delta),
        });
      } catch (err) {
        console.error(`ClashManager: 场地资源【${name}】onStatusTick 执行出错`, err);
      }
    }
  }

  /**
   * 本骰的**物理分类**（斩/打/突）。
   * 攻击骰直接看 category；守备骰里只有【反击】【可拼点反击】带物理类型，
   * 看 counterType；闪避与格挡没有物理类型，返回空串。
   */
  static _physCatOf({ category = "", counterType = "" } = {}) {
    if (["slash", "blunt", "pierce"].includes(category)) return category;
    if (category === "counter" || category === "clashCounter") return counterType || "";
    return "";
  }

  /**
   * 【条件威力】BUFF 的有效骰数修正：与强壮/虚弱同为每层 ±1，
   * 但只有本骰的物理分类 / 罪孽对得上才计入（见 config 的 COND_POWER_BUFFS）。
   * 攻击骰与守备骰都吃，含反击与可拼点反击。
   * @returns {{name:string, value:number}[]} 明细（供 TOTAL 分段展示，无修正则为空数组）
   */
  static _condPowerParts(actor, meta = {}) {
    if (!actor) return [];
    const M = CONFIG.LIMBUSCOMPANY?.COND_POWER_BUFFS ?? {};
    const gs = (t) => ClashManager._getBuffVal(actor, t).stacks;
    const keys = [ClashManager._physCatOf(meta), meta.sinType ?? ""];
    const parts = [];
    for (const key of keys) {
      const d = M[key];
      if (!d) continue;
      const up = gs(d.up), down = gs(d.down);
      if (up)   parts.push({ name: `${d.label}威力提升`, value:  up });
      if (down) parts.push({ name: `${d.label}威力降低`, value: -down });
    }
    return parts;
  }

  /** 上面那些明细的合计值（结算用） */
  static _condPowerMod(actor, meta = {}) {
    return ClashManager._condPowerParts(actor, meta).reduce((s, p) => s + p.value, 0);
  }

  static _getBuffVal(actor, type) {
    const b = ClashManager._getBuff(actor, type);
    return { intensity: b?.intensity ?? 0, stacks: b?.stacks ?? 0 };
  }

  /**
   * 自定义 BUFF 对攻击/防御等级的修正合计。
   * 钩子签名：modifyLevels(actor, buff) → { atk, def }（两者均可省略）
   */
  static _customLevelMod(actor) {
    const out = { atk: 0, def: 0 };
    // 只统计"本回合"生效的 BUFF，与 _getBuff 的口径一致
    const buffs = (actor?.system?.buffs ?? []).filter(b => b.whenAdded !== "下回合");
    for (const buff of buffs) {
      const handler = resolveBuffHandler(buff);
      if (typeof handler?.modifyLevels !== "function") continue;
      const r = handler.modifyLevels(actor, buff) ?? {};
      out.atk += Number(r.atk ?? 0);
      out.def += Number(r.def ?? 0);
    }
    return out;
  }

  /** 有效攻击等级（含装备 atkAdj + atk.extra + BUFF 层数） */
  static _effAtkLv(actor) {
    if (!actor) return 0;
    const sys = actor.system ?? {};
    const equipAdj = Object.values(sys.equipment ?? {})
      .map(id => id ? actor.items.get(id) : null)
      .filter(item => item?.type === "equipment")
      .reduce((s, eq) => s + Number(eq.system?.atkAdj ?? 0), 0);
    const gs = (t) => ClashManager._getBuffVal(actor, t).stacks;
    return (sys.atk?.base ?? 0) + (sys.atk?.extra ?? 0) + equipAdj
         + gs("atkLevelUp") - gs("atkLevelDown")
         + ClashManager._customLevelMod(actor).atk;
  }

  /** 有效防御等级（含装备 defAdj + def.extra + BUFF 层数） */
  static _effDefLv(actor) {
    if (!actor) return 0;
    const sys = actor.system ?? {};
    const equipAdj = Object.values(sys.equipment ?? {})
      .map(id => id ? actor.items.get(id) : null)
      .filter(item => item?.type === "equipment")
      .reduce((s, eq) => s + Number(eq.system?.defAdj ?? 0), 0);
    const gs = (t) => ClashManager._getBuffVal(actor, t).stacks;
    return (sys.def?.base ?? 0) + (sys.def?.extra ?? 0) + equipAdj
         + gs("defLevelUp") - gs("defLevelDown")
         + ClashManager._customLevelMod(actor).def;
  }

  /**
   * 减少 BUFF 层数，归零时自动移除。
   * 优先调用 actor.reduceBuffStacks（如已定义），否则直接写 system.buffs。
   */
  static async _reduceBuffStacks(actor, type, amount = 1) {
    if (!actor) return;
    const before = ClashManager._getBuff(actor, type);
    const notify = async () => {
      const after = ClashManager._getBuff(actor, type);
      await ClashManager._dispatchBuffChange(actor, "onBuffLost", {
        type, amount, stacks: after?.stacks ?? 0, removed: !after,
      });
    };
    if (typeof actor.reduceBuffStacks === "function") {
      const r = await actor.reduceBuffStacks(type, amount, before?.id);
      if (before) await notify();
      return r;
    }
    // 兜底：直接操作 buffs 数组
    const buffs = [...(actor.system?.buffs ?? [])];
    const idx   = before ? buffs.indexOf(before) : buffs.findIndex(b => b.type === type);
    if (idx === -1) return;
    const next = Math.max(0, (buffs[idx].stacks ?? 1) - amount);
    const keepAtZero = resolveBuffHandler(buffs[idx])?.keepAtZero ?? false;
    if (next <= 0 && !keepAtZero) buffs.splice(idx, 1);
    else                          buffs[idx] = { ...buffs[idx], stacks: next };
    await ClashManager._safeDocUpdate(actor, { "system.buffs": buffs });
    await notify();
  }

  /**
   * 减少 BUFF 强度（如"每消耗4级【呼吸法】"），强度和层数都归零才自动移除。
   * 优先调用 actor.reduceBuffIntensity（如已定义），否则直接写 system.buffs。
   */
  static async _reduceBuffIntensity(actor, type, amount = 1) {
    if (!actor) return;
    if (typeof actor.reduceBuffIntensity === "function") {
      return actor.reduceBuffIntensity(type, amount);
    }
    // 兜底：直接操作 buffs 数组
    const buffs = [...(actor.system?.buffs ?? [])];
    const idx   = buffs.findIndex(b => b.type === type);
    if (idx === -1) return;
    const next   = Math.max(0, (buffs[idx].intensity ?? 0) - amount);
    const stacks = buffs[idx].stacks ?? 0;
    const keepAtZero = resolveBuffHandler(buffs[idx])?.keepAtZero ?? false;
    if (next <= 0 && stacks <= 0 && !keepAtZero) buffs.splice(idx, 1);
    else                                         buffs[idx] = { ...buffs[idx], intensity: next };
    return ClashManager._safeDocUpdate(actor, { "system.buffs": buffs });
  }

  /** 将 BUFF 类型键转换为中文显示名称。 */
  /** 返回 actor 装备格中所有已装入的物品（slot0–slot8）。 */
  /**
   * 「已装备」前置的匹配：名称 / 标签 / 分类三个筛选条件都是可选的，
   * 填了的才检查，多个同时填则需全部命中（AND）。
   * @param {Item}   item 装备格里的物品
   * @param {object} pre  { equipName, equipTag, equipCategory }
   */
  static _matchEquipFilter(item, pre) {
    if (!item) return false;
    const name = String(pre?.equipName ?? "").trim();
    const tag  = String(pre?.equipTag ?? "").trim();
    const cat  = String(pre?.equipCategory ?? "").trim();
    if (name && item.name !== name) return false;
    if (cat  && String(item.system?.category ?? "").trim() !== cat) return false;
    if (tag) {
      if (!ClashManager._itemTags(item).includes(tag)) return false;
    }
    // 三个都没填 = 只要装备格里有东西就算
    return true;
  }

  /**
   * 取装备格里指定部位的装备（武器/上装/下装/饰品）。
   * 部位用 subtype 判定；武器/饰品可能有多件，返回全部。
   * @param {Actor}  actor
   * @param {string} slot  weapon / upper / lower / accessory；空 = 不限部位
   */
  static _getEquippedBySlot(actor, slot) {
    const list = ClashManager._getEquippedItems(actor);
    if (!slot) return list;
    return list.filter(it => (it.system?.subtype ?? "") === slot);
  }

  /**
   * 【范围修改】的落点：当前**已装备的武器**。
   * 多把武器时优先取已激活（isActive）的那把，没有激活标记就取第一把。
   */
  static _activeWeaponOf(actor) {
    const weapons = ClashManager._getEquippedBySlot(actor, "weapon");
    if (!weapons.length) return null;
    return weapons.find(w => w.system?.isActive) ?? weapons[0];
  }

  /** 该角色装备格里符合条件的装备件数 */
  static _countEquipped(actor, pre) {
    return ClashManager._getEquippedItems(actor)
      .filter(it => ClashManager._matchEquipFilter(it, pre)).length;
  }

  static _getEquippedItems(actor) {
    if (!actor) return [];
    const eq = actor.system?.equipment ?? {};
    const items = [];
    for (let i = 0; i < 9; i++) {
      const id   = eq[`slot${i}`];
      const item = id ? actor.items.get(id) : null;
      if (item) items.push(item);
    }
    return items;
  }

  /**
   * 【跳动伤害】的统一落地（与烧伤/流血同一条道）。
   *
   * 与 _applyAndSendTake（攻击伤害）的区别——这才是"DOT 不触发 DOT"的落点：
   *   · **不**吃护盾，**不**触发【破裂】【沉沦】，**不**发独立的承受聊天卡
   *   · **不**广播 onAllyHpDamage（那条只认"承受结算"出来的攻击伤害）
   *   · 仍走 applyTickDamageMods（BUFF 的伤害修正 / 生命值下限保护）
   *   · 仍检查混乱阈值 —— 与烧伤、流血保持一致
   *
   * @param {string} source 伤害来源标识，透传给 modifyIncomingDamage / beforeChaos
   * @returns {Promise<number>} 实际掉的血量
   */
  static async _applyTickDamage(actor, amount, { source = "tick", category, sinType, hpAfterHit } = {}) {
    if (!actor || !(amount > 0)) return 0;
    const mods  = ClashManager.applyTickDamageMods(actor, amount, source);
    const dmg   = Math.max(0, Math.round(mods.damage));
    if (dmg <= 0) return 0;
    // 承受中触发时，GM 代理的主伤害可能尚未同步。用主伤害后的体力接着算，混乱由外层合并判定。
    const oldHp = hpAfterHit ?? actor.system?.hp?.value ?? 0;
    const newHp = ClashManager.applyHpFloor(oldHp, oldHp - dmg, mods.hpFloor);
    if (newHp >= oldHp) return 0;
    await ClashManager._safeDocUpdate(actor, damagePatch(actor, newHp, category, sinType));
    if (hpAfterHit == null && actor.checkAndTriggerChaos) {
      await actor.checkAndTriggerChaos(newHp, oldHp, { silent: true, source });
    }
    return oldHp - newHp;
  }

  /** 受击、技能和手动触发共用。调用方消耗层数，多层触发仍按一次强度结算忧郁。 */
  static async applySinking(actor, intensity, { stacks = 1, hpAfterHit } = {}) {
    const hasSanity = actor.hasSanity ?? !isCreature(actor);
    const sanityDmg = hasSanity ? intensity * stacks : 0;
    const oldSan = actor.system.sanity?.value ?? SANITY.base;
    // 只有沉沦判定视为理智下限，不写入非理智角色的理智值，也不触发恐慌。
    const newSan = hasSanity ? clampSanity(oldSan - sanityDmg) : SANITY.min;
    if (sanityDmg > 0) {
      if (typeof actor.setSanity === "function") await actor.setSanity(newSan);
      else await ClashManager._safeDocUpdate(actor, { "system.sanity.value": newSan });
    }
    let sinkingGloomDmg = 0;
    if (newSan === SANITY.min && intensity > 0 && stacks > 0) {
      const mult = ClashManager._parseResistance(actor.system.egoResistances?.gloom);
      sinkingGloomDmg = await ClashManager._applyTickDamage(actor, Math.round(intensity * mult), {
        source: "sinking", sinType: "gloom", hpAfterHit,
      });
    }
    return { sanityDmg, sinkingGloomDmg, oldSan, newSan };
  }

  static _sinkingRows({ sanityDmg, sinkingGloomDmg }) {
    const rows = [];
    if (sanityDmg) rows.push({ k: "沉沦触发", v: `${sanityDmg} 点侵蚀度（理智 −${sanityDmg}）` });
    if (sinkingGloomDmg) {
      const reason = sanityDmg ? "理智见底，额外承受" : "承受";
      rows.push({ k: "沉沦触发", v: `${reason} <b>${sinkingGloomDmg}</b> 点【忧郁】伤害` });
    }
    return rows;
  }

  /**
   * 【受到攻击】的队伍广播：任一友方（含受伤者自己）被打掉体力时，通知**本队所有人**
   * 身上带 onAllyHpDamage 钩子的 BUFF。
   *
   * 与 onTakeDamage 的区别：onTakeDamage 只通知受伤者自己身上的 BUFF，
   * 这个通知的是整队——用于「友方受到攻击时我获得…」这类挂在别人身上也生效的 BUFF。
   *
   * **只在攻击伤害上广播**（对抗、反击、承受、容量扩散、追加伤害），
   * 烧伤/流血/破裂这类跳动伤害不算"受到攻击"，不走这里。
   *
   * 边界（都是有意为之，别再往回补）：
   * · 【破裂】的附加固定伤害**算**——它并进了主伤害的 totalDmg，本来就在 amount 里
   * · 【沉沦】理智见底追加的忧郁伤害**不算**——那更像沉沦自己的跳动伤害，
   *   它在本方法调用之后才扣 HP，不计入 amount
   * · 效果编辑器的 hpAdj、以 HP 为代价的 attribute 消耗**都不算**（不是挨打）
   * · 非 linked token 的 HP 镜像同步不是第二次伤害事件，不要在那里再广播一遍
   *
   * @param {Actor} victim   实际掉血的人
   * @param {number} amount  实际掉的血量（护盾吸收、下限保护之后的真实数字；0 不广播）
   * @param {Actor|null} attacker 攻击者
   */
  static async _dispatchAllyHpDamage(victim, amount, attacker = null) {
    if (!victim || !(amount > 0)) return;
    const team = await ClashManager._resolveTargets("allTeam", victim, null);
    // 不在任何小队里时至少通知受伤者自己
    const scope = team.length ? team : [victim];
    for (const ally of scope) {
      for (const buff of foundry.utils.deepClone(ally.system?.buffs ?? [])) {
        const handler = resolveBuffHandler(buff);
        if (typeof handler?.onAllyHpDamage !== "function") continue;
        const note = await handler.onAllyHpDamage(ally, buff, {
          victim, amount, attacker,
          addBuff:   (type, i, st, when) => ClashManager._addBuff(ally, type, i, st, when),
          addBuffTo: (tgt, type, i, st, when) => ClashManager._addBuff(tgt, type, i, st, when),
          getBuff:   (type) => ClashManager._getBuff(ally, type),
        });
        // 同上：返回字符串并进当前卡（承受结算那张），处理器不自己发消息
        if (typeof note === "string" && note) {
          const line = [{ trigger: "BUFF触发", itemName: handler.label ?? buff.name ?? buff.type,
                          ownerName: ally.name, msgs: [note] }];
          if (!ClashManager.pushAmbient(line)) await ClashManager._flushActMsgs(line, ally);
        }
      }
    }
  }

  /**
   * [攻击时] 的 BUFF 钩子派发（与 `[攻击时]` Activity 同一时点）。
   * 用于"攻击时把自己转成别的 BUFF"这类效果；返回字符串则并入活动消息。
   * @param {Actor} actor 出这一骰的人
   * @param {Item}  item  本次使用的技能/物品
   */
  static async _dispatchOnAttack(actor, item, ctx) {
    if (!actor) return;
    for (const buff of foundry.utils.deepClone(actor.system?.buffs ?? [])) {
      const handler = resolveBuffHandler(buff);
      if (typeof handler?.onAttack !== "function") continue;
      const note = await handler.onAttack(actor, buff, {
        item,
        category:    item?.system?.category    ?? "",
        counterType: item?.system?.counterType ?? "",
        sinType:     item?.system?.sinType     ?? "",
        addBuff:   (type, i, st, when) => ClashManager._addBuff(actor, type, i, st, when),
        addBuffTo: (tgt, type, i, st, when) => ClashManager._addBuff(tgt, type, i, st, when),
        getBuff:   (type) => ClashManager._getBuff(actor, type),
      });
      if (typeof note === "string" && note) {
        (ctx?._actMsgs ?? []).push({
          trigger: "攻击时",
          itemName: handler.label ?? buff.name ?? buff.type,
          msgs: [note],
        });
      }
    }
  }

  /**
   * [受到伤害时]：只派发受伤者的技能 + 装备格物品的 Activity。
   * BUFF 的 onTakeDamage 钩子归 _applyAndSendTake 管（扣血那一刻触发一次）。
   *
   * @param {Item}  item     受伤方本次用的技能（可能为 null）
   * @param {Actor} actor    受伤的人
   * @param {Actor} attacker 打伤他的人（当前仅保留签名，钩子已移走）
   *
   * @param {object[]} [effectRows] 给了就把结果收进这里（`{k,v}` 触发行），
   *   由承受结算卡以「效果」行呈现——这些效果本就跟着伤害走，
   *   放攻击那条触发时间线（详细信息）里反而对不上。没给则退回 ctx._actMsgs。
   */
  static async _dispatchTakeDamage(item, actor, attacker, ctx, effectRows = null) {
    // 收进 effectRows 时给 Activity 换一个本地收集桶，免得又漏进详细信息
    const actCtx = effectRows ? { ...ctx, _actMsgs: [] } : ctx;

    if (item) await ClashManager._applyActivities(item, "受到伤害时", actCtx);
    for (const eq of ClashManager._getEquippedItems(actor)) {
      await ClashManager._applyActivities(eq, "受到伤害时", actCtx);
    }
    if (effectRows) {
      for (const e of actCtx._actMsgs) {
        for (const m of (e.msgs ?? [])) {
          effectRows.push({ k: "效果", v: `${m}${e.itemName ? ` <span style="color:#6A5A48;">· ${e.itemName}</span>` : ""}` });
        }
      }
    }

    // BUFF 的 onTakeDamage **不在这里跑**：真正扣血的 _applyAndSendTake 里已经有
    // 一份（见「自定义 BUFF onTakeDamage 钩子」那段）。两边都跑的话，一次命中
    // 会触发两遍——【蝶】就会一击扣掉 2 层/2 级。
    // 扣血那一份还能拿到实际伤害与最终 HP，是更准的落点，所以保留那边。
  }

  /**
   * 该物品此刻是否"在场上生效"——决定它的 [反应] 要不要参与检查。
   *
   * · 装备：必须在装备格（slot0~8）里，背包里躺着的不算
   *   （不然谁包里有一件，谁就被问一次）
   * · 技能与其他类型：不作限制。技能不一定装在槽里——【援护防御】专属技能、
   *   由反应/效果调用的衍生技能都是搁在技能列表里备用的，照样要能触发。
   */
  static _isItemInPlay(actor, item) {
    if (!actor || !item) return false;
    if (item.type === "equipment") {
      return ClashManager._getEquippedItems(actor).some(it => it.id === item.id);
    }
    return true;
  }

  /** 对 item 触发 trigger，同时对 ctx.owner 装备格中所有物品也触发同一 trigger。
   *  "受到伤害时" 各路径已单独处理装备格循环，不应使用此方法。 */
  /**
   * 只在一次对抗的第一次交锋结算的效果类型。
   * 它们直接改写技能物品自身（会被持久化），连击时重复执行就会累积。
   */
  static COMBO_ONCE_EFFECTS = new Set([
    "diceAdj", "diceFacesAdj", "baseValue", "weightAdj", "diceTypeChg", "noClashChg",
  ]);

  /**
   * 数值会被「每 N」倍数缩放的效果类型。
   * 倍数为 0（一倍都不够）时，这些效果整条跳过——不然 addBuff 会加 0 层、
   * seismicBlast 会被 Math.max(1,…) 兜底成 1 次，全是错的。
   * 不在这个集合里的效果（diceTypeChg / removeBuff / rangeChg / triggerBuff…）
   * 与倍数无关，0 倍时照常执行。
   */
  static PER_SCALED_EFFECTS = new Set([
    "addBuff", "randomBuff", "hpAdj", "sanityAdj", "apAdj", "atkAdj", "defAdj",
    "weightAdj", "diceAdj", "diceFacesAdj", "baseValue",
    "fieldResource", "seismicBlast", "extraDamage",
  ]);

  static async _applyActivitiesAndEquip(item, trigger, ctx) {
    await ClashManager._applyActivities(item, trigger, ctx);
    const owner = ctx.owner ?? null;
    if (!owner) return;
    for (const eq of ClashManager._getEquippedItems(owner)) {
      await ClashManager._applyActivities(eq, trigger, ctx);
    }

    // ── 自定义 BUFF onHit 钩子（如【本国剑术】）─────────────────────────
    // 每次 [命中时] 结算（无论走哪条对抗路径，均汇聚于本方法）触发一次，
    // 按本次实际使用的 item 分类（斩击/打击/突刺）判断是否命中该 BUFF 的条件。
    // ClashManager 内部方法不直接暴露给 custom-buffs.mjs（避免循环 import），
    // 需要的操作一律通过 ctx 回调函数下发。
    if (trigger === "命中时") {
      for (const buff of foundry.utils.deepClone(owner.system?.buffs ?? [])) {
        const handler = resolveBuffHandler(buff);
        if (typeof handler?.onHit !== "function") continue;
        const hitMsg = await handler.onHit(owner, buff, {
          item,
          category: item?.system?.category ?? "",
          // 本次实际打出的那张骰的罪孽（花札三色靠它判色）
          sinType:  item?.system?.sinType ?? "",
          target:   ctx.other ?? null,
          addBuff:  (type, intensity, stacks, whenAdded) => ClashManager._addBuff(owner, type, intensity, stacks, whenAdded),
          // 给指定角色（通常是命中目标）加 BUFF，走 _safeDocUpdate 以支持跨所有权写入
          addBuffTo: (targetActor, type, intensity, stacks, whenAdded) =>
            ClashManager._addBuff(targetActor, type, intensity, stacks, whenAdded),
          getBuff:  (type) => ClashManager._getBuff(owner, type),
          // category：物理分类（slash/blunt/pierce）或空；sinType：罪孽类型或空。
          // 两者可同时给出，分别按物理抗性与罪孽抗性结算。
          dealDamage: async (targetActor, category, formula, sinType = "") => {
            if (!targetActor) return 0;
            const roll = new Roll(formula);
            await roll.evaluate();
            const physMult = category
              ? ClashManager._parseResistance(ClashManager._getEffectiveResistances(targetActor)[category] ?? "x1.0")
              : 1.0;
            const sinMult = sinType
              ? ClashManager._parseResistance(targetActor.system?.egoResistances?.[sinType] ?? "x1.0")
              : 1.0;
            const dmg = Math.max(0, Math.round(roll.total * physMult * sinMult));
            // 与 ④效果的 [追加伤害] 同路：对抗结算中先排队，等【结算结果】
            // 一起落进承受结算卡，不在按钮之前自己冒一张
            const src = handler.label ?? buff.name ?? buff.type ?? "";
            if (!ClashManager.queueExtraDamage(targetActor, dmg,
                  { attacker: owner, category, sinType, item, source: src })) {
              await ClashManager._applyAndSendTake(targetActor, dmg,
                { attacker: owner, takeLabel: ClashManager.extraDmgLabel(src), category, sinType, item });
            }
            return dmg;
          },
        });
        // 钩子返回的文本并入本次结算的活动消息
        if (typeof hitMsg === "string" && hitMsg) {
          (ctx._actMsgs ??= []).push({
            trigger: "命中时", itemName: handler.label ?? buff.name ?? buff.type, msgs: [hitMsg],
          });
        }
      }
    }

    // ── 自定义 BUFF onAttackEnd 钩子（如【血炎】）───────────────────────
    // 与 [攻击后] Activity 同一时点：所有对抗路径的 [攻击后] 都从这里过，
    // 挂在这儿就不用去每条分支各插一行。命中与否都会触发，这正是
    // [攻击后] 与 [命中时] 的区别。
    if (trigger === "攻击后") {
      for (const buff of foundry.utils.deepClone(owner.system?.buffs ?? [])) {
        const handler = resolveBuffHandler(buff);
        if (typeof handler?.onAttackEnd !== "function") continue;
        const note = await handler.onAttackEnd(owner, buff, {
          item,
          category: item?.system?.category ?? "",
          sinType:  item?.system?.sinType ?? "",
          target:   ctx.other ?? null,
          addBuff:  (type, intensity, stacks, whenAdded) => ClashManager._addBuff(owner, type, intensity, stacks, whenAdded),
          addBuffTo: (targetActor, type, intensity, stacks, whenAdded) =>
            ClashManager._addBuff(targetActor, type, intensity, stacks, whenAdded),
          getBuff:  (type) => ClashManager._getBuff(owner, type),
        });
        if (typeof note === "string" && note) {
          (ctx._actMsgs ??= []).push({
            trigger: "攻击后", itemName: handler.label ?? buff.name ?? buff.type, msgs: [note],
          });
        }
      }
    }
  }

  static _buffLabel(type) {
    const labels = {
      strong:"强壮", weak:"虚弱", endure:"忍耐", breach:"破绽",
      swift:"迅捷", bind:"束缚", guard:"守护", fragile:"易损",
      clashPowerUp:"拼点威力提升", clashPowerDown:"拼点威力降低",
      atkLevelUp:"攻击等级提升",   atkLevelDown:"攻击等级降低",
      defLevelUp:"防御等级提升",   defLevelDown:"防御等级降低",
      burn:"烧伤", bleed:"流血", tremor:"震颤", rupture:"破裂",
      sinking:"沉沦", breathing:"呼吸法", charge:"充能",
      chaos:"陷入混乱", panic:"陷入恐慌",
    };
    // 检查自定义 BUFF 注册表
    if (CustomBuffRegistry.has(type)) {
      return CustomBuffRegistry.get(type).label ?? type;
    }
    if (labels[type]) return labels[type];

    // 上面那张表是手写的，漏掉了 config 里派生出来的 20 条条件威力 BUFF
    //（slashPowerUp…envyPowerDown）。漏了的后果不只是名字：_addBuff 里 name 和
    // icon 都取这个返回值，取不到就把原始 key 当名字显示成「slashPowerUp」，
    // 图标也跑去找 Custom_buffs/slashPowerUp.webp（实际在 Buff_icon/斩击威力提升.webp）。
    // 所以这里兜到 BUFF_TYPES —— 那是所有类型的全集，新增类型不必再来改这张表。
    const conf = CONFIG?.LIMBUSCOMPANY?.BUFF_TYPES?.[type];
    if (conf) {
      // 值可能是 i18n key（LIMBUSCOMPANY.Buff.Xxx），也可能已经是中文字面量
      return conf.startsWith("LIMBUSCOMPANY.") ? (game.i18n?.localize?.(conf) ?? conf) : conf;
    }
    return type;
  }

  /** 给角色添加或叠加 BUFF。已有同类型则层数和强度均累加；无则新增。 */
  static async _addBuff(actor, type, intensity = 1, stacks = 1, whenAdded = "本回合") {
    if (!actor || !type) return;

    // 基础特殊类 BUFF（烧伤/流血/破裂/震颤/沉沦/呼吸法；充能是例外，不算在内）：不存在"0层"或"0级"的这类 BUFF，
    // 传入的层数/强度若为 0 一律视为 1（无论是新建还是叠加到已有 BUFF 上）。
    // 增益/减益（strong/weak/atkLevelUp 等）与自定义注册 BUFF 不受此规则影响。
    // 【特殊震颤】（震颤-灼热/回响/崩坏…）与普通【震颤】同规则：
    // 不存在"0 层"或"0 级"的震颤，传 0 一律视为 1
    if (ClashManager.ZERO_DEFAULT_BUFF_TYPES.has(type) || isTremorFamilyType(type)) {
      if (!(stacks    > 0)) stacks    = 1;
      if (!(intensity > 0)) intensity = 1;
    }

    // 【振幅转换】【振幅纠缠】依附于震颤存在：目标没有任何震颤族时无法施加
    if (TREMOR_DEPENDENT_TYPES.includes(type)) {
      if (ClashManager._tremorFamilyBuffs(actor).length === 0) return;
      // 两者互斥：施加其中一个时移除另一个
      const other = TREMOR_DEPENDENT_TYPES.find(t => t !== type);
      if ((actor.system?.buffs ?? []).some(b => b.type === other)) {
        await ClashManager._removeBuff(actor, other, { _internal: true });
      }
    }

    // 【振幅转换】：持有期间，任何震颤族的施加都并入当前那一种，而不是新起一条
    // ——保证震颤族始终只存在一种。合并口径与多条转换一致：层数、强度分别求和。
    // 合并后的类型：施加的是【特殊震颤】则转为该类型；施加的是普通【震颤】则
    // 保持现有类型（即普通震颤被现有的特殊震颤吸收）。
    // 持有【振幅纠缠】时并列存在，不做转换。
    if (isTremorFamilyType(type)) {
      const cur = actor.system?.buffs ?? [];
      const hasConvert  = cur.some(b => b.type === "amplitudeConvert");
      const hasEntangle = cur.some(b => b.type === "amplitudeEntangle");
      if (hasConvert && !hasEntangle) {
        const family  = ClashManager._tremorFamilyBuffs(actor);
        const existing = family.find(b => b.type !== TREMOR_BASE_TYPE) ?? family[0];
        const newType  = type !== TREMOR_BASE_TYPE ? type : existing?.type;
        if (newType && await ClashManager._convertTremorFamily(actor, newType, { stacks, intensity })) {
          await ClashManager._dispatchBuffChange(actor, "onBuffGained", { type: newType, intensity, stacks });
          return;
        }
      }
    }

    const buffs = foundry.utils.deepClone(actor.system?.buffs ?? []);

    // 查询自定义 BUFF 处理器（maxStacks / refreshOnGain）
    // 注意：效果编辑器里的自定义 BUFF 是以中文名当 type 传进来的（如 "怨恨纹身"），
    // 只按 type 精确查注册表会查不到，导致 maxStacks / maxGainPerRound 形同虚设。
    // 这里补一次按显示名的回退匹配。
    const customHandler = CustomBuffRegistry.get(type)
      ?? resolveBuffHandler({ type, name: ClashManager._buffLabel(type) });
    const maxStacks     = customHandler?.maxStacks    ?? Infinity;
    const maxIntensity  = customHandler?.maxIntensity ?? Infinity;
    const refreshOnGain = customHandler?.refreshOnGain ?? false;

    // maxGainPerRound：本回合累计可获得的层数上限（与 maxStacks 无关，后者是同时存在的上限）。
    // 已获得量记在 actor flag 上，每轮结束时清空。
    const maxGainPerRound = customHandler?.maxGainPerRound ?? Infinity;
    let   gainFlagUpdate  = null;
    if (Number.isFinite(maxGainPerRound) && stacks > 0) {
      const gainMap = foundry.utils.deepClone(
        actor.getFlag?.("limbusCompany_FVTT", "buffRoundGain") ?? {}
      );
      const gained  = gainMap[type] ?? 0;
      const allowed = Math.max(0, maxGainPerRound - gained);
      if (allowed <= 0) {
        // 本回合该 BUFF 的获得额度已用尽。这里以前是静默 return，
        // 结果是"技能明明写了加 6 层却一层没加"且毫无提示，很难查。
        // 只提示自己能改的角色，免得群体效果刷屏。
        if (actor?.isOwner) {
          ui.notifications?.info(
            `【${customHandler?.label ?? ClashManager._buffLabel(type)}】本回合已达获得上限（${maxGainPerRound} 层）。`);
        }
        return;
      }
      stacks = Math.min(stacks, allowed);
      gainMap[type]  = gained + stacks;
      gainFlagUpdate = { "flags.limbusCompany_FVTT.buffRoundGain": gainMap };
    }

    // 按 type + whenAdded 精确匹配，防止本/下回合同类 BUFF 错误合并
    const idx   = buffs.findIndex(b => b.type === type && (b.whenAdded ?? "本回合") === whenAdded);
    if (idx >= 0) {
      if (refreshOnGain) {
        // 刷新：层数替换（不叠加），强度也替换
        buffs[idx].stacks    = Math.min(stacks, maxStacks);
        buffs[idx].intensity = Math.min(intensity, maxIntensity);
      } else {
        buffs[idx].stacks    = Math.min((buffs[idx].stacks ?? 0) + stacks, maxStacks);
        buffs[idx].intensity = Math.min((buffs[idx].intensity ?? 0) + intensity, maxIntensity);
      }
      if (!buffs[idx].name) buffs[idx].name = ClashManager._buffLabel(type);
    } else {
      // 与 actor.addBuff 字段结构保持一致，确保状态栏正常显示
      const iconBase = "systems/limbusCompany_FVTT/assets/icons/Buff_icon/";
      const iconName = ClashManager._buffLabel(type);
      // 注册表自定义 BUFF 图标放在 Custom_buffs/ 子目录下
      const isCustomRegistered = CustomBuffRegistry.has(type);
      const icon = isCustomRegistered
        ? `${iconBase}Custom_buffs/${iconName}.webp`
        : (iconName !== type ? `${iconBase}${iconName}.webp` : `${iconBase}Custom_buffs/${type}.webp`);
      buffs.push({
        id:        foundry.utils.randomID(),
        type,
        name:      iconName,
        icon,
        intensity: Math.min(intensity, maxIntensity),
        stacks:    Math.min(stacks, maxStacks),
        whenAdded,
      });
    }
    await ClashManager._safeDocUpdate(actor, { "system.buffs": buffs, ...(gainFlagUpdate ?? {}) });
    await ClashManager._dispatchBuffChange(actor, "onBuffGained", { type, intensity, stacks });
  }

  /**
   * 跳动伤害（烧伤/流血/破裂等非对抗路径）的伤害修正钩子。
   * 与 _applyAndSendTake 里的 modifyIncomingDamage 是同一个钩子，只是这里没有攻击者，
   * 并且带上 source 供 BUFF 区分伤害来源。
   * @param {Actor}  actor
   * @param {number} damage
   * @param {string} source "burn" | "bleed" | "rupture" | …
   * @returns {{ damage: number, hpFloor: number, notes: string[] }}
   *          hpFloor：本次伤害不得把 HP 压到该值以下（0 = 无下限保护）
   */
  static applyTickDamageMods(actor, damage, source) {
    let dmg = damage, hpFloor = 0;
    const notes = [];
    for (const buff of foundry.utils.deepClone(actor?.system?.buffs ?? [])) {
      const handler = resolveBuffHandler(buff);
      if (typeof handler?.modifyIncomingDamage !== "function") continue;
      const result = handler.modifyIncomingDamage(actor, buff, { damage: dmg, attacker: null, source });
      if (!result || typeof result !== "object") continue;
      if (typeof result.damage  === "number") dmg     = result.damage;
      if (typeof result.hpFloor === "number") hpFloor = Math.max(hpFloor, result.hpFloor);
      if (result.note) notes.push(result.note);
    }
    return { damage: Math.max(0, dmg), hpFloor, notes };
  }

  /**
   * 套用跳动伤害的生命值下限保护：伤害不得把 HP 压到 floor 以下，
   * 但若 HP 本就低于 floor 也不会被"治疗"回去。
   */
  static applyHpFloor(oldHp, newHp, floor = 0) {
    if (!(floor > 0)) return Math.max(0, newHp);
    return Math.max(0, Math.max(newHp, Math.min(oldHp, floor)));
  }

  /* ─── 震颤族 / 震颤引爆 ─────────────────────────────────────────────── */

  /** 取角色身上全部还有层数的震颤族 BUFF（普通震颤 + 特殊震颤） */
  static _tremorFamilyBuffs(actor) {
    return (actor?.system?.buffs ?? []).filter(
      b => isTremorFamilyType(b.type) && (b.stacks ?? 0) > 0 && b.whenAdded !== "下回合"
    );
  }

  /**
   * 【振幅转换】：把角色身上现有的震颤族整体改写为 newType，强度与层数原样保留。
   * 已有多条时合并为一条（层数与强度分别取和），保证转换后震颤族只剩一种。
   * @returns {boolean} 是否发生了转换
   */
  static async _convertTremorFamily(actor, newType, extra = { stacks: 0, intensity: 0 }) {
    const buffs  = foundry.utils.deepClone(actor?.system?.buffs ?? []);
    const idxs   = buffs.map((b, i) => (isTremorFamilyType(b.type) && b.whenAdded !== "下回合") ? i : -1)
                        .filter(i => i >= 0);
    if (idxs.length === 0) return false;

    // 本次新施加的那一份也并进来（层数与强度分别求和）
    let stacks = extra?.stacks ?? 0, intensity = extra?.intensity ?? 0;
    for (const i of idxs) {
      stacks    += buffs[i].stacks    ?? 0;
      intensity += buffs[i].intensity ?? 0;
    }
    // 从后往前删，避免下标错位
    for (const i of [...idxs].reverse()) buffs.splice(i, 1);

    const iconBase = "systems/limbusCompany_FVTT/assets/icons/Buff_icon/";
    const label    = ClashManager._buffLabel(newType);
    buffs.push({
      id:        foundry.utils.randomID(),
      type:      newType,
      name:      label,
      icon:      `${iconBase}Custom_buffs/${label}.webp`,
      intensity,
      stacks,
      whenAdded: "本回合",
    });
    await ClashManager._safeDocUpdate(actor, { "system.buffs": buffs });
    return true;
  }

  /**
   * 震颤族全部消失时，连带移除依附其存在的 BUFF（【振幅转换】【振幅纠缠】）。
   * 每次引爆结束、以及回合结算后调用。
   */
  /**
   * 清除层数已经归零的震颤族 BUFF。
   * 普通【震颤】由 reduceBuffStacks 减到 0 时自动移除，但特殊震颤可能从别的
   * 路径（振幅转换/纠缠的同步、手改状态栏、效果直接赋值）落到 0 层却留在身上，
   * 状态栏挂着一个 0 层震颤、还会被 _tremorFamilyBuffs 以外的地方读到。
   * 特殊震颤遵守【震颤】的规则：0 层即消失。
   */
  static async _pruneZeroTremors(actor) {
    if (!actor) return;
    const buffs = actor.system?.buffs ?? [];
    const keep  = buffs.filter(b => !(isTremorFamilyType(b.type) && (b.stacks ?? 0) <= 0));
    if (keep.length === buffs.length) return;
    await ClashManager._safeDocUpdate(actor, { "system.buffs": keep });
  }

  static async _cleanupTremorDependents(actor) {
    if (!actor) return;
    // 先扫掉 0 层的震颤族，下面「震颤族全没了 → 移除振幅转换/纠缠」才判得准
    await ClashManager._pruneZeroTremors(actor);
    if (ClashManager._tremorFamilyBuffs(actor).length > 0) return;
    const buffs = actor.system?.buffs ?? [];
    if (!buffs.some(b => TREMOR_DEPENDENT_TYPES.includes(b.type))) return;
    await ClashManager._safeDocUpdate(actor, {
      "system.buffs": buffs.filter(b => !TREMOR_DEPENDENT_TYPES.includes(b.type)),
    });
  }

  /**
   * 【振幅纠缠】下的同步：所有【特殊震颤】的层数与强度跟随普通【震颤】。
   * 任何一次震颤族的增减之后调用；普通【震颤】不存在时不做任何事。
   */
  static async _syncTremorFamily(actor) {
    if (!actor) return;
    const cur = actor.system?.buffs ?? [];
    if (!cur.some(b => b.type === "amplitudeEntangle")) return;

    const base = cur.find(b => b.type === TREMOR_BASE_TYPE && b.whenAdded !== "下回合");
    if (!base) return;

    const buffs = foundry.utils.deepClone(cur);
    let changed = false;
    for (let i = buffs.length - 1; i >= 0; i--) {
      const b = buffs[i];
      if (b.type === TREMOR_BASE_TYPE || !isTremorFamilyType(b.type)) continue;
      if (b.whenAdded === "下回合") continue;
      if ((base.stacks ?? 0) <= 0) { buffs.splice(i, 1); changed = true; continue; }
      if (b.stacks !== base.stacks || b.intensity !== base.intensity) {
        b.stacks    = base.stacks;
        b.intensity = base.intensity;
        changed = true;
      }
    }
    if (changed) await ClashManager._safeDocUpdate(actor, { "system.buffs": buffs });
  }

  /**
   * 【获得/失去 BUFF】事件派发。
   * 角色身上**所有**注册 BUFF 的 onBuffGained / onBuffLost 都会收到通知
   * （不只是变化的那个），因此可以写"每当获得【烧伤】时…"这类联动。
   *
   *   onBuffGained(actor, buff, ctx) / onBuffLost(actor, buff, ctx)
   *   ctx = { type, intensity, stacks, removed }   // buff 是持有钩子的那一条
   *
   * _internal=true 的调用（同步/连带清理等系统自身发起的变动）不再派发，避免递归。
   */
  static async _dispatchBuffChange(actor, event, ctx) {
    if (!actor || ctx?._internal) return;
    const lines = [];
    for (const buff of foundry.utils.deepClone(actor.system?.buffs ?? [])) {
      const handler = resolveBuffHandler(buff);
      const fn = handler?.[event];
      if (typeof fn !== "function") continue;
      try {
        const note = await fn(actor, buff, ctx);
        // 与其余钩子同一约定：返回字符串就并进当前这张卡，绝不自己发消息。
        // 这两个钩子（onBuffGained/onBuffLost）原先直接丢掉返回值——处理器
        // 想报点什么只能自己 ChatMessage.create，那正是要杜绝的写法。
        if (typeof note === "string" && note) {
          lines.push({ trigger: "BUFF触发", itemName: handler.label ?? buff.name ?? buff.type,
                       ownerName: actor.name, msgs: [note] });
        }
      } catch (err) {
        console.error(`ClashManager: BUFF【${buff.name ?? buff.type}】${event} 执行出错`, err);
      }
    }
    if (!lines.length) return;
    if (!ClashManager.pushAmbient(lines)) await ClashManager._flushActMsgs(lines, actor);
  }

  /**
   * 【骰子结果修正】自定义 BUFF 钩子。
   * 与 modifySpeedRoll（只管速度骰）互补，这里管的是拼点骰/防守骰的最终点数。
   *
   *   modifyDiceRoll(actor, buff, ctx) → 返回数字（新的总点数）或 { total, note }
   *   ctx = { roll, total, item, isDefense }
   *
   * 注意：为了让下游（聊天卡、initFlags.rollTotal、公式重投比对）全部拿到同一个值，
   * 这里直接改写 Roll 实例内部的 _total —— Foundry 的 roll.total 就是它的 getter。
   * 骰面本身不变，因此 DiceSoNice 的动画不受影响。
   *
   * @returns {{ total: number, notes: string[] }}
   */
  static applyDiceRollMods(actor, roll, { item = null, isDefense = false } = {}) {
    const notes = [];
    if (!actor || !roll) return { total: roll?.total ?? 0, notes };
    let total = roll.total ?? 0;
    for (const buff of foundry.utils.deepClone(actor.system?.buffs ?? [])) {
      const handler = resolveBuffHandler(buff);
      if (typeof handler?.modifyDiceRoll !== "function") continue;
      const result = handler.modifyDiceRoll(actor, buff, { roll, total, item, isDefense });
      if (typeof result === "number") total = result;
      else if (result && typeof result === "object") {
        if (typeof result.total === "number") total = result.total;
        if (result.note) notes.push(result.note);
      }
    }
    total = Math.max(0, Math.round(total));
    if (total !== roll.total) roll._total = total;
    return { total, notes };
  }

  /**
   * 【震颤】回合结束衰减：层数 -1。
   * 与引爆同样只扣「主承担者」（优先普通【震颤】）那一条，其余特殊震颤由
   * _syncTremorFamily 跟随；归零后连带清掉【振幅转换】【振幅纠缠】。
   * @returns {number} 衰减后主承担者剩余层数；无震颤时返回 -1
   */
  static async decayTremorFamily(actor) {
    const family = ClashManager._tremorFamilyBuffs(actor);
    if (family.length === 0) return -1;
    const primary = family.find(b => b.type === TREMOR_BASE_TYPE)
      ?? family.reduce((a, b) => ((b.intensity ?? 0) > (a.intensity ?? 0) ? b : a));

    await ClashManager._reduceBuffStacks(actor, primary.type, 1);
    await ClashManager._syncTremorFamily(actor);
    await ClashManager._cleanupTremorDependents(actor);
    return Math.max(0, (primary.stacks ?? 1) - 1);
  }

  /**
   * 【震颤引爆】统一入口——原先散落在 ④效果、承受结算、角色卡、【防御姿态】里的
   * 四份实现全部收敛到这里。
   *
   * 规则：
   * - 基础效果（混乱阈值前移「震颤强度」% + 消耗 1 层）每次引爆只结算一次，
   *   由普通【震颤】负责；没有普通【震颤】时（如【振幅转换】把它改写成了特殊震颤），
   *   由当前这条震颤族顶替。
   * - 每条【特殊震颤】再各跑一次自己的 onSeismicBlast 额外效果。
   * - 【振幅纠缠】下特殊震颤的层数/强度同步于【震颤】，因此只需消耗【震颤】的层数，
   *   随后 _syncTremorFamily 会把其余几条一并压到相同数值（归零则一起消失）。
   *
   * @param {Actor}  target
   * @param {number} times    引爆次数
   * @param {object} opts     { attacker }
   * @returns {{ blasts: number, msgs: string[] }}
   */
  /**
   * 撞墙触发的【震颤引爆】。seismicBlast 会返回「哪条震颤被引爆、阈值前移多少」
   * 以及各【特殊震颤】的额外效果行——这些原先被 onWallHit 的箭头函数直接丢掉了，
   * 现在收进当前卡的详细信息桶（没有桶就退回环境桶 / 单发）。
   * @param {Actor} target
   * @param {{attacker:Actor|null, bucket:object[]|null}} opts
   */
  static async _wallSeismicBlast(target, { attacker = null, bucket = null } = {}) {
    const { blasts, msgs } = await ClashManager.seismicBlast(target, 1, { attacker });
    if (!blasts || !msgs.length) return blasts;
    const entry = {
      trigger:  "震颤引爆",
      itemName: `${target?.name ?? ""}·撞墙`,
      msgs,
    };
    if (bucket) bucket.push(entry);
    else if (!ClashManager.pushAmbient([entry])) await ClashManager._flushActMsgs([entry], target);
    return blasts;
  }

  static async seismicBlast(target, times = 1, { attacker = null } = {}) {
    const msgs = [];
    if (!target) return { blasts: 0, msgs };
    let blasts = 0;
    ClashTotalFX.tremorBurst();

    for (let n = 0; n < Math.max(1, Math.round(times)); n++) {
      // 每轮都重新读取：上一轮已经改过层数
      const actor  = game.actors.get(target.id) ?? target;
      const family = ClashManager._tremorFamilyBuffs(actor);
      if (family.length === 0) break;

      // 基础效果的承担者：优先普通【震颤】，否则取强度最高的一条
      const primary = family.find(b => b.type === TREMOR_BASE_TYPE)
        ?? family.reduce((a, b) => ((b.intensity ?? 0) > (a.intensity ?? 0) ? b : a));

      // ── 基础效果：混乱阈值前移（每次引爆仅一次）──
      const shifted = primary.intensity ?? 0;
      if (shifted > 0) {
        await (target.triggerSeismicBlast
          ? target.triggerSeismicBlast(shifted)
          : ClashManager._safeDocUpdate(target, {
              "system.chaosThresholds": (target.system?.chaosThresholds ?? []).map(t => ({
                percent:   Math.min(100, t.percent + shifted),
                triggered: t.triggered,
              })),
            }));
      }
      msgs.push(`【${ClashManager._buffLabel(primary.type)}】引爆：混乱阈值前移 <strong>${shifted}%</strong>。`);

      // ── 各【特殊震颤】的额外效果 ──
      for (const tb of family) {
        const handler = resolveBuffHandler(tb);
        if (typeof handler?.onSeismicBlast !== "function") continue;
        const line = await handler.onSeismicBlast(target, tb, {
          attacker,
          getBuff:    (type) => ClashManager._getBuff(target, type),
          addBuff:    (type, intensity, stacks, whenAdded) =>
            ClashManager._addBuff(target, type, intensity, stacks, whenAdded),
          // 【震颤】是一种特殊 DOT（触发条件是"被引爆"），因此它打出来的伤害
          // 走**跳动通道**而非承受结算：不触发【破裂】【沉沦】，也不计入
          // 【寄宿怨恨的剑鞘】那类"受到攻击"的统计。抗性照常结算。
          dealDamage: async (tgtActor, category, formula, sinType = "") => {
            if (!tgtActor) return 0;
            const roll = new Roll(String(formula));
            await roll.evaluate();
            const physMult = category
              ? ClashManager._parseResistance(ClashManager._getEffectiveResistances(tgtActor)[category] ?? "x1.0")
              : 1.0;
            const sinMult = sinType
              ? ClashManager._parseResistance(tgtActor.system?.egoResistances?.[sinType] ?? "x1.0")
              : 1.0;
            const dmg = Math.max(0, Math.round(roll.total * physMult * sinMult));
            return ClashManager._applyTickDamage(tgtActor, dmg, { source: "tremor", category, sinType });
          },
        });
        if (typeof line === "string" && line) msgs.push(line);
      }

      // ── 消耗层数：只扣基础承担者那一条，其余由同步跟随 ──
      await ClashManager._reduceBuffStacks(target, primary.type, 1);
      await ClashManager._syncTremorFamily(target);
      await ClashManager._tickFieldResources(TREMOR_BASE_TYPE, shifted, 1);
      blasts++;
    }

    await ClashManager._cleanupTremorDependents(target);
    return { blasts, msgs };
  }

  /** 移除角色所有指定类型的 BUFF。 */
  static async _removeBuff(actor, type, { _internal = false } = {}) {
    if (!actor || !type) return;
    const had = (actor.system?.buffs ?? []).some(b => b.type === type);
    if (typeof actor.removeBuffsByType === "function" && actor.canUserModify?.(game.user, "update")) {
      await actor.removeBuffsByType(type);
    } else {
      const buffs = (actor.system?.buffs ?? []).filter(b => b.type !== type);
      await ClashManager._safeDocUpdate(actor, { "system.buffs": buffs });
    }
    if (had) {
      await ClashManager._dispatchBuffChange(actor, "onBuffLost",
        { type, stacks: 0, removed: true, _internal });
    }
  }

  /**
   * 拼点胜负后理智变化。
   * 胜者：+round(10 × 1.2^(本轮胜利次数-1))，通过 actor flag "clashWinsThisRound" 追踪。
   * 败者：-(10 + max(0, 败者等级 - 胜者等级))，等级差为 actor.system.level 的直接差值。
   * @returns {{ gainNote:string, lossNote:string }}
   */
  static async _applySanityFromClash(winner, loser) {
    let gainNote = "";
    let lossNote = "";

    if (isUnit(winner) && !isCreature(winner)) {
      const prevWins  = (winner.getFlag?.("limbusCompany_FVTT", "clashWinsThisRound") ?? 0);
      await winner.setFlag?.("limbusCompany_FVTT", "clashWinsThisRound", prevWins + 1);
      const gain      = Math.round(10 * Math.pow(1.2, prevWins));
      const oldSanity = winner.system?.sanity?.value ?? SANITY.base;
      await winner.setSanity?.(oldSanity + gain);
      const roundNote = prevWins > 0 ? `，本轮第 ${prevWins + 1} 次拼点胜利` : "";
      gainNote = `<span style="color:#6EE06E">⬆ ${winner.name} 理智 +${gain}${roundNote}</span>`;
    }

    if (isUnit(loser) && !isCreature(loser)) {
      const winLv   = winner?.system?.level  ?? 0;
      const losLv   = loser.system?.level    ?? 0;
      const extra   = Math.max(0, losLv - winLv);
      const loss    = 10 + extra;
      const oldSanity = loser.system?.sanity?.value ?? SANITY.base;
      await loser.setSanity?.(oldSanity - loss);
      const lvNote = extra > 0 ? `，等级差 +${extra}（${losLv}-${winLv}）` : "";
      lossNote = `<span style="color:#E84444">⬇ ${loser.name} 理智 -${loss}（基础 10${lvNote}）</span>`;
    }

    return { gainNote, lossNote };
  }

  /**
   * 根据目标类型解析实际 Actor 列表。
   * "self"/"target" 返回单体数组；群体目标从队伍设置读取。
   * "bgTag" 是异步的（需 fromUuid 解析背景物品），因此本方法整体为 async，
   * 调用方需 await。
   * @param {string} targetType
   * @param {Actor|null} owner
   * @param {Actor|null} other
   * @param {{targetTag?:string, targetTagCount?:number, targetTagMax?:number}} [meta]
   *        target==="bgTag" 时使用；targetTagMax=0 表示人数不限
   * @param {object|null} [ctx] Activity 上下文，target==="covered" 时用来取被援护的队友
   */
  static async _resolveTargets(targetType, owner, other, meta = {}, ctx = null) {
    if (targetType === "self")   return owner ? [owner] : [];
    if (targetType === "target") return other ? [other] : [];
    // 【援护防御】顶上来时，被自己替下的那个队友（没走援护流程时无目标）
    if (targetType === "covered") return ctx?.coveredForActor ? [ctx.coveredForActor] : [];

    const ownerId = owner?.id;
    let team1Ids = [], team2Ids = [];
    try { team1Ids = game.settings.get("limbusCompany_FVTT", "squadTeam1") ?? []; } catch { /* 未注册时忽略 */ }
    try { team2Ids = game.settings.get("limbusCompany_FVTT", "squadTeam2") ?? []; } catch { /* 未注册时忽略 */ }

    const inTeam1  = team1Ids.includes(ownerId);
    const inTeam2  = !inTeam1 && team2Ids.includes(ownerId);
    const myIds    = inTeam1 ? team1Ids : inTeam2 ? team2Ids : [];
    const foeIds   = inTeam1 ? team2Ids : inTeam2 ? team1Ids : [];
    const toActors = ids => ids.map(id => game.actors.get(id)).filter(Boolean);

    // 至多人数：0 = 不限；超出时随机抽 N 人——战场本来就乱，谁被顾上是随机的
    const capMulti = (list) => {
      const maxN = Math.max(0, meta?.targetTagMax ?? 0);
      return maxN > 0 ? ClashManager._pickRandom(list, maxN) : list;
    };

    if (targetType === "bgTag" || targetType === "bgTagOther") {
      // 背景标签：本队中"背景带有该标签"的角色数量 ≥ targetTagCount 时，
      // 这些角色均视为合法目标；数量不足则视为无目标（效果不生效）。
      // "bgTagOther" 与 "allTeamOther" 同理：先排除拥有者自己（自己不受益），
      // "数量≥N"这个门槛也是排除自己之后、剩下的其他带标签队友数量来判定——
      // 如"为其他背景标签为X的友方（至少2个）恢复…"，指的是"除自己外还有
      // ≥2 个带该标签的队友"。
      // targetTagMax：最多对几人生效，0 = 不限；超出时按队伍顺序取前 N 人
      const tagName = (meta?.targetTag ?? "").trim();
      const minCount = Math.max(1, meta?.targetTagCount ?? 1);
      const maxCount = Math.max(0, meta?.targetTagMax ?? 0);
      if (!tagName) return [];
      const poolIds = myIds.length ? myIds : (ownerId ? [ownerId] : []);
      const filteredIds = targetType === "bgTagOther" ? poolIds.filter(id => id !== ownerId) : poolIds;
      const candidates = toActors(filteredIds);
      const matched = [];
      for (const actor of candidates) {
        const tags = await ClashManager._getBackgroundTags(actor);
        if (tags.includes(tagName)) matched.push(actor);
      }
      if (matched.length < minCount) return [];
      return maxCount > 0 ? ClashManager._pickRandom(matched, maxCount) : matched;
    }

    switch (targetType) {
      // 群体目标同样支持「至多人数」上限（0 = 不限，超出时按队伍顺序取前 N 人）
      case "allTeam":       return capMulti(toActors(myIds));
      case "allTeamOther":  return capMulti(toActors(myIds.filter(id => id !== ownerId)));
      case "allEnemy":      return capMulti(toActors(foeIds));
      case "allEnemyOther": return capMulti(toActors(foeIds.filter(id => id !== ownerId)));
      default:              return other ? [other] : [];
    }
  }

  /**
   * 从候选里随机抽 n 个（Fisher-Yates 洗牌后取前 n）。
   * n ≥ 候选数时原样返回。
   */
  static _pickRandom(list, n) {
    if (!Array.isArray(list) || n >= list.length) return list;
    const pool = [...list];
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    return pool.slice(0, n);
  }

  /** 解析角色背景物品的标签数组（"/" 分隔），解析失败返回空数组 */
  static async _getBackgroundTags(actor) {
    const bgUuid = actor?.system?.background?.uuid;
    if (!bgUuid) return [];
    const bg = await fromUuid(bgUuid).catch(() => null);
    return ClashManager._itemTags(bg);
  }

  /**
   * 执行 item.system.activities 中与 trigger 匹配的效果。
   * @param {Item}   item     携带活动效果的技能物品（攻击方或防守方的技能）
   * @param {string} trigger  触发时机（如 "使用时"、"命中时"）
   * @param {object} ctx      执行上下文
   * @param {Actor}  ctx.owner  使用该 item 的角色（攻击方或防守方）
   * @param {Actor}  [ctx.other]   对立方角色（可为 null）
   * @param {Actor}  [ctx.atkActor] 攻击方（用于最终上下文判断）
   * @param {Actor}  [ctx.defActor] 防守方
   * @param {object} [ctx._fireCounts]  每轮次数计数器（调用方传入同一对象以跨 trigger 共享）
   */
  static async _applyActivities(item, trigger, ctx = {}) {
    trigger = normalizeActivityTrigger(trigger);
    // 反应仅结算已确认的这一条。使用真实物品，保留训练形态、消耗和临时改骰。
    const reaction = trigger === "反应" ? ctx._reaction : null;
    const acts = reaction ? [reaction.act] : item?.system?.activities;
    if (!Array.isArray(acts) || acts.length === 0) return;

    const owner  = ctx.owner  ?? ctx.atkActor ?? null;
    const other  = ctx.other  ?? (owner === ctx.atkActor ? ctx.defActor : ctx.atkActor) ?? null;
    ctx._fireCounts = ctx._fireCounts ?? {};

    const msgs = [];
    // 【装备激活】卡要按「哪条 activity 触发了、它的前置是什么、产出了哪几行」
    // 分块展示，所以这里顺带按 act 记一份
    const firedActs = [];

    for (const act of acts) {
      const actTrigger = normalizeActivityTrigger(act?.trigger);
      if (!actTrigger || actTrigger !== trigger) continue;
      const _msgMark = msgs.length;

      // ── 次数限制（perTurn / perEncounter）────────────────────────────────
      const limitType  = act.limit?.type;
      const limitCount = act.limit?.count ?? 0;
      const actKey     = ClashManager._actCountKey(item, act, trigger);
      if (limitType === "perTurn" && limitCount > 0) {
        const counts = owner?.getFlag?.("limbusCompany_FVTT", "turnFireCounts") ?? {};
        if ((counts[actKey] ?? 0) >= limitCount) continue;
      }
      if (limitType === "perEncounter" && limitCount > 0) {
        const counts = owner?.getFlag?.("limbusCompany_FVTT", "encounterFireCounts") ?? {};
        if ((counts[actKey] ?? 0) >= limitCount) continue;
      }

      // ── 前置条件 ─────────────────────────────────────────────────────
      // 兼容 V1（单对象 precondition）和 V2（数组 preconditions）
      const preconditions = Array.isArray(act.preconditions) ? act.preconditions
        : (act.precondition ? [act.precondition] : []);
      if (trigger === "反应" && !preconditions.some(pre => pre?.type || pre?.buff)) continue;
      let precondFail = false;
      // 每类前置条件按 floor(层数/N) 计算倍数，传递给后续效果（与 cost.type==="perStack" 共用倍数变量）
      // 多个「每」前置是 AND 关系：都要满足才触发，倍数取其中最小的那个
      const perMultipliers = [];
      let precondMultiplier = 1;
      for (const pre of preconditions) {
        if (!pre) continue;
        if (pre.type === "targetCompare") {
          const times = ClashManager._targetCompareTimes(pre, owner, other);
          if (!times) { precondFail = true; break; }
          if (pre.perEach && ["gt", "lt"].includes(pre.comparison)) perMultipliers.push(times);
          continue;
        }
        // 反应其余条件已在弹窗前按触发该反应的技能和攻守方检查。
        if (reaction) continue;

        // ── category 类型：检查"本次由 owner 实际使用的技能"的分类 ──────
        // 注意：该 Activity 可能挂在装备/被动物品上（通过 _applyActivitiesAndEquip 的
        // 已装备物品遍历触发），此时不能直接查 item 自身的分类（装备的 category 是
        // 自由文本，如"匕首"，根本不属于 slash/blunt/pierce）——需改查 ctx._currentItemId
        // 指向的、本次对抗中 owner 实际打出的技能。若取不到（如非对抗流程触发），
        // 退回检查 item 自身分类，保持向下兼容。
        if (pre.type === "category") {
          const actingItem = (owner?.items?.get?.(ctx._currentItemId ?? "")) ?? item;
          const cats = Array.isArray(pre.categories) ? pre.categories : [];
          if (cats.length === 0 || !cats.includes(actingItem?.system?.category)) { precondFail = true; break; }
          continue;
        }

        // ── useSin 类型：检查"本次实际打出的骰"的罪孽属性 ─────────────────
        // 与 category 同理：装备格触发时要看 ctx._currentItemId 指向的技能，
        // 取不到才退回 item 自身（如技能卡自己写的效果）。
        if (pre.type === "useSin") {
          const actingItem = (owner?.items?.get?.(ctx._currentItemId ?? "")) ?? item;
          const sins = Array.isArray(pre.sinTypes) ? pre.sinTypes
                     : (pre.sinType ? [pre.sinType] : []);
          if (!sins.length || !sins.includes(actingItem?.system?.sinType)) { precondFail = true; break; }
          continue;
        }

        // ── useSkill 类型：检查"本次由 owner 实际使用的技能"的名称/标签/UUID ──
        // 同上，优先取 ctx._currentItemId 指向的实际使用技能，取不到时退回 item 自身。
        if (pre.type === "useSkill") {
          const actingItem = (owner?.items?.get?.(ctx._currentItemId ?? "")) ?? item;
          if (!ClashManager._matchSkillIdentity(actingItem, pre)) { precondFail = true; break; }
          continue;
        }

        // ── level 类型（旧数据）：已并入 useSkill 的"等级"字段，保留兼容。
        // 编辑器打开旧数据时会自动转成 useSkill，存一次就不再走这里。
        if (pre.type === "level") {
          const actingItem = (owner?.items?.get?.(ctx._currentItemId ?? "")) ?? item;
          const lvl = actingItem?.system?.level ?? 0;
          if (!ClashManager._cmp(lvl, pre.comparison ?? "eq", pre.level ?? 1)) { precondFail = true; break; }
          continue;
        }

        // ── equipped 类型：检查装备格里符合条件的装备件数 ───────────────
        // 名称/标签/分类三个筛选可任意组合；"每 N 件"模式下件数还会变成后续
        // 效果的倍数（与 perN 共用 precondMultiplier）。
        if (pre.type === "equipped") {
          const precTgt = (pre.target ?? "self") === "self" ? owner : other;
          if (!precTgt) { precondFail = true; break; }
          const have = ClashManager._countEquipped(precTgt, pre);
          const need = Math.max(1, pre.count ?? 1);
          if (have < need) { precondFail = true; break; }
          if (pre.perEach) {
            let times = Math.floor(have / need);
            if ((pre.maxTimes ?? 0) > 0) times = Math.min(times, pre.maxTimes);
            perMultipliers.push(times);
          }
          continue;
        }

        // ── equipSlotCategory 类型（编辑器里叫【装备分类】）───────────────
        // 「若你 <部位> 的分类为 <X>」。分类可用 / 分隔多个，任一命中即可；
        // 部位留空 = 不限部位，只要装备格里有任意一件符合分类即可。
        if (pre.type === "equipSlotCategory") {
          const precTgt = (pre.target ?? "self") === "self" ? owner : other;
          if (!precTgt) { precondFail = true; break; }
          const wanted = String(pre.equipCategory ?? "")
            .split("/").map(x => x.trim()).filter(Boolean);
          const list = ClashManager._getEquippedBySlot(precTgt, pre.equipSlot ?? "");
          if (!list.length) { precondFail = true; break; }
          if (wanted.length) {
            const hit = list.some(it =>
              wanted.includes(String(it.system?.category ?? "").trim()));
            if (!hit) { precondFail = true; break; }
          }
          continue;
        }

        // ── baseAttr 类型：检查角色属性值 ──────────────────────────────
        if (pre.type === "baseAttr") {
          const precTgt = (pre.target ?? "self") === "self" ? owner : other;
          if (!precTgt) { precondFail = true; break; }
          const curVal   = ClashManager._getAttrVal(precTgt, pre.attrType ?? "hp");
          const threshold = ClashManager._parseThreshold(pre.attrValue ?? "0", precTgt, pre.attrType ?? "hp");

          // 【每】：属性值本身当倍数来源，与 perN / equipped 同一套口径。
          // 勾了「每」之后 attrValue 是「每 N」里的 N，比较符不再参与——
          // 「每 1 行动值 +1」问的是有几个 1，不是"是否大于 1"。
          if (pre.perEach) {
            const n = Math.max(1, threshold || 1);
            if (curVal < n) { precondFail = true; break; }
            let times = Math.floor(curVal / n);
            if ((pre.maxTimes ?? 0) > 0) times = Math.min(times, pre.maxTimes);
            perMultipliers.push(times);
            continue;
          }

          if (!ClashManager._cmp(curVal, pre.comparison ?? "lt", threshold)) { precondFail = true; break; }
          continue;
        }

        // ── allyTag 类型：检查"场上有没有符合条件的友方"────────────────
        // 用于「若有其他背景带有X的友方 → …」这类条件：目标沿用同一套群体
        // 目标（bgTag / bgTagOther / allTeamOther…），人数门槛复用 targetTagCount。
        // _resolveTargets 在人数不足时本就返回空数组，所以这里只需判空。
        if (pre.type === "allyTag") {
          // 目标选「本队全部」时语义变成**判定本次目标是不是友方**（【二元性】用它）：
          // 场上有没有队友是另一回事——「若目标为友方」问的是这一发打向谁。
          // 其余目标值（bgTag / bgTagOther / allTeamOther…）维持原义：场上有没有人。
          if ((pre.target ?? "") === "allTeam") {
            if (!other || !ClashManager._isAllyOf(owner, other)) { precondFail = true; break; }
            continue;
          }
          const allies = await ClashManager._resolveTargets(
            pre.target ?? "bgTagOther", owner, other, pre, ctx);
          if (!allies.length) { precondFail = true; break; }
          // 「每有 1 名符合条件的友方」也可以当倍数用
          if (pre.perEach) {
            let times = allies.length;
            if ((pre.maxTimes ?? 0) > 0) times = Math.min(times, pre.maxTimes);
            perMultipliers.push(times);
          }
          continue;
        }

        // ── fieldResource 类型：检查公用场地当前层数（只读，不消耗）────
        if (pre.type === "fieldResource") {
          if (!pre.fieldName) { precondFail = true; break; }
          const have = SinResourceHUD.getFieldResourceStacks(pre.fieldName);
          if (!ClashManager._cmp(have, pre.comparison ?? "gte", pre.stacks ?? 0)) { precondFail = true; break; }
          continue;
        }

        // ── sinResource 类型：检查全局罪孽池当前点数（只读，不消耗）────
        if (pre.type === "sinResource") {
          if (!pre.sinType) { precondFail = true; break; }
          const have = SinResourceHUD.getSinValue(pre.sinType);
          if (!ClashManager._cmp(have, pre.comparison ?? "gte", pre.value ?? 0)) { precondFail = true; break; }
          continue;
        }

        if (!pre.buff && !(pre.buffs ?? []).length) continue;
        const preBuffType = pre.buff === "custom" ? (pre.buffCustom || "custom") : pre.buff;
        const precTgt = pre.target === "self" ? owner : other;
        const buff    = precTgt ? ClashManager._getBuff(precTgt, preBuffType) : null;

        if (pre.type === "buffCompare") {
          // 【比较值】：BUFF 层数或强度（compareDim）与指定值比较。
          //
          // 【多条 BUFF 求和】编辑器里 BUFF 栏用 / 分隔可填多条，此时比较的是
          // 它们的**和**（「【烧伤】与【流血】强度之和 ≥ 6」就是这么写的）。
          // 单条时 pre.buffs 只有一项，与老数据行为完全一致。
          //
          // **一条都没有 ≠ 和为 0**——身上一条都没挂时本条一律不成立，
          // 否则「层数 ≤ 3」会对所有从没沾过这些 BUFF 的人恒真、反复触发。
          // 需要"没有"语义请用【未拥有】(noBuff)。
          // 挂了其中一条、另一条没有时，缺的那条按 0 计入求和——那是真的 0。
          const dim  = (pre.compareDim ?? "stacks") === "intensity" ? "intensity" : "stacks";
          const keys = ClashManager._preBuffKeys(pre);
          const buffs = keys.map(k => (precTgt ? ClashManager._getBuff(precTgt, k) : null));
          if (!buffs.some(Boolean)) { precondFail = true; break; }
          const have = buffs.reduce((s, b) => s + (b?.[dim] ?? 0), 0);
          if (!ClashManager._cmp(have, pre.comparison ?? "eq", pre.stacks ?? 0)) { precondFail = true; break; }
          continue;
        }

        if (pre.type === "perN") {
          // 每：维度可选"层数"（默认，向下兼容旧数据）或"强度"——
          // 如"目标每有 8 级【烧伤】"实际指的是强度而非层数，需按强度计算倍数。
          // 维度≥ N（N = pre.stacks）才满足，倍数 = floor(当前值 / N)，可选上限 maxTimes。
          // 注：不再额外检查"强度≥"门槛——"每"只关心倍数怎么算，不需要"拥有"式的额外强度阈值。
          // 【多条 BUFF 求和】与【比较值】同一套写法：BUFF 栏用 / 分隔可填多条，
          // 倍数按它们的和算（「每拥有【流血】与【烧伤】强度之和 4 级」）。
          // 一条都没挂时不成立；挂了其中一条时缺的那条按 0 计入和。
          const dim  = pre.perNDim === "intensity" ? "intensity" : "stacks";
          const n    = Math.max(1, pre.stacks ?? 1);
          const perBuffs = ClashManager._preBuffKeys(pre)
            .map(k => (precTgt ? ClashManager._getBuff(precTgt, k) : null));
          if (!perBuffs.some(Boolean)) { precondFail = true; break; }
          const haveVal = perBuffs.reduce((s, b) => s + (b?.[dim] ?? 0), 0);
          if (haveVal < n) { precondFail = true; break; }
          let times = Math.floor(haveVal / n);
          if ((pre.maxTimes ?? 0) > 0) times = Math.min(times, pre.maxTimes);
          perMultipliers.push(times);
        } else if (pre.type === "noBuff") {
          // 【未拥有】：【拥有】的反面——目标满足"拥有"的条件时本条不成立
          const has = !!buff
            && !((pre.intensity ?? 0) > 0 && (buff.intensity ?? 0) < pre.intensity)
            && !((pre.stacks    ?? 0) > 0 && (buff.stacks    ?? 0) < pre.stacks);
          if (has) { precondFail = true; break; }
        } else {
          // 【拥有】（默认）：达到指定强度/层数阈值即满足
          if (!buff) { precondFail = true; break; }
          if ((pre.intensity ?? 0) > 0 && (buff.intensity ?? 0) < pre.intensity) { precondFail = true; break; }
          if ((pre.stacks    ?? 0) > 0 && (buff.stacks    ?? 0) < pre.stacks)    { precondFail = true; break; }
        }
      }
      if (precondFail) continue;
      if (perMultipliers.length) precondMultiplier = Math.min(...perMultipliers);

      // ── 消耗（cost） ─────────────────────────────────────────────────
      // 兼容 V1（单对象 cost）和 V2（数组 costs）
      const costs = Array.isArray(act.costs) ? act.costs
        : (act.cost ? [act.cost] : []);

      // 强制消耗：先校验资源是否充足，不足则跳过整条 Activity
      let forcedFail = false;
      // 丢弃消耗的预检查要按顺序模拟：两条【丢弃 Lv.1】不能靠同一张牌都判过。
      // 同时冻结"宣言时"的槽位快照——本次结算只认宣言那一刻的激活槽，
      // 中途补位顶上来的牌不会被后面的丢弃消耗吃掉。
      let discardSim = null;
      // 宣言时可被丢弃的槽位下标（激活槽 0/1 + 预备槽 2）。牌是会重复的，
      // 光记 id 认不出"补位顶上来的那张恰好同名"，所以按位置跟踪：
      // 每丢掉一格，右边的下标整体 -1，尾部补进来的新牌永远不在表里。
      // 【激活槽】与【预备槽】必须分开冻结：合成一张 [0,1,2] 表时，
      // 丢掉激活槽 0 之后预备槽的牌会左移进 1，而它在旧表里同样是"合法下标"，
      // 于是「丢弃 Lv.1 + 丢弃 Lv.2」的第二条就把刚补上来的预备牌吃掉了。
      // 分成两张表后：level/another 只认宣言时就在 0/1 的两张，reserve 只认槽 2。
      // 冻结表挂在 ctx 上而不是这条 activity 的局部变量：同一次结算里
      // 「丢弃 Lv.1」「丢弃 Lv.2」常常被拆成两条独立 activity（缺一张时另一张
      // 仍要能丢），局部变量会让第二条重新拿到 [0,1]，刚补位上来的牌又变成合法目标。
      const declared = ClashManager._discardSlots(ctx, owner);
      // 预检查在真丢之前按顺序模拟，用的是执行表的副本
      let declaredActive  = [...declared.active];
      let declaredReserve = [...declared.reserve];
      for (const cost of costs) {
        if (!cost) continue;
        if (cost.type === "attribute") {
          // 基础属性消耗：始终视为强制
          const costTgts = await ClashManager._resolveTargets(cost.target ?? "self", owner, other, cost, ctx);
          if (costTgts.length === 0) { forcedFail = true; break; }
          const need = cost.value ?? 1;
          for (const tgt of costTgts) {
            const sys = tgt.system;
            let have = 0;
            if      (cost.attrType === "hp")     have = sys.hp?.value     ?? 0;
            else if (cost.attrType === "sanity")  have = (sys.sanity?.value ?? SANITY.base) - SANITY.min;
            else if (cost.attrType === "ap")      have = sys.ap?.value     ?? 0;
            if (have < need) { forcedFail = true; break; }
          }
        } else if (cost.type === "discard") {
          // 验证丢弃目标是否存在于战斗槽（按顺序模拟，前一条丢掉的牌不能再被后一条算上）
          const bagState = owner?.sheet?._combatBagState;
          if (!bagState) {
            console.warn("limbusCompany_FVTT | 丢弃消耗跳过：战斗袋未初始化",
              { item: item?.name, trigger, owner: owner?.name });
            forcedFail = true; break;
          }
          if (!discardSim) discardSim = { slots: [...bagState.slots], pool: [...(bagState.pool ?? [])] };
          const selfId = ctx._currentItemId ?? item?.id ?? "";
          const isReserve = (cost.discardMode ?? "level") === "reserve";
          const idxs = ClashManager._findDiscardSlots(
            owner, discardSim.slots, cost, selfId,
            isReserve ? declaredReserve : declaredActive);
          if (!idxs.length) {
            console.warn("limbusCompany_FVTT | 丢弃消耗跳过：战斗槽里没有符合条件的技能",
              { item: item?.name, trigger, owner: owner?.name,
                mode: cost.discardMode ?? "level", level: cost.discardLevel ?? 1,
                declaredActive, declaredReserve,
                slots: discardSim.slots.map(id => {
                  const it = owner?.items?.get?.(id);
                  return it ? `Lv.${it.system?.level ?? "?"}${it.name}` : null;
                }) });
            forcedFail = true; break;
          }
          // 模拟丢弃：从后往前删，每删一张就在尾部补一张
          //（预备池空了则补一张未知牌，不参与等级判定）
          for (const idx of [...idxs].reverse()) {
            discardSim.slots.splice(idx, 1);
            discardSim.slots.push(discardSim.pool.shift() ?? null);
            declaredActive  = ClashManager._shiftDeclaredIdx(declaredActive,  idx);
            declaredReserve = ClashManager._shiftDeclaredIdx(declaredReserve, idx);
          }
        } else if (cost.type === "random") {
          // 随机消耗：与强制消耗同级——候选池里一条都付不起就跳过整条 Activity
          const pool = Array.isArray(cost.randomPool) ? cost.randomPool.filter(e => e?.buff) : [];
          if (!pool.length) { forcedFail = true; break; }
          const costTgts = await ClashManager._resolveTargets(cost.target ?? "self", owner, other, cost, ctx);
          if (costTgts.length === 0) { forcedFail = true; break; }
          for (const tgt of costTgts) {
            const ok = pool.some(e => {
              const type     = e.buff === "custom" ? (e.buffCustom || "custom") : e.buff;
              const existing = ClashManager._getBuff(tgt, type);
              const have     = e.dim === "intensity" ? (existing?.intensity ?? 0) : (existing?.stacks ?? 0);
              return have >= Math.max(1, e.amount ?? 1);
            });
            if (!ok) { forcedFail = true; break; }
          }
          if (forcedFail) break;
        } else if (cost.target === "field" && cost.type === "forced") {
          // 公用场地·强制消耗：层数不足则跳过整条 Activity
          //（【每】不再拦截：不足 1 倍时倍数为 0，只让随倍数缩放的效果失效，见下方）
          if (!cost.fieldName) { forcedFail = true; break; }
          const have = SinResourceHUD.getFieldResourceStacks(cost.fieldName);
          if (have < Math.max(1, cost.stacks ?? 1)) { forcedFail = true; break; }
        } else if (cost.target === "sin" && cost.type === "forced") {
          // 罪孽资源·强制消耗：点数不足则跳过整条 Activity
          if (!cost.sinType) { forcedFail = true; break; }
          const have = SinResourceHUD.getSinValue(cost.sinType);
          if (have < Math.max(1, cost.value ?? 1)) { forcedFail = true; break; }
        } else if (cost.buff && cost.type === "forced") {
          // 强制消耗：数值不足则跳过整条 Activity（层数与强度分别校验，填了哪个就要够哪个）
          // ·【扣光】（consumeAll）：语义是"有多少扣多少"，一律放行，0 也不阻断
          // ·【每】同样不再拦截，理由见上
          if (cost.consumeAll) continue;
          const costBuffType = cost.buff === "custom" ? (cost.buffCustom || "custom") : cost.buff;
          const costTgts = await ClashManager._resolveTargets(cost.target ?? "self", owner, other, cost, ctx);
          if (costTgts.length === 0) { forcedFail = true; break; }
          for (const tgt of costTgts) {
            const existing = ClashManager._getBuff(tgt, costBuffType);
            const haveS = existing?.stacks    ?? 0;
            const haveI = existing?.intensity ?? 0;
            {
              const needS = cost.stacks    ?? 0;
              const needI = cost.intensity ?? 0;
              // 两个都没填时按老规矩当作"扣 1 层"
              if (!needS && !needI) { if (haveS < 1) { forcedFail = true; break; } }
              if (needS > 0 && haveS < needS) { forcedFail = true; break; }
              if (needI > 0 && haveI < needI) { forcedFail = true; break; }
            }
          }
        }
        if (forcedFail) break;
      }
      if (forcedFail) continue;
      if (reaction) {
        // 消耗校验通过后、发起嵌套对抗前记账，避免递归触发与重复扣次数。
        await ClashManager._bumpLimit(act, item, owner);
        await ClashManager._sendReactionCard(owner, item, act);
      }

      // 倍数默认取自「每」前置条件；若另有 perStack 消耗，消耗算出的倍数一并参与，
      // 全部取最小——前置与消耗都是"必须同时成立"的条件，能跑几倍看最紧的那一个
      const costMultipliers = [];
      let perStackMultiplier = precondMultiplier;
      for (const cost of costs) {
        if (!cost) continue;
        if (cost.type === "random") {
          // 随机消耗：从候选池中随机抽一条可支付的候选来扣（每条候选各自指定 BUFF 与维度：层/级）
          // 例：随机消耗 1 层 或 1 级【生蝶·亡蝶】= 两条候选，同 BUFF、维度分别为 stacks / intensity。
          // 强制：候选全都不足时整条 Activity 不成立（已在上面的预检查里拦下）。
          const pool = Array.isArray(cost.randomPool) ? cost.randomPool.filter(e => e?.buff) : [];
          if (!pool.length) continue;
          // 【每随机消耗】(perEach)：能扣几次就扣几次，每次独立抽一条候选；
          // maxTimes 为上限（0 = 扣到扣不动为止）。扣成功的次数即后续效果的倍数。
          const rndPerEach = cost.perEach === true;
          const rndCap     = rndPerEach ? (cost.maxTimes > 0 ? cost.maxTimes : Infinity) : 1;

          const costTgts = await ClashManager._resolveTargets(cost.target ?? "self", owner, other, cost, ctx);
          const rndTimes = [];
          for (const tgt of costTgts) {
            let paid = 0;
            while (paid < rndCap) {
              const affordable = pool.filter(e => {
                const type     = e.buff === "custom" ? (e.buffCustom || "custom") : e.buff;
                const existing = ClashManager._getBuff(tgt, type);
                const have     = e.dim === "intensity" ? (existing?.intensity ?? 0) : (existing?.stacks ?? 0);
                return have >= Math.max(1, e.amount ?? 1);
              });
              if (!affordable.length) break;
              const pick     = affordable[Math.floor(Math.random() * affordable.length)];
              const pickType = pick.buff === "custom" ? (pick.buffCustom || "custom") : pick.buff;
              const amount   = Math.max(1, pick.amount ?? 1);
              if (pick.dim === "intensity") {
                await ClashManager._reduceBuffIntensity(tgt, pickType, amount);
              } else {
                await ClashManager._reduceBuffStacks(tgt, pickType, amount);
              }
              paid++;
            }
            rndTimes.push(paid);
          }
          // 只有【每】模式才把次数当倍数用；普通随机消耗照旧不影响倍数
          if (rndPerEach) costMultipliers.push(rndTimes.length ? Math.min(...rndTimes) : 0);
        } else if (cost.type === "discard") {
          const result = await ClashManager._discardSkills(owner, cost, ctx, item, other);
          msgs.push(`消耗：${result}`);
          continue;
        } else if (cost.type === "attribute") {
          // 消耗基础属性
          const costTgts = await ClashManager._resolveTargets(cost.target ?? "self", owner, other, cost, ctx);
          const need = cost.value ?? 1;
          for (const tgt of costTgts) {
            const sys = tgt.system;
            if (cost.attrType === "hp") {
              await tgt.update({ "system.hp.value": Math.max(0, (sys.hp?.value ?? 0) - need) });
            } else if (cost.attrType === "sanity") {
              await tgt.update({ "system.sanity.value": clampSanity((sys.sanity?.value ?? SANITY.base) - need) });
            } else if (cost.attrType === "ap") {
              await tgt.update({ "system.ap.value": Math.max(0, (sys.ap?.value ?? 0) - need) });
            }
          }
        } else if (cost.buff) {
          const costBuffType = cost.buff === "custom" ? (cost.buffCustom || "custom") : cost.buff;
          const costTgts = await ClashManager._resolveTargets(cost.target ?? "self", owner, other, cost, ctx);
          if (cost.type === "perStack") {
            // 每：与前置条件的"每"一致——维度可选层数（默认，向下兼容旧数据）或强度，
            // 每 N 为 1 倍，倍数 = floor(数值/N)，可选最大倍数上限（maxTimes，0=无限），
            // 默认只扣整份。全部消耗时扣光所选维度，包括余量和超出上限的部分。
            // 群体目标时逐个扣（与预检查"人人都要够"保持一致），
            // 倍数取所有目标里最小的那个——扣得最少的人决定这次能跑几倍
            const dim = cost.perNDim === "intensity" ? "intensity" : "stacks";
            const n   = Math.max(1, cost.stacks ?? 1);
            const each = [];
            for (const tgt of costTgts) {
              const existing = ClashManager._getBuff(tgt, costBuffType);
              const have     = dim === "intensity" ? (existing?.intensity ?? 0) : (existing?.stacks ?? 0);
              let   times    = Math.floor(have / n);
              if ((cost.maxTimes ?? 0) > 0) times = Math.min(times, cost.maxTimes);
              const amount = cost.consumeAll ? have : times * n;
              if (amount > 0) {
                if (dim === "intensity") await ClashManager._reduceBuffIntensity(tgt, costBuffType, amount);
                else await ClashManager._reduceBuffStacks(tgt, costBuffType, amount);
              }
              each.push(times);
            }
            // 一个目标都没有 = 0 倍（而不是"没这条消耗"，那会让效果按满额跑）
            costMultipliers.push(each.length ? Math.min(...each) : 0);
          } else if (cost.consumeAll) {
            // 扣光：整条 BUFF 直接移除（有多少扣多少，一条都没有也不算失败）。
            // 「消耗所有 X」请用这个，不要再写 stacks: 99 —— 大数走的是强制消耗，
            // 预检查要求真的有 99 层，永远付不起，整条 Activity 会被静默跳过。
            for (const tgt of costTgts) {
              if (ClashManager._getBuff(tgt, costBuffType)) {
                await ClashManager._removeBuff(tgt, costBuffType);
              }
            }
          } else if (cost.type !== "none") {
            // 强制消耗：层数与强度分别扣，填了哪个扣哪个（都没填按扣 1 层）
            const needS = cost.stacks    ?? 0;
            const needI = cost.intensity ?? 0;
            for (const tgt of costTgts) {
              if (needI > 0) await ClashManager._reduceBuffIntensity(tgt, costBuffType, needI);
              if (needS > 0) await ClashManager._reduceBuffStacks(tgt, costBuffType, needS);
              if (!needS && !needI) await ClashManager._reduceBuffStacks(tgt, costBuffType, 1);
            }
          }
        } else if (cost.target === "field" && cost.fieldName) {
          // 公用场地：每 / 强制消耗 / 可选消耗（不足时可选消耗直接跳过，不报错）
          if (cost.type === "perStack") {
            const have  = SinResourceHUD.getFieldResourceStacks(cost.fieldName);
            const n     = Math.max(1, cost.stacks ?? 1);
            let   times = Math.floor(have / n);
            if ((cost.maxTimes ?? 0) > 0) times = Math.min(times, cost.maxTimes);
            const amount = cost.consumeAll ? have : times * n;
            if (amount > 0) await SinResourceHUD.consumeFieldResourceStacks(cost.fieldName, amount);
            costMultipliers.push(times);
          } else if (cost.type !== "none") {
            await SinResourceHUD.consumeFieldResourceStacks(cost.fieldName, cost.stacks ?? 1);
          }
        } else if (cost.target === "sin" && cost.sinType) {
          // 罪孽资源：每 / 强制消耗 / 可选消耗（可选消耗不足时直接跳过，不报错）
          const consume = async (amount) => {
            if (amount > 0) await SinResourceHUD.consumeSins([{ sinType: cost.sinType, amount }]);
          };
          if (cost.type === "perStack") {
            const have  = SinResourceHUD.getSinValue(cost.sinType);
            const n     = Math.max(1, cost.value ?? 1);
            let   times = Math.floor(have / n);
            if ((cost.maxTimes ?? 0) > 0) times = Math.min(times, cost.maxTimes);
            await consume(cost.consumeAll ? have : times * n);
            costMultipliers.push(times);
          } else if (cost.type !== "none") {
            const need = cost.value ?? 1;
            if (SinResourceHUD.getSinValue(cost.sinType) >= need) await consume(need);
          }
        }
      }

      if (costMultipliers.length) {
        // precondMultiplier 没有「每」前置时恒为 1，直接参与 min 会把消耗算出的
        // 倍数一律压回 1（「每消耗 1 层 → 容量 +1」永远只 +1）。
        // 只有真的写了「每」前置时，两个倍数才取小的那个。
        perStackMultiplier = perMultipliers.length
          ? Math.min(precondMultiplier, ...costMultipliers)
          : Math.min(...costMultipliers);
      }

      // ── 效果（effects）────────────────────────────────────────────────
      // 兼容 V1（单对象 effect）和 V2（数组 effects）
      const effects = Array.isArray(act.effects) ? act.effects
        : (act.effect ? [act.effect] : []);

      for (const eff of effects) {
        if (!eff?.type) continue;
        if (reaction && eff.type === "useSkill") {
          await ClashManager._useReactionSkill(eff, owner, reaction.attacker, reaction.defender);
          continue;
        }
        // 连击的第 2 次交锋起：改写技能本身的效果（骰数/面数/基础值/攻击容量/
        // 骰子类型）不再重复执行，否则每交锋一次就再加一遍，3d 会滚成 6d
        if (ctx._comboRound > 1 && ClashManager.COMBO_ONCE_EFFECTS.has(eff.type)) continue;
        // 「每 N」一倍都不够时（倍数 0）：只跳过随倍数缩放的效果，
        // 不随倍数走的效果（转换骰子类型、移除 BUFF 等）照常执行。
        // 例：「消耗所有【炎蝶之棺】回 20 血；每消耗 3 级【烧伤】回 1D6；转成烙印」
        // ——没有烧伤时该少回 1D6，而不是连固定回血和转换一起消失。
        if (perStackMultiplier === 0 && ClashManager.PER_SCALED_EFFECTS.has(eff.type)) continue;
        const effTgts = await ClashManager._resolveTargets(eff.target ?? "self", owner, other, eff, ctx);
        if (effTgts.length === 0) continue;

        for (const effTgt of effTgts) {

        // BUFF 型效果用 intensity/stacks；数值型效果用 value
        // 「每」的倍数对强度与层数一视同仁（两者都只是计数），数值型 val 同样放大
        const intensity = Number(eff.intensity ?? eff.value ?? 1) * perStackMultiplier;
        const stacks    = Number(eff.stacks    ?? 1) * perStackMultiplier;
        const buffType  = eff.buff === "custom" ? (eff.buffCustom || "custom") : (eff.buff || "");
        // 数值型效果（非BUFF）的 perN 倍数：绝对值模式不放大，相对值模式放大
        const _scaleVal = (rawVal, mode) =>
          (mode === "absolute" || perStackMultiplier === 1) ? rawVal : rawVal * perStackMultiplier;

        let descStr = "";
        switch (eff.type) {
          case "discard": {
            // 作为效果无需支付或预检查；无牌时继续其他效果。
            const result = await ClashManager._discardSkills(effTgt, eff, ctx, item, effTgt === owner ? other : owner);
            descStr = `【${effTgt.name}】${result}`;
            break;
          }
          case "addBuff": {
            const round = eff.round ?? "本回合";
            if (round === "本回合和下回合") {
              // 分别写入两条同类 BUFF，本回合立即生效，下回合在回合结束时晋升
              await ClashManager._addBuff(effTgt, buffType, intensity, stacks, "本回合");
              await ClashManager._addBuff(effTgt, buffType, intensity, stacks, "下回合");
            } else {
              await ClashManager._addBuff(effTgt, buffType, intensity, stacks, round);
            }
            const roundLabel = round === "本回合" ? "" : `（${round}）`;
            descStr = stacks === 0 && intensity > 0
              ? `为【${effTgt.name}】添加 ${intensity} 级【${ClashManager._buffLabel(buffType)}】${roundLabel}`
              : `为【${effTgt.name}】添加 ${stacks} 层 ${buffType}（强度 ${intensity}）${roundLabel}`;

            // 【振幅转换】【振幅纠缠】可在编辑器里附带一个【特殊震颤】，
            // 一并施加（顺序：先振幅后震颤，这样转换/并列规则立刻生效）
            if (TREMOR_DEPENDENT_TYPES.includes(buffType) && eff.ampTremor) {
              // 传 0 层 0 级：转换态下等于纯粹改写类型（现有震颤的层数强度不变），
              // 并列（纠缠）态下新建的这条会由 _syncTremorFamily 同步到【震颤】的数值
              await ClashManager._addBuff(effTgt, eff.ampTremor, 0, 0, round);
              descStr += `，并施加【${ClashManager._buffLabel(eff.ampTremor)}】`;
            }
            break;
          }
          case "removeBuff":
            await ClashManager._removeBuff(effTgt, buffType);
            descStr = `移除【${effTgt.name}】的 ${buffType}`;
            break;
          case "hpAdj": {
            const { mode, value: rawVal } = await ClashManager._evalSignedValue(eff.value, eff.intensity);
            const val = _scaleVal(rawVal, mode);
            const cur = effTgt.system?.hp?.value ?? 0;
            const max = effTgt.system?.hp?.max   ?? 1;
            const nv  = mode === "absolute"
              ? Math.max(0, Math.min(max, val))
              : Math.max(0, Math.min(max, cur + val));
            await ClashManager._safeDocUpdate(effTgt, { "system.hp.value": nv });
            descStr = mode === "absolute"
              ? `【${effTgt.name}】HP 调整为 ${nv}`
              : `【${effTgt.name}】HP ${val >= 0 ? "+" : ""}${val}（${cur} → ${nv}）`;
            break;
          }
          case "sanityAdj": {
            const { mode, value: rawVal } = await ClashManager._evalSignedValue(eff.value, eff.intensity);
            const val    = _scaleVal(rawVal, mode);
            const cur    = effTgt.system?.sanity?.value ?? SANITY.base;
            const target = mode === "absolute" ? val : cur + val;
            if (typeof effTgt.setSanity === "function" && effTgt.canUserModify?.(game.user, "update")) {
              await effTgt.setSanity(target);
            } else {
              await ClashManager._safeDocUpdate(effTgt, { "system.sanity.value": clampSanity(target) });
            }
            descStr = mode === "absolute"
              ? `【${effTgt.name}】理智 调整为 ${clampSanity(target)}`
              : `【${effTgt.name}】理智 ${val >= 0 ? "+" : ""}${val}`;
            break;
          }
          case "atkAdj": {
            const val = Number(eff.value ?? eff.intensity ?? 0) * perStackMultiplier;
            const cur = effTgt.system?.atk?.extra ?? 0;
            await ClashManager._safeDocUpdate(effTgt, { "system.atk.extra": cur + val });
            descStr = `【${effTgt.name}】攻击等级 ${val >= 0 ? "+" : ""}${val}`;
            break;
          }
          case "defAdj": {
            const val = Number(eff.value ?? eff.intensity ?? 0) * perStackMultiplier;
            const cur = effTgt.system?.def?.extra ?? 0;
            await ClashManager._safeDocUpdate(effTgt, { "system.def.extra": cur + val });
            descStr = `【${effTgt.name}】防御等级 ${val >= 0 ? "+" : ""}${val}`;
            break;
          }
          case "apAdj": {
            const { mode, value: rawVal } = await ClashManager._evalSignedValue(eff.value, eff.intensity);
            const val = _scaleVal(rawVal, mode);
            const cur = effTgt.system?.ap?.value ?? 0;
            // 行动值没有上限，只保证不为负
            const nv  = mode === "absolute" ? Math.max(0, val) : Math.max(0, cur + val);
            await ClashManager._safeDocUpdate(effTgt, { "system.ap.value": nv });
            descStr = mode === "absolute"
              ? `【${effTgt.name}】行动值 调整为 ${nv}`
              : `【${effTgt.name}】行动值 ${val >= 0 ? "+" : ""}${val}（${cur} → ${nv}）`;
            break;
          }
          case "weightAdj": {
            const { mode, value: rawVal } = await ClashManager._evalSignedValue(eff.value, eff.intensity);
            const val = _scaleVal(rawVal, mode);
            const cur = item.system?.weight ?? 0;
            const nv  = mode === "absolute" ? Math.max(0, val) : Math.max(0, cur + val);
            {
              const _p = ClashManager._modPath(item, "system.weight");
              await ClashManager._stashItemMod(item, _p);
              await ClashManager._safeDocUpdate(item, { [_p]: nv });
            }
            descStr = mode === "absolute"
              ? `【${item.name}】攻击容量 调整为 ${nv}`
              : `【${item.name}】攻击容量 ${val >= 0 ? "+" : ""}${val}（${cur} → ${nv}）`;
            break;
          }
          case "diceAdj": {
            // 骰数：累加或赋值骰子数量，下限 1
            const { mode, value: rawVal } = await ClashManager._evalSignedValue(eff.value, eff.intensity);
            const val = _scaleVal(rawVal, mode);
            const cur = item.system?.diceCount ?? 1;
            const nv  = mode === "absolute" ? Math.max(1, val) : Math.max(1, cur + val);
            {
              const _p = ClashManager._modPath(item, "system.diceCount");
              await ClashManager._stashItemMod(item, _p);
              await ClashManager._safeDocUpdate(item, { [_p]: nv });
            }
            descStr = mode === "absolute"
              ? `【${item.name}】骰数 调整为 ${nv}d`
              : `【${item.name}】骰数 ${val >= 0 ? "+" : ""}${val}（${cur}d → ${nv}d）`;
            break;
          }
          case "diceFacesAdj": {
            // 面数：累加或赋值骰子面数，下限 2
            const { mode, value: rawVal } = await ClashManager._evalSignedValue(eff.value, eff.intensity);
            const val = _scaleVal(rawVal, mode);
            const cur = item.system?.diceFaces ?? 4;
            const nv  = mode === "absolute" ? Math.max(2, val) : Math.max(2, cur + val);
            {
              const _p = ClashManager._modPath(item, "system.diceFaces");
              await ClashManager._stashItemMod(item, _p);
              await ClashManager._safeDocUpdate(item, { [_p]: nv });
            }
            descStr = mode === "absolute"
              ? `【${item.name}】面数 d${cur} → d${nv}`
              : `【${item.name}】面数 ${val >= 0 ? "+" : ""}${val}（d${cur} → d${nv}）`;
            break;
          }
          case "baseValue": {
            // 基础值：累加或赋值固定加值，允许负数
            const { mode, value: rawVal } = await ClashManager._evalSignedValue(eff.value, eff.intensity);
            const val = _scaleVal(rawVal, mode);
            const cur = item.system?.baseValue ?? 0;
            const nv  = mode === "absolute" ? val : cur + val;
            {
              const _p = ClashManager._modPath(item, "system.baseValue");
              await ClashManager._stashItemMod(item, _p);
              await ClashManager._safeDocUpdate(item, { [_p]: nv });
            }
            descStr = mode === "absolute"
              ? `【${item.name}】基础值 调整为 ${nv}`
              : `【${item.name}】基础值 ${val >= 0 ? "+" : ""}${val}（${cur} → ${nv}）`;
            break;
          }
          case "fieldResource": {
            // 公用场地：全局共享计数器，与角色/物品无关，忽略 effTgt 循环（同 diceTypeChg 等）
            const fieldName = eff.fieldName ?? "";
            if (!fieldName) { descStr = "公用场地效果：未填写场地名字"; break; }
            const { mode, value: rawVal } = await ClashManager._evalSignedValue(eff.value, eff.intensity);
            const val = _scaleVal(rawVal, mode);
            const cur = SinResourceHUD.getFieldResourceStacks(fieldName);
            if (mode === "absolute") {
              await SinResourceHUD.setFieldResourceStacks(fieldName, val);
              descStr = `场地【${fieldName}】层数 调整为 ${Math.max(0, val)}`;
            } else {
              await SinResourceHUD.addFieldResourceStacks(fieldName, val);
              descStr = `场地【${fieldName}】层数 ${val >= 0 ? "+" : ""}${val}（${cur} → ${Math.max(0, cur + val)}）`;
            }
            break;
          }
          case "seismicBlast": {
            // 对目标触发【震颤引爆】N 次（N = eff.value），具体规则见 ClashManager.seismicBlast
            // 次数同样吃「每」的倍数（"每 2 级【光札】引爆 1 次"）
            const blastCount = Math.max(1, Math.round(Number(eff.value ?? 1) * perStackMultiplier));
            const { blasts, msgs: blastMsgs } =
              await ClashManager.seismicBlast(effTgt, blastCount, { attacker: owner });
            for (const line of blastMsgs) msgs.push(line);
            descStr = blasts > 0
              ? `【${effTgt.name}】震颤引爆 ×${blasts}`
              : `【${effTgt.name}】无【震颤】状态，震颤引爆未触发`;
            break;
          }
          case "randomBuff": {
            // 从 buffPool 中随机不重复抽取 count 个 BUFF 添加（每项有独立 intensity/stacks）
            const pool  = eff.buffPool ?? [];
            if (!pool.length) { descStr = "随机BUFF：未配置BUFF池"; break; }
            const count = Math.min(Math.max(1, Math.round(Number(eff.count ?? 1))), pool.length);
            const round  = eff.round ?? "本回合";
            const appliedLabels = [];
            // 「每」倍数：整轮抽取重复 N 次，每轮独立洗牌——
            // 「每随机消耗 1 → 随机添加 1」的语义就是抽 N 次，而不是一次抽 N 条
            const draws = Math.max(1, Math.round(perStackMultiplier));
            const chosen = [];
            for (let d = 0; d < draws; d++) {
              const sh = pool.slice();
              for (let i = 0; i < count; i++) {
                const j = i + Math.floor(Math.random() * (sh.length - i));
                [sh[i], sh[j]] = [sh[j], sh[i]];
              }
              chosen.push(...sh.slice(0, count));
            }
            for (const entry of chosen) {
              const b = entry.buff === "custom" ? (entry.buffCustom?.trim() || "custom") : (entry.buff ?? "");
              const n = entry.intensity ?? 1;
              const s = entry.stacks ?? 1;
              if (round === "本回合和下回合") {
                await ClashManager._addBuff(effTgt, b, n, s, "本回合");
                await ClashManager._addBuff(effTgt, b, n, s, "下回合");
              } else {
                await ClashManager._addBuff(effTgt, b, n, s, round);
              }
              // 层/级分开报：池子里常有「同一条 BUFF，一个只给层、一个只给级」的写法，
              // 一律写成 ×N 的话，抽到只给级的那条会显示成「×0」，看着像没生效
              const parts = [];
              if (s > 0) parts.push(`×${s}`);
              if (n > 0) parts.push(`${n} 级`);
              appliedLabels.push(`【${ClashManager._buffLabel(b)}】${parts.join(" ") || "×0"}`);
            }
            const roundLabel = round === "本回合" ? "" : `（${round}）`;
            descStr = `为【${effTgt.name}】随机添加 ${appliedLabels.join("、")}${roundLabel}`;
            break;
          }
          case "triggerBuff": {
            // 触发目标/自身身上 N 层指定BUFF：消耗层数，并立即造成对应伤害
            // 震颤不参与此效果（使用 seismicBlast）
            const buffType = eff.trigBuff === "custom"
              ? (eff.trigBuffCustom?.trim() ?? "")
              : (eff.trigBuff ?? "");
            if (!buffType) { descStr = `触发BUFF：未指定BUFF类型`; break; }

            const wantStacks  = Math.max(1, Math.round(Number(eff.trigStacks ?? 1)));
            const existBuff   = ClashManager._getBuff(effTgt, buffType);
            if (!existBuff || (existBuff.stacks ?? 0) <= 0) {
              descStr = `【${effTgt.name}】无【${ClashManager._buffLabel(buffType)}】，触发未生效`;
              break;
            }

            const actualStacks = Math.min(wantStacks, existBuff.stacks ?? 0);
            const intensity    = existBuff.intensity ?? 0;
            await ClashManager._reduceBuffStacks(effTgt, buffType, actualStacks);

            // 各特殊BUFF对应的即时伤害规则
            const HP_DMG_BUFFS = new Set(["burn", "bleed", "rupture"]);
            let totalDmg = 0;
            let dmgNote  = "";
            if (HP_DMG_BUFFS.has(buffType) && intensity > 0) {
              totalDmg = actualStacks * intensity;
              dmgNote  = `，受到 ${totalDmg} 点伤害（${actualStacks}×${intensity}）`;
            } else if (buffType === "sinking" && intensity > 0) {
              const { sanityDmg, sinkingGloomDmg } = await ClashManager.applySinking(effTgt, intensity, { stacks: actualStacks });
              if (sanityDmg) dmgNote = `，理智 -${sanityDmg}`;
              if (sinkingGloomDmg || !sanityDmg) dmgNote += `，受到 ${sinkingGloomDmg} 点【忧郁】伤害`;
            }
            if (totalDmg > 0) {
              const curHp = effTgt.system?.hp?.value ?? 0;
              await ClashManager._safeDocUpdate(effTgt, { "system.hp.value": Math.max(0, curHp - totalDmg) });
            }

            const buffLabel = ClashManager._buffLabel(buffType);
            descStr = `【${effTgt.name}】触发 ${actualStacks} 层【${buffLabel}】${dmgNote}`;
            await ClashManager._tickFieldResources(buffType, intensity, actualStacks);
            break;
          }
          case "extraDamage": {
            // 追加伤害：按选定物理分类/罪孽类型乘抗性算出最终伤害数值，
            // 跳过的只是"第一次伤害"（拼点/骰数结算流程本身，不会二次拼点），
            // 但仍需走完整的承受结算管线（护盾吸收/混乱阈值判定/自定义BUFF承伤
            // 钩子如【百折不挠】等），因此改为调用 _applyAndSendTake 而非直接扣HP。
            const rawVal = await ClashManager._evalValue(eff.value);
            const scaled = _scaleVal(rawVal, "relative"); // 始终按倍数缩放（无绝对值语义）
            const physMult = eff.dmgCategory
              ? ClashManager._parseResistance(ClashManager._getEffectiveResistances(effTgt)[eff.dmgCategory] ?? "x1.0")
              : 1.0;
            const sinMult = eff.dmgSinType
              ? ClashManager._parseResistance(effTgt.system?.egoResistances?.[eff.dmgSinType] ?? "x1.0")
              : 1.0;
            const dmg = Math.max(0, Math.round(scaled * physMult * sinMult));
            const catLabel = eff.dmgCategory ? `【${ClashManager._catLabel(eff.dmgCategory)}】` : "";
            const sinLabel = eff.dmgSinType   ? `【${ClashManager._sinLabel(eff.dmgSinType)}】`   : "";
            descStr = `对【${effTgt.name}】造成 ${dmg} 点${catLabel}${sinLabel}追加伤害（结算详情见承受结算消息）`;
            if (dmg > 0) {
              // 对抗结算中：排队等【结算结果】，不在按钮之前就把血扣了
              const _src = (act?.name ?? "").trim() || item?.name || "";
              const queued = ClashManager.queueExtraDamage(effTgt, dmg, {
                attacker: owner, category: eff.dmgCategory ?? "", sinType: eff.dmgSinType ?? "",
                item, source: _src });
              if (!queued) {
                await ClashManager._applyAndSendTake(effTgt, dmg,
                  { attacker: owner, takeLabel: ClashManager.extraDmgLabel(_src),
                    category: eff.dmgCategory ?? "", sinType: eff.dmgSinType ?? "", item });
              }
            }
            break;
          }
          case "panicCardSwap": {
            // 替换恐慌卡：按名字在世界物品 / 合集包里检索一张恐慌卡，
            // 嵌入目标角色并占住对应槽位（BOSS 的"给你换一张陷入恐慌"）
            const pcName = (eff.panicCardName ?? "").trim();
            if (!pcName) { descStr = "替换恐慌卡：未配置卡名"; break; }
            const pcSlot = eff.panicSlot === "lowMorale" ? "lowMorale" : "panic";
            const pcLabel = (CONFIG.LIMBUSCOMPANY?.PANIC_TYPES ?? {})[pcSlot] ?? pcSlot;
            if (!effTgt) { descStr = "替换恐慌卡：没有目标"; break; }
            const src = await ClashManager._findPanicCardByName(pcName);
            if (!src) { descStr = `替换恐慌卡：找不到恐慌卡【${pcName}】`; break; }
            // 卡上标了另一种类型就不给放，和角色卡拖放同一套校验
            const srcType = src.system?.panicType ?? "";
            if (srcType && srcType !== pcSlot) {
              descStr = `替换恐慌卡：【${src.name}】是「`
                + `${(CONFIG.LIMBUSCOMPANY?.PANIC_TYPES ?? {})[srcType] ?? srcType}」卡，放不进「${pcLabel}」槽`;
              break;
            }
            const ok = await ClashManager.swapPanicCard(effTgt, pcSlot, src);
            descStr = ok
              ? `【${effTgt.name}】的「${pcLabel}」更换为【${src.name}】`
              : `替换恐慌卡：无法写入【${effTgt.name}】`;
            break;
          }
          case "noDamage": {
            // 仅写入本方这一次出骰的上下文。拼点重投沿用，下一次出手重新判断。
            if (trigger === "攻击前") {
              ctx.noDamage = true;
              descStr = "本骰不造成伤害，跳过命中";
            }
            break;
          }
          case "noClashChg": {
            // 【无法拼点】：卡面的布尔字段，不是骰子类型，所以单开一条。
            // 默认**临时**（登记 tempMods，[攻击后] 自动还原）；
            // 勾了「永久」就直接写死，并把该路径从 tempMods 里摘掉——
            // 同一次攻击里若先有临时改动记过原值，不摘的话 [攻击后] 会拿
            // 那个旧原值把永久改动一起抹平。
            if (item) {
              const on   = eff.noClashVal !== false;      // 缺省视为"变成无法拼点"
              const perm = eff.durMode === "permanent";
              const _p   = ClashManager._modPath(item, "system.noClash");
              if (perm) await ClashManager._forgetItemMod(item, _p);
              else      await ClashManager._stashItemMod(item, _p);
              await ClashManager._safeDocUpdate(item, { [_p]: on });
              descStr = `【${item.name}】${on ? "变为" : "解除"}【无法拼点】${perm ? "（永久）" : ""}`;
            }
            break;
          }
          case "diceTypeChg": {
            const newDiceType = eff.diceTypeVal ?? "normal";
            if (item) {
              const _p = ClashManager._modPath(item, "system.diceType");
              await ClashManager._stashItemMod(item, _p);
              await ClashManager._safeDocUpdate(item, { [_p]: newDiceType });
              const label = newDiceType === "unbreakable" ? "不可摧毁" : "一般骰子";
              descStr = `【${item.name}】骰子类型变更为【${label}】`;
            }
            break;
          }
          case "rangeChg": {
            // 【范围修改】只作用于**当前装备的武器**，其他部位一律忽略。
            // 这是持久改动（不随攻击后还原）——"拉弓姿势"要一直保持到
            // 玩家自己换回来，所以写进武器数据，权限不足时转交 GM 代执行。
            const weapon = ClashManager._activeWeaponOf(effTgt ?? owner);
            if (!weapon) { descStr = "范围修改：没有已装备的武器"; break; }
            const mode = eff.rangeMode === "ranged" ? "ranged" : "melee";
            const val  = Math.max(0, parseInt(eff.rangeValue ?? 1) || 0);
            await ClashManager._safeDocUpdate(weapon, {
              "system.rangeType": mode,
              "system.range":     val,
            });
            const ft = (val * 5 + 2.5).toFixed(1);
            descStr = `【${weapon.name}】转为${mode === "ranged" ? "远程" : "近战"}，`
              + `攻击范围 ${val} 格（${ft}ft）`;
            break;
          }
          case "relatedSkillConvert": {
            // 相关技能转换：将"本骰"（item）永久替换为角色背包/技能列表中按名字检索到的技能。
            // 旧版"随机/指定序号"（需要在技能上预先配置一个 UUID 池、互相套娃）已移除，
            // 改为直接按名字检索已拥有的技能，无需任何预配置，
            // 也不受合集包提取后 UUID 变化的影响。
            const relOwner = item?.parent ?? owner;
            if (!relOwner || !item) { descStr = "相关技能转换：找不到所属角色"; break; }

            const name = (eff.relSkillName ?? "").trim();
            if (!name) { descStr = "相关技能转换：未配置技能名字"; break; }
            const newItem = (relOwner.items ?? []).find(it => it.type === "skill" && it.name === name && it.id !== item.id);
            if (!newItem) { descStr = `相关技能转换：背包中找不到技能【${name}】`; break; }
            // 转换时长：permanent（字段缺省值，老数据；**长休也不还原**）/
            //           afterUse（转换后的技能被用掉一次）/ afterClash（本次结算后）/
            //           endOfTurn（本回合结束时）/ untilRest（长休时还原）
            //
            // untilRest 不需要自己的到期检查：它只登记进临时转换表，而长休调的是
            // _revertTempSkillConverts(actor, "all")，会把表里剩下的全部还原。
            // 换句话说"没有更早的到期条件"就是它的语义。
            const relUntil = ["afterUse", "afterClash", "endOfTurn", "untilRest"].includes(eff.relDuration)
              ? eff.relDuration : "";
            // 换掉的槽位由 replaceSkillSlot 直接报回来（它自己最清楚动了哪几格）。
            // 事后再 findSkillSlot 找是错的：那时槽位里装的已经是新技能，同一 tick 里
            // system 也可能没刷新，取不到就退化成按 id 还原，会把「另一个槽也变成了
            // 同一个强化形态」的那一格一起改掉——基础技能格因此变成了守备技能。
            const replaced = await relOwner.replaceSkillSlot?.(item.id, newItem.id);
            // 临时转换：登记还原任务，**每个被换掉的槽位各记一条**。
            // 只有真的发生了替换才登记——若槽位里本来就是目标技能（比如已被另一条
            // "永久转换"换上去了），replaceSkillSlot 返回 false，这里什么都不记，
            // 到点也就不会把别人的永久状态还原掉。
            if (replaced && relUntil) {
              for (const slot of (Array.isArray(replaced) ? replaced : [null])) {
                await ClashManager._pushTempSkillConvert(relOwner, item.id, newItem.id, relUntil, slot);
              }
            }
            const relUntilLabel = relUntil === "afterUse"   ? "（使用一次后还原）"
                                : relUntil === "afterClash" ? "（本次结算后还原）"
                                : relUntil === "endOfTurn"  ? "（本回合结束时还原）"
                                : relUntil === "untilRest"  ? "（长休时还原）" : "永久";
            // 换掉的正是**本次实际打出的那一骰**时，告诉结算流程一声：
            // 它手里攥的还是老卡的引用，图标、名字、骰式都会停在转换前。
            // （只在 [攻击前] 之后那一处生效——再往后骰子已经投完了。）
            if (replaced && ctx && (ctx._currentItemId ?? item.id) === item.id) {
              ctx._convertedActingId = newItem.id;
            }
            descStr = replaced
              ? `【${item.name}】${relUntil ? "临时" : relUntilLabel}转换为【${newItem.name}】${relUntil ? relUntilLabel : ""}`
              : `相关技能转换：未找到【${item.name}】所在的技能槽位`;
            break;
          }
          case "useSkill": {
            // 由效果的【目标】来使用技能（target=自己时即 owner 本身）
            const useTgt  = effTgt ?? owner;
            let skillItem = null;
            if (eff.skillRef === "name") {
              // 按名字在角色背包/技能列表中检索：比 UUID 更稳定（合集包提取后 UUID 会变，名字不变）
              const name = (eff.skillName ?? "").trim();
              if (!name) { descStr = "useSkill：未配置技能名字"; break; }
              skillItem = (useTgt?.items ?? []).find(it => it.type === "skill" && it.name === name) ?? null;
              if (!skillItem) { descStr = `useSkill：背包中找不到技能【${name}】`; break; }
            } else {
              // 标签+等级：在目标的技能列表中按 tags / level 检索
              const tag = (eff.skillTag ?? "").trim();
              const lv  = parseInt(eff.skillLevel) || 0;
              if (!tag) { descStr = "useSkill：未配置技能标签"; break; }
              skillItem = ClashManager._findSkillByTagLevel(useTgt, tag, lv);
              if (!skillItem) {
                descStr = `useSkill：背包中找不到标签为【${tag}】${lv > 0 ? ` Lv.${lv}` : ""}的技能`;
                break;
              }
            }
            // 守备技能 → 触发其[使用时] Activities
            if (skillItem.system?.type === "defense") {
              await ClashManager._applyActivities(skillItem, "使用时", {
                owner: useTgt, atkActor: ctx.atkActor, defActor: ctx.defActor,
                _fireCounts: {}, _actMsgs: ctx._actMsgs ?? [],
              });
              descStr = `【${useTgt?.name ?? ""}】触发【${skillItem.name}】[使用时]`;
            } else {
              // 非守备技能 → 弹出对抗发起窗口（仅限有 AP 的场景，AP 不足则跳过）
              const curAP = useTgt?.system?.ap?.value ?? 0;
              if (useTgt && curAP <= 0) await ClashManager._safeDocUpdate(useTgt, { "system.ap.value": 1 });
              // reactTarget 预锁这次对抗打谁（与 _useReactionSkill 同名同义）：
              //   attacker ＝本次结算的攻击方（如 [拼点失败] 时反打赢了自己的那个人）
              //   defender ＝本次结算的防守方（补刀友方正在打的目标）
              //   none / 不填 ＝不指定，谁都能响应
              const rt = eff.reactTarget ?? "none";
              let tgtId = "";
              if      (rt === "attacker") tgtId = ctx.atkActor?.id ?? "";
              else if (rt === "defender") tgtId = ctx.defActor?.id ?? "";
              // 指定目标不能是自己，否则发出的对抗卡没人能响应
              if (tgtId === useTgt?.id) tgtId = "";
              // 对抗结算中：排队等【结算结果】，别抢在伤害落地之前把下一击打出去
              const queued = ClashManager.queueSkillLaunch(useTgt, skillItem, tgtId);
              if (!queued) await ClashManager.showInitiateDialog(useTgt, skillItem, -2, tgtId);
              descStr = `【${useTgt?.name ?? ""}】发起对抗：【${skillItem.name}】`
                      + (queued ? "（结算后）" : "");
            }
            break;
          }
          default:
            // relatedSkillConvert 等其他特殊效果暂不在此处理
            descStr = `${eff.type} 效果触发`;
            break;
        }

        const actName = act.name ? `${act.name}：` : "";
        if (descStr) msgs.push(`${actName}${descStr}`);
        } // end for effTgt
      }

      if (msgs.length > _msgMark) firedActs.push({ act, lines: msgs.slice(_msgMark) });

      // 记录触发次数（写入 actor flags 以实现跨 action 持久化）
      if (!reaction && (limitType === "perTurn" || limitType === "perEncounter") && limitCount > 0 && owner) {
        const flagKey = limitType === "perTurn" ? "turnFireCounts" : "encounterFireCounts";
        const counts  = foundry.utils.deepClone(owner.getFlag?.("limbusCompany_FVTT", flagKey) ?? {});
        counts[actKey] = (counts[actKey] ?? 0) + 1;
        // setFlag 本质是 Actor update，跨所有权时需委托 GM
        await ClashManager._safeDocUpdate(owner, { [`flags.limbusCompany_FVTT.${flagKey}`]: counts });
      }
    }

    if (msgs.length === 0) return;

    // 若 ctx 提供了共享收集桶，则延迟汇总（避免一次对抗产生多条 ChatMessage 触发 Foundry 清理竞态）
    if (Array.isArray(ctx._actMsgs)) {
      ctx._actMsgs.push({ trigger, itemName: item?.name ?? "", ownerName: owner?.name ?? "", msgs });
      return;
    }

    // 【激活】([使用时]) 有自己的卡：头「装备激活」+ 角色名，
    // 下面按 activity 列「物品名：前置条件」与效果说明
    if (trigger === "使用时") {
      await ClashManager._sendActivateCard(owner, item, firedActs);
      return;
    }

    // 无收集桶时立即发（其余独立触发场景）
    await ClashManager._safeChatCreate({
      speaker: ChatMessage.getSpeaker({ actor: owner }),
      content: ClashManager._buildActMsgContent([{ trigger, itemName: item?.name ?? "", msgs }]),
    });
  }

  /**
   * 将收集桶中的活动消息一次性发出（一次对抗只发一条汇总 ChatMessage）。
   * @param {object[]} actMsgs  ctx._actMsgs 数组
   * @param {Actor}    speaker  消息发言人（通常为攻击方）
   */
  /* ─── 环境收集桶 ────────────────────────────────────────────────────────
   * [陷入混乱时] 这类触发没有固定归属：可能发生在承受伤害的那一刻（→ 承受结算），
   * 也可能发生在回合结束的跳动伤害里（→ 先攻骰掷的「上回合结束」）。
   * 由外层把当前该收进哪里登记在这里，触发方只管往里丢。
   * ──────────────────────────────────────────────────────────────────── */

  /** @type {object[]|null} */
  static _ambientActMsgs = null;

  /** 有环境桶就收进去并返回 true；没有则由调用方自己发消息 */
  static pushAmbient(entries) {
    if (!ClashManager._ambientActMsgs || !entries?.length) return false;
    ClashManager._ambientActMsgs.push(...entries);
    return true;
  }

  static async _flushActMsgs(actMsgs, speaker, { title = "" } = {}) {
    if (!actMsgs?.length) return;
    await ClashManager._safeChatCreate({
      speaker: ChatMessage.getSpeaker({ actor: speaker }),
      content: ClashManager._buildActMsgContent(actMsgs, title),
    });
  }

  /** 构建活动效果汇总消息的 HTML 内容。指定 title 时始终折叠为一条摘要。 */
  static _buildActMsgContent(entries, title = "") {
    const rows = entries.map(({ trigger, itemName, ownerName, msgs }) => `
      <div style="margin-bottom:4px;">
        <span style="font-weight:bold;color:#C9A84C;">⚡ [${trigger}] ${ownerName && ownerName !== itemName ? `${ownerName}·` : ""}${itemName}</span>
        ${msgs.map(m => `<div style="color:#E8C9A2;padding-left:8px;">${m}</div>`).join("")}
      </div>`).join(ClashManager._goldDivider());
    const body = `<div style="font-size:.8rem;line-height:1.7;">${rows}</div>`;
    // 无标题且条目不多时直接平铺；否则折叠详情
    if (!title && entries.length <= 2) {
      return `<div class="limbus-clash-card">${body}</div>`;
    }
    const summaryLabel = title
      ? `▼ ${title}：详细信息（${entries.length} 条触发效果）`
      : `▼ 详细信息（${entries.length} 条触发效果）`;
    return `<div class="limbus-clash-card">
      <details>
        <summary style="cursor:pointer;font-size:.8rem;color:#C9A84C;font-weight:bold;user-select:none;list-style:none;">
          ${summaryLabel}
        </summary>
        ${body}
      </details>
    </div>`;
  }

  /**
   * 包装 ChatMessage.create()，捕获 Foundry v13 自动清理竞态产生的"does not exist"错误，
   * 避免 Uncaught (in promise) 污染控制台。
   */
  static async _safeChatCreate(data) {
    try {
      return await ChatMessage.create(data);
    } catch (err) {
      // 忽略 Foundry 内部消息清理竞态错误（"ChatMessage X does not exist!"）
      if (err?.message?.includes("does not exist")) return null;
      throw err;
    }
  }

  /**
   * 处理【流血】：持有 bleed 的角色执行攻击动作时，受到强度点固定伤害，层数-1。
   * @param {Actor} actor  持有 bleed 的攻击方/响应方
   * @returns {number} 实际造成的流血伤害（0 = 未触发）
   */
  /**
   * 守方这次防御算不算「攻击动作」——决定守方的【流血】发不发作。
   * 【反击】反手打人、【可拼点反击】【可拼点格挡】有拼点对抗动作，都算；
   * 【闪避】【格挡】只是躲和挡，不算。进攻方不受此限，永远发作。
   * @param {string} defCategory
   */
  static _defActsAsAttack(defCategory) {
    return ["counter", "clashCounter", "clashBlock"].includes(defCategory);
  }

  static async _processBleed(actor) {
    const buff = ClashManager._getBuff(actor, "bleed");
    if (!buff || buff.stacks <= 0) return 0;

    const _bleedMods = ClashManager.applyTickDamageMods(actor, buff.intensity ?? 0, "bleed");
    const dmg   = _bleedMods.damage;
    const oldHp = actor.system.hp?.value ?? 0;
    const newHp = ClashManager.applyHpFloor(oldHp, oldHp - dmg, _bleedMods.hpFloor);

    const maxHpForBleed      = actor.system.hp?.max ?? 1;
    const _BC_TYPES          = CONFIG.LIMBUSCOMPANY?.CHAOS_TYPES ?? ["chaos", "chaos_plus", "chaos_double_plus"];
    const _BC_NAMES          = CONFIG.LIMBUSCOMPANY?.CHAOS_NAMES ?? ["陷入混乱", "陷入混乱+", "陷入混乱++"];
    const bleedChaosCount    = (actor.system.chaosThresholds ?? []).filter(
      t => !t.triggered && newHp <= maxHpForBleed * t.percent / 100
    ).length;
    const bleedExistingType  = (actor.system.buffs ?? []).find(b => _BC_TYPES.includes(b.type))?.type;
    const bleedCurrentLevel  = bleedExistingType ? (_BC_TYPES.indexOf(bleedExistingType) + 1) : 0;
    const bleedNewLevel      = Math.min(3, bleedCurrentLevel + bleedChaosCount);
    const bleedChaosName     = _BC_NAMES[bleedNewLevel - 1] ?? "陷入混乱";
    // 层数-1 与场地资源是「发作」本身的记账，攻击当下就结算；
    // 掉血则和拼点伤害一样延后到【结算结果】，好并进同一张承受结算卡。
    await ClashManager._reduceBuffStacks(actor, "bleed");
    await ClashManager._tickFieldResources("bleed", dmg, 1);

    if (ClashManager._bleedBuf) {
      ClashManager._bleedBuf.push({ actorId: actor.id, dmg, hpFloor: _bleedMods.hpFloor ?? null });
      return dmg;
    }

    // 缓冲没开（非对抗路径）：当场扣血、当场公示
    await ClashManager._safeDocUpdate(actor, { "system.hp.value": newHp });
    if (actor.checkAndTriggerChaos) await actor.checkAndTriggerChaos(newHp, oldHp, { silent: true });
    await ClashManager._sendBleedMsgs([
      `<strong>${actor.name}</strong>【流血】发作：受到 <strong>${dmg}</strong> 点固定伤害。`
      + `（HP ${oldHp} → ${newHp}）`
      + (bleedChaosCount > 0 ? `　<span style="color:#E84444;font-weight:bold;">——【${bleedChaosName}】！</span>` : ""),
    ], actor);
    return dmg;
  }

  /* ─── 【流血】发作消息缓冲：攒到【结算结果】之后再公示 ─────────────────── */

  /** @type {string[]|null} */
  static _bleedBuf = null;

  static _beginBleedBuf() {
    // 兜底：上一场若走了没有结算卡的分支，攒下的内容不至于永远消失
    const left = ClashManager._bleedBuf;
    ClashManager._bleedBuf = [];
    if (left?.length) ClashManager.settleBleedNow(left);
  }

  /** 取走缓冲内容并关闭缓冲（塞进卡片 flags，等结算时再发） */
  static _takeBleedBuf() {
    const buf = ClashManager._bleedBuf ?? [];
    ClashManager._bleedBuf = null;
    return buf;
  }

  /** 非对抗路径的流血公示（对抗路径走 settleBleed，并进承受结算卡） */
  static async _sendBleedMsgs(lines, actor = null) {
    if (!lines?.length) return;
    await ClashManager._safeChatCreate({
      speaker: actor ? ChatMessage.getSpeaker({ actor }) : undefined,
      content: `<div class="limbuscompany chat-clash">${lines.map(l => `<div>${l}</div>`).join("")}</div>`,
    });
  }

  /**
   * 没有【结算结果】按钮的分支：当场结算流血。
   * 外层聚合还开着（建卡时调用就是这种情况）就只记账，交给外层那次 flush ——
   * 自己再 _beginTakeAgg 会把外层攒的记录整个顶掉。
   */
  static async settleBleedNow(entries) {
    if (!entries?.length) return;
    if (ClashManager._takeAgg) { await ClashManager.settleBleed(entries); return; }
    ClashManager._beginTakeAgg();
    await ClashManager.settleBleed(entries);
    await ClashManager._flushTakeAgg();
  }

  /**
   * 【结算结果】按下时结算攒下的流血：扣血 + 检查混乱，并把「流血发作」记进
   * 承受结算的聚合表——这样它就是那张卡上的一行，而不是又一条独立消息。
   * 必须在拼点伤害之前调用：聚合的「先前生命值」取第一条记录，流血发生在前。
   * @param {{actorId:string,dmg:number,hpFloor:number|null}[]} entries
   */
  static async settleBleed(entries) {
    for (const e of (entries ?? [])) {
      const actor = game.actors.get(e?.actorId ?? "");
      if (!actor || !(e.dmg > 0)) continue;
      const oldHp = actor.system?.hp?.value ?? 0;
      const newHp = ClashManager.applyHpFloor(oldHp, oldHp - e.dmg, e.hpFloor);
      await ClashManager._safeDocUpdate(actor, { "system.hp.value": newHp });
      if (actor.checkAndTriggerChaos) {
        await actor.checkAndTriggerChaos(newHp, oldHp, { silent: true, source: "bleed" });
      }
      ClashManager._recordTake(actor, {
        damage: 0, oldHp, finalHp: newHp, maxHp: actor.system?.hp?.max ?? 1,
      }, {
        extraRows: [{ k: "流血发作", v: `受到 <b>${oldHp - newHp}</b> 点固定伤害` }],
      });
    }
  }

  static _effectDesc(item) {
    const sys = item?.system ?? {};
    const manualDesc = sys.effectDesc ?? "";

    const actLines = [];
    if (Array.isArray(sys.activities)) {
      for (const act of sys.activities) {
        if (!act.trigger) continue;
        const effStr = ClashManager._actStr(act);
        if (effStr) actLines.push(`[${act.trigger}] ${effStr}`);
      }
    }

    // 无任何描述：返回空字符串
    if (!manualDesc && !actLines.length) return "";

    // 手写描述直接显示；Activity 自动描述折叠隐藏
    const manualHtml = manualDesc
      ? `<div style="color:#9A8462;">${manualDesc}</div>`
      : "";
    const actHtml = actLines.length
      ? `<details style="margin-top:2px;">
           <summary style="cursor:pointer;color:#6A7A5A;font-size:.75rem;list-style:none;">
             ▸ 技能效果详情
           </summary>
           ${actLines.map(l => `<div style="color:#6A7A5A;padding-left:6px;">${l}</div>`).join("")}
         </details>`
      : "";

    return manualHtml + actHtml;
  }

  static _actStr(act) {
    // 兼容 V1（单对象 effect）和 V2（数组 effects）
    const eff = act.effect ?? (Array.isArray(act.effects) ? act.effects[0] : null);
    if (!eff?.type) return "";
    const t   = eff.type;
    const tgt = eff.target === "self" ? "自己" : "目标";
    const buffName = eff.buff === "custom" ? (eff.buffCustom || "自定义") : ClashManager._buffLabel(eff.buff ?? "");
    if (t === "discard") return `令${tgt}丢弃${ClashManager._discardLabel(eff)}技能`;
    if (t === "addBuff" && eff.stacks === 0 && eff.intensity > 0)
      return `为${tgt}添加 ${eff.intensity} 级【${buffName}】`;
    if (t === "addBuff")    return `为${tgt}添加 ${eff.stacks ?? 1} 层 ${buffName}`;
    if (t === "removeBuff") return `移除${tgt}的${buffName}`;
    if (t === "hpAdj")    { const v = eff.value ?? eff.intensity ?? 0; return `${tgt}生命值 ${v >= 0 ? "+" : ""}${v}`; }
    if (t === "sanityAdj"){ const v = eff.value ?? eff.intensity ?? 0; return `${tgt}理智 ${v >= 0 ? "+" : ""}${v}`; }
    if (t === "apAdj")       { const v = eff.value ?? eff.intensity ?? 0; return `${tgt}行动值 ${v >= 0 ? "+" : ""}${v}`; }
    if (t === "weightAdj")   { const v = eff.value ?? eff.intensity ?? 0; return `技能攻击容量 ${v >= 0 ? "+" : ""}${v}`; }
    if (t === "diceAdj")     { const v = eff.value ?? eff.intensity ?? 0; return `技能骰数 ${v >= 0 ? "+" : ""}${v}`; }
    if (t === "diceFacesAdj"){ const v = eff.value ?? eff.intensity ?? 0; return `技能面数 → d${v}`; }
    if (t === "baseValue")   { const v = eff.value ?? eff.intensity ?? 0; return `技能基础值 ${v >= 0 ? "+" : ""}${v}`; }
    if (t === "seismicBlast") return `对${tgt}触发震颤引爆 ×${eff.value ?? 1}`;
    if (t === "panicCardSwap") {
      const slotLabel = (CONFIG.LIMBUSCOMPANY?.PANIC_TYPES ?? {})[eff.panicSlot ?? "panic"] ?? "陷入恐慌";
      return `将${tgt}的「${slotLabel}」更换为【${(eff.panicCardName ?? "").trim() || "?"}】`;
    }
    if (t === "panicCardSwap") {
      const slotLabel = (CONFIG.LIMBUSCOMPANY?.PANIC_TYPES ?? {})[eff.panicSlot ?? "panic"] ?? "陷入恐慌";
      return `将${tgt}的「${slotLabel}」更换为【${(eff.panicCardName ?? "").trim() || "?"}】`;
    }
    if (t === "panicCardSwap") {
      const sl = (CONFIG.LIMBUSCOMPANY?.PANIC_TYPES ?? {})[eff.panicSlot ?? "panic"] ?? "陷入恐慌";
      return `将${tgt}的「${sl}」更换为【${eff.panicCardName || "?"}】`;
    }
    if (t === "triggerBuff") {
      const bn = eff.trigBuff === "custom" ? (eff.trigBuffCustom || "自定义") : ClashManager._buffLabel(eff.trigBuff ?? "");
      return `触发${tgt} ${eff.trigStacks ?? 1} 层 ${bn}`;
    }
    if (t === "randomBuff") {
      const pool  = (eff.buffPool ?? []).map(e => ClashManager._buffLabel(e.buff ?? "")).join("、");
      const count = eff.count ?? 1;
      return `为${tgt}随机抽取 ${count} 个BUFF（${pool || "未配置"}）`;
    }
    if (t === "noDamage") {
      const pres = act.preconditions ?? (act.precondition ? [act.precondition] : []);
      const condition = pres.map(p => ClashManager._preStr(p)).filter(Boolean).join("且");
      return condition ? `若${condition}，本骰不造成伤害` : "本骰不造成伤害";
    }
    if (t === "noClashChg") {
      const on = eff.noClashVal !== false;
      return `本技能${on ? "变为" : "解除"}【无法拼点】${eff.durMode === "permanent" ? "（永久）" : ""}`;
    }
    if (t === "diceTypeChg") {
      const label = eff.diceTypeVal === "unbreakable" ? "不可摧毁" : "一般骰子";
      return `技能骰子类型变更为【${label}】`;
    }
    return "";
  }

  static _goldDivider() {
    return `<div style="height:1px;margin:8px 0;background:linear-gradient(90deg,transparent 0%,#C9A84C 30%,#C9A84C 70%,transparent 100%);"></div>`;
  }

  /**
   * 生命值结算块：先前生命值（含蓝色护盾） → 现在生命值，血条带混乱阈值刻度，
   * 下接若干条触发行。承受结算与容量扩散共用，后者传 sm:true 用 40px 缩小版。
   *
   * @param {object}  o
   * @param {Actor}   o.actor
   * @param {number}  o.oldHp    结算前生命值
   * @param {number}  o.newHp    结算后生命值
   * @param {number}  o.maxHp
   * @param {number}  [o.shield] 结算前的护盾层数（蓝色写在先前生命值上）
   * @param {{k:string,v:string}[]} [o.triggers] 触发行
   * @param {boolean} [o.sm]     40px 缩小版
   */
  static _hpBlock({ actor, oldHp, newHp, maxHp, shield = 0, triggers = [], sm = false }) {
    const pct  = (v) => Math.max(0, Math.min(100, (v / Math.max(1, maxHp)) * 100));
    const now  = pct(newHp);
    const lost = Math.max(0, pct(oldHp) - now);

    // 混乱阈值刻度：已击穿的压成灰色
    const thrs = (actor?.system?.chaosThresholds ?? [])
      .map(t => `<div class="thr${t.triggered ? " fired" : ""}" style="left:${t.percent}%"></div>`)
      .join("");

    const num = `<span class="lc-hp-num">
      <span class="from">${oldHp}${shield > 0 ? `<span class="sh">+${shield}</span>` : ""}</span>
      <span class="arw">→</span><span class="to">${newHp}</span>
      <span class="max">/ ${maxHp}</span>
    </span>`;

    const head = sm
      ? `<div class="row40">
           <img src="${actor?.img ?? "icons/svg/mystery-man.svg"}" alt="">
           <span class="who">${actor?.name ?? ""}</span>
           ${num}
         </div>`
      : num;

    const trigRows = triggers.length
      ? `<div class="lc-take-trig">${triggers
          .map(t => `<div class="r"><span class="k">${t.k}</span><span class="v">${t.v}</span></div>`)
          .join("")}</div>`
      : "";

    return `<div class="lc-hp-blk${sm ? " sm" : ""}">
      ${head}
      <div class="lc-hp-bar">
        <div class="fill" style="width:${now.toFixed(1)}%"></div>
        ${lost > 0 ? `<div class="ghost" style="left:${now.toFixed(1)}%;width:${lost.toFixed(1)}%"></div>` : ""}
        ${thrs}
      </div>
      ${trigRows}
    </div>`;
  }

  static _chatHeader(actor, title) {
    const img  = actor?.img ?? "icons/svg/mystery-man.svg";
    const name = actor?.name ?? "未知";
    return `
      <div style="display:flex;align-items:center;gap:10px;margin-bottom:6px;">
        <img src="${img}" style="width:50px;height:50px;border-radius:50%;object-fit:cover;border:2px solid #C9A84C;flex-shrink:0;" alt="">
        <div>
          <div style="font-size:20px;font-weight:bold;color:#E8C9A2;">${title}</div>
          <div style="font-size:13px;color:#E8CAA1;">${name}</div>
        </div>
      </div>`;
  }

  static _skillRow(item) {
    const sys      = item?.system ?? {};
    const catIcon  = ClashManager._catIcon(sys.category);
    const catLabel = ClashManager._catLabel(sys.category);
    const sinColor = ClashManager._sinColor(sys.sinType);
    const formula  = sys.diceFormula ?? "1d4";
    return `
      <div style="display:flex;align-items:center;gap:12px;margin:8px 0;">
        <img src="${item.img}" style="width:50px;height:50px;object-fit:cover;border:2px solid ${sinColor};flex-shrink:0;" alt="${item.name}">
        <div>
          <div style="font-size:16px;font-weight:bold;color:#E8C9A2;">${item.name}</div>
          <div style="display:flex;align-items:center;gap:6px;margin-top:3px;">
            ${catIcon ? `<img src="${catIcon}" style="width:16px;height:16px;" alt="${catLabel}">` : ""}
            <span style="font-size:16px;color:#EBBD68;">${formula.toUpperCase()}</span>
          </div>
        </div>
      </div>`;
  }

  /* ─── 阶段一：发起对抗弹窗 ────────────────────────────────────────────── */

  /**
   * @param {Actor}  actor
   * @param {Item}   item
   * @param {number} [slotIndex=-1]      >=0 从战斗槽触发（推进6-bag+扣AP）；-2 只扣AP
   * @param {string} [targetActorId=""]  指定目标角色 ID（HUD 拖拽到 token 时传入）；
   *                                     非空时只有该角色能对抗/承受
   */
  static async showInitiateDialog(actor, item, slotIndex = -1, targetActorId = "") {
    const sys      = item.system ?? {};
    const formula  = sys.diceFormula ?? "1d4";
    const catIcon  = ClashManager._catIcon(sys.category);
    const catLabel = ClashManager._catLabel(sys.category);
    const isEgo    = sys.type === "ego";
    const cfg      = CONFIG.LIMBUSCOMPANY ?? {};

    // ── 恐慌状态检查：恐慌时只能使用 EGO 技能 ──────────────────────────
    const isInPanic = !!ClashManager._getBuff(actor, "panic");
    if (isInPanic && !isEgo) {
      ui.notifications.warn(`【陷入恐慌】${actor.name} 只能使用 E.G.O 技能！`);
      return false;
    }

    // ── EGO 消耗预览 HTML ────────────────────────────────────────────────
    let egoCostHtml = "";
    if (isEgo) {
      const sinCost    = sys.sinCost    ?? [];
      const sanityCost = isCreature(actor) ? 0 : sys.sanityCost ?? 0;
      // 罪孽消耗两形态共用；理智消耗已按形态投影在 sys.sanityCost 上。
      // 没配置侵蚀形态的旧 EGO 沿用老规矩：恐慌时免理智。
      const hasCorrode            = ClashManager._hasCorrodeForm(sys);
      const effectiveSinCost      = sinCost;
      const effectiveSanityCost   = (isInPanic && !hasCorrode) ? 0 : sanityCost;
      const sinParts   = effectiveSinCost.map(({ sinType, amount }) => {
        const icon     = cfg.SIN_ICON_PATHS?.[sinType] ?? "";
        const cur      = SinResourceHUD.getSins()[sinType] ?? 0;
        const ok       = cur >= amount;
        const suffix   = "";
        return `<span style="display:inline-flex;align-items:center;gap:3px;margin-right:6px;
                              color:${ok ? "#C89E70" : "#E84444"};">
          ${icon ? `<img src="${icon}" style="width:16px;height:16px;border-radius:50%;vertical-align:middle;">` : ""}
          <strong>${amount}</strong>${suffix}<span style="font-size:.7rem;color:#9A8462;">(${cur})</span>
        </span>`;
      }).join("");
      const sanCur  = actor.system?.sanity?.value ?? SANITY.base;
      const sanPart = effectiveSanityCost > 0
          ? `<span style="color:#C89E70;margin-left:4px;">
               理智 ${sanCur} → ${ClashManager._egoSanityAfterCost(sanCur, effectiveSanityCost)}
             </span>`
          : "";
      const panicNote = isInPanic
        ? `<div style="font-size:.7rem;color:#E8A444;margin-bottom:4px;">【陷入恐慌】E.G.O 进入【侵蚀】形态${
            hasCorrode ? "" : "（本 E.G.O 未设定侵蚀数据，沿用觉醒形态并免除理智消耗）"}</div>`
        : "";
      if (panicNote || sinParts || sanPart) {
        egoCostHtml = `<div style="margin-bottom:10px;padding:6px 8px;border-radius:3px;
                                    background:rgba(30,15,5,0.6);border:1px solid #3A2510;">
          ${panicNote}<span style="font-size:.7rem;color:#9A8462;margin-right:6px;">EGO消耗：</span>
          ${sinParts}${sanPart}
        </div>`;
      }
    }

    const content = `
      <div class="limbuscompany clash-dialog-v2">
        <div style="font-size:24px;font-weight:bold;color:#E8C9A2;margin-bottom:8px;">${item.name}</div>
        <div style="display:flex;align-items:center;gap:8px;margin-bottom:14px;">
          ${catIcon ? `<img src="${catIcon}" style="width:24px;height:24px;" alt="${catLabel}">` : ""}
          <span style="font-size:24px;color:#EBBD68;">${formula.toUpperCase()}</span>
        </div>
        ${egoCostHtml}
        <div style="margin-bottom:12px;">
          <label style="display:block;font-size:.75rem;color:#9A8462;margin-bottom:4px;">加值修正</label>
          <input type="text" name="bonus" placeholder="±N 或 1d4+2"
                 style="width:100%;box-sizing:border-box;background:#1A1208;
                        color:#E8C9A2;font-size:.85rem;padding:6px 8px;border-radius:3px;outline:none;">
        </div>
      </div>`;
// border:1px solid #C9A84C;
    return new Promise((resolve, reject) => {
      let submitted = false;
      async function submit(dlg) {
        const bonusStr = dlg.find("[name='bonus']").val()?.trim() || "";
        const bonus    = parseInt(bonusStr) || 0;
        const full     = bonus !== 0 ? `${formula}${bonus >= 0 ? "+" : ""}${bonus}` : formula;

        // ── EGO 检查罪孽资源，扣除理智不低于 -45──
        if (isEgo) {
          const sanityCost      = isCreature(actor) ? 0 : sys.sanityCost ?? 0;
          const effectiveSinCost = sys.sinCost ?? [];
          const effectiveSanityCost =
            (isInPanic && !ClashManager._hasCorrodeForm(sys)) ? 0 : sanityCost;
          if (!SinResourceHUD.canAffordSins(effectiveSinCost)) {
            ui.notifications.warn("罪孽资源不足，无法使用此 EGO 技能！");
            resolve(false);
            return;
          }
          const sanCur = actor.system?.sanity?.value ?? SANITY.base;
          // 扣除罪孽资源
          await SinResourceHUD.consumeSins(effectiveSinCost);
          // 扣除理智（恐慌时跳过）
          if (effectiveSanityCost > 0) {
            await actor.setSanity?.(ClashManager._egoSanityAfterCost(sanCur, effectiveSanityCost));
          }
        }

        // ── 【二元性】指向友方：走辅助那一面 ───────────────────────
        // 不投骰、不发对抗卡、不让对方对抗，也不结算伤害；
        // 只派发 [使用时] / [攻击前] / [攻击后]（见 _resolveDualitySupport）。
        if (sys.duality && targetActorId
            && ClashManager._isAllyOf(actor, game.actors.get(targetActorId))) {
          await ClashManager._resolveDualitySupport(actor, item, game.actors.get(targetActorId));
          if (isEgo) await ClashManager._applyEgoResistanceChanges(actor, item);
          if (sys.sinType) await SinResourceHUD.addSin(sys.sinType, 1);
          resolve(true);
          return;
        }

        const roll = new Roll(full);
        await roll.evaluate();
        ClashManager.applyDiceRollMods(actor, roll, { item, isDefense: false });
        await ClashManager._sendInitiateMsg(actor, item, roll, full, slotIndex, targetActorId);

        // EGO 技能使用后，将 egoResistanceAdj 应用到角色的罪孽抗性
        if (isEgo) {
          await ClashManager._applyEgoResistanceChanges(actor, item);
        }

        // ── 技能使用后：获取对应罪孽资源 +1 ─────────────────────────
        const sinType = sys.sinType;
        if (sinType) {
          await SinResourceHUD.addSin(sinType, 1);
        }

        resolve(true);
      }
      new Dialog({
        title: "发起对抗",
        content,
        close: () => { if (!submitted) resolve(false); },
        buttons: {
          clash: {
            label: "发起对抗",
            callback: (dlg) => {
              if (submitted) return;
              submitted = true;
              return submit(dlg).catch(reject);
            },
          },
          cancel: { label: "取消", callback: () => resolve(false) },
        },
        default: "clash",
        render: (dlg) => {
          dlg.closest(".dialog").find(".dialog-button.clash").css({
            background: "#5F3E22", color: "#E8C9A2", border: "none",
            "font-size": "1rem", "font-weight": "bold",
            padding: "8px 0", width: "100%", cursor: "pointer",
          });
        },
      }).render(true);
    });
  }

  /* ─── 阶段二：发起对抗聊天框 ──────────────────────────────────────────── */

  static async _sendInitiateMsg(actor, item, roll, formula, slotIndex, targetActorId = "") {
    const sys        = item.system ?? {};
    const effectDesc = ClashManager._effectDesc(item);
    const targetName = targetActorId ? (game.actors.get(targetActorId)?.name ?? "") : "";
    // 【无法拼点】：被锁定的目标只能【承受】——不渲染【对抗】按钮，也不问【援护防御】
    const noClash    = !!sys.noClash;

    const content = `
      <div class="limbus-clash-card" data-clash-type="initiate">
        ${ClashManager._chatHeader(actor, "发起对抗")}
        ${ClashManager._goldDivider()}
        ${ClashManager._skillRow(item)}
        ${targetName ? `<div style="font-size:.78rem;color:#B43822;margin-top:6px;">
          ⊘ 已指定目标：<strong>${targetName}</strong>（其他角色无法对抗/承受）
        </div>` : ""}
        ${noClash ? `<div style="font-size:.78rem;color:#B43822;margin-top:6px;">
          ⊘ 本技能【无法拼点】：只能承受，守备技能与【援护防御】均不可对抗
        </div>` : ""}
        <div class="clash-action-row" style="display:flex;gap:8px;margin-top:8px;margin-bottom:4px;">
          ${noClash ? "" : `<button class="clash-btn-clash"
                  style="width:50px;height:30px;background:#5F3E22;color:#E8C9A2;
                         cursor:pointer;font-size:.85rem;border-radius:2px;">对抗</button>`}
          <button class="clash-btn-take"
                  style="width:50px;height:30px;background:#B84444;color:#fff;
                         border:none;cursor:pointer;font-size:.85rem;border-radius:2px;">承受</button>
        </div>
        ${ClashManager._goldDivider()}
        ${effectDesc ? `<div style="font-size:.8rem;line-height:1.5;">${effectDesc}</div>` : ""}
      </div>`;
// border:1px solid #C9A84C;
    const msg = await ClashManager._safeChatCreate({
      speaker: ChatMessage.getSpeaker({ actor }),
      content,
      flags: {
        limbusCompany_FVTT: {
          type:        "clash-initiate",
          attackerId:  actor.id,
          itemId:      item.id,
          itemUuid:    item.uuid ?? "",
          rollTotal:   roll.total,
          rollData:    roll.toJSON(),
          formula,
          baseFormula: sys.diceFormula ?? "1d4",
          itemName:    item.name,
          itemImg:     item.img,
          category:    sys.category ?? "",
          sinType:     sys.sinType  ?? "",
          weight:      sys.weight   ?? 1,
          noClash,
          effectDesc,
          slotIndex,
          targetActorId,
        },
      },
    });

    // 推进战斗槽（使用技能不再消耗行动值；流血改由 [攻击时]/[拼点时] 触发）
    if (slotIndex >= 0) {
      const sheet = actor.sheet;
      if (sheet?._combatBagState) sheet._animateCombatSkillUse?.(slotIndex);
    }

    // 【援护防御】：被锁定的目标行动值为 0 时，问问队友要不要顶上来
    // （【无法拼点】优先级最高：顶上去也只是换个人承受，因此直接不问）
    if (!noClash) {
      await ClashManager._offerCoverDefense(msg?.id ?? "", msg?.flags?.limbusCompany_FVTT ?? {});
    }
  }

  /* ─── 【援护防御】：替队友接下这次对抗 ─────────────────────────────────
     指定了目标、且该目标行动值为 0（自己已经无法再接下任何一次拼点失败）时，
     持有【援护防御】的队友可以消耗 1 层，用背包里标了【援护防御】的专属技能
     顶上去——挪到攻击者身旁的空位，并把这次对抗的指定目标改成自己。      */

  /** 广播询问（各客户端只处理自己拥有控制权的角色，避免多端重复弹框） */
  static async _offerCoverDefense(msgId, initFlags) {
    if (!msgId || !initFlags?.targetActorId) return;
    game.socket?.emit("system.limbusCompany_FVTT", { type: "coverOffer", msgId, initFlags });
    await ClashManager._checkCoverDefense(msgId, initFlags);
  }

  /** 调试日志（控制台里 ClashTotalFX.DEBUG = true 打开） */
  static _coverLog(...args) {
    if (globalThis.ClashTotalFX?.DEBUG) {
      console.log("%c[援护防御]", "color:#6EC1E4;font-weight:bold", ...args);
    }
  }

  /**
   * 这个角色该由本客户端来弹窗吗？
   * 有在线玩家拥有该角色 → 只让那位玩家弹；否则（NPC/离线）→ 交给 GM。
   * 不这样分派的话，GM 对所有角色都是 owner，会和玩家各弹一次。
   */
  static _shouldPromptFor(actor) {
    const playerOwners = game.users.filter(u => !u.isGM && u.active
      && actor.testUserPermission?.(u, "OWNER"));
    if (playerOwners.length) return !game.user.isGM && actor.isOwner;
    return game.user.isGM;
  }

  /** 【援护防御】的 BUFF：按 type 找，找不到再按名字兜底（手动添加成自定义 BUFF 的情况） */
  static _coverBuffOf(actor) {
    return (actor?.system?.buffs ?? []).find(b =>
      (b.type === "coverDefense" || b.name === "援护防御") && b.whenAdded !== "下回合") ?? null;
  }

  /** 本机检查：自己控制的角色里有谁能援护 */
  static async _checkCoverDefense(msgId, initFlags) {
    // 【无法拼点】兜底：socket 广播过来的也要拦（顶上去也只是换个人承受）
    if (initFlags?.noClash) return;
    const target = game.actors.get(initFlags?.targetActorId ?? "");
    if (!target) { ClashManager._coverLog("没有指定目标，跳过"); return; }
    // 只有"目标已经扛不住了"才需要援护
    if ((target.system?.ap?.value ?? 0) > 0) {
      ClashManager._coverLog(`目标 ${target.name} 行动值 ${target.system?.ap?.value}，无需援护`);
      return;
    }

    for (const actor of game.actors.contents) {
      if (!isUnit(actor)) continue;
      if (actor.id === target.id || actor.id === initFlags.attackerId) continue;

      const buff = ClashManager._coverBuffOf(actor);
      if (!buff || (buff.stacks ?? 0) <= 0) continue;

      if (!ClashManager._shouldPromptFor(actor)) {
        ClashManager._coverLog(`${actor.name} 有【援护防御】，但该由其控制者弹窗，本机跳过`);
        continue;
      }

      const skills = actor.items.filter(i => i.type === "skill" && i.system?.coverDefense);
      ClashManager._coverLog(`${actor.name}：${buff.stacks} 层，专属技能 ${skills.length} 个`);
      if (!skills.length) {
        ui.notifications?.warn(`${actor.name} 持有【援护防御】，但背包里没有标记为【援护防御】的专属技能`);
        continue;
      }

      const picked = await ClashManager._pickCoverSkill(actor, target, skills);
      if (!picked) continue;

      await ClashManager._performCoverDefense(actor, picked, msgId, initFlags);
      return;   // 一次对抗只允许一个人顶上
    }
  }

  /** 选技能弹窗：列出背包里所有【援护防御】专属技能 */
  static async _pickCoverSkill(actor, target, skills) {
    const rows = skills.map(sk => `
      <label style="display:flex;align-items:center;gap:8px;padding:4px 6px;cursor:pointer;">
        <input type="radio" name="cover-skill" value="${sk.id}">
        <img src="${sk.img}" style="width:32px;height:32px;object-fit:cover;border-radius:3px;" alt="">
        <span style="flex:1;">
          <span style="color:#E8C9A2;">${sk.name}</span>
          <span style="color:#9A8462;font-size:.75rem;"> ${(sk.system?.diceFormula ?? "").toUpperCase()}</span>
        </span>
      </label>`).join("");

    return new Promise(resolve => {
      new Dialog({
        title: "【援护防御】触发",
        content: `<div class="limbuscompany">
          <div style="font-size:.85rem;color:#E8C9A2;margin-bottom:6px;">
            <strong>${target.name}</strong> 行动值已耗尽且被锁定为目标。
          </div>
          <div style="font-size:.8rem;color:#9A8462;margin-bottom:8px;">
            <strong>${actor.name}</strong> 可消耗 1 层【援护防御】顶上去，选择要使用的专属技能：
          </div>
          ${rows}
        </div>`,
        buttons: {
          ok: {
            label: "援护",
            callback: (html) => {
              const id = html.find("input[name='cover-skill']:checked").val();
              resolve(id ? actor.items.get(id) : null);
            },
          },
          cancel: { label: "不援护", callback: () => resolve(null) },
        },
        default: "ok",
        close: () => resolve(null),
      }).render(true);
    });
  }

  /** 消耗层数 → 挪到攻击者身旁 → 改写指定目标 → 打开进行对抗弹窗 */
  static async _performCoverDefense(actor, skill, msgId, initFlags) {
    // 按实际存在的 type 扣层（手动添加成自定义 BUFF 时 type 可能不是 coverDefense）
    const buff = ClashManager._coverBuffOf(actor);
    await ClashManager._reduceBuffStacks(actor, buff?.type ?? "coverDefense", 1);

    const attacker = game.actors.get(initFlags.attackerId ?? "");
    if (attacker) await ClashKnockback.moveNextTo(actor, attacker);

    // 强制改写这次对抗的指定目标：后续所有校验都以聊天卡的 flags 为准
    const newFlags = { ...initFlags, targetActorId: actor.id, coveredForId: initFlags.targetActorId };
    const msg = game.messages.get(msgId);
    if (msg) {
      await ClashManager._safeDocUpdate(msg, {
        "flags.limbusCompany_FVTT.targetActorId": actor.id,
        "flags.limbusCompany_FVTT.coveredForId": initFlags.targetActorId,
      });
    }

    // 排版与【装备激活】【反应触发】同一套：头 + 角色名 + 金线 + 内容 + 金线
    const covered = game.actors.get(initFlags.targetActorId ?? "");
    await ClashManager._safeChatCreate({
      speaker: ChatMessage.getSpeaker({ actor }),
      content: `
        <div class="limbus-clash-card" data-clash-type="cover">
          ${ClashManager._chatHeader(actor, "援护防御")}
          ${ClashManager._goldDivider()}
          <div style="font-size:.82rem;color:#E8C9A2;margin:6px 0 2px;">
            <strong>「${skill.name}」</strong>：<span style="color:#9A8462;">替 ${covered?.name ?? "队友"} 接下这次对抗</span>
          </div>
          <div style="font-size:.78rem;color:#9A8462;line-height:1.7;margin:0 0 6px;">
            <div>本次对抗的目标改为 <strong>${actor.name}</strong></div>
          </div>
          ${ClashManager._goldDivider()}
        </div>`,
    });

    await ClashManager.showPerformDialog(actor, skill, msgId, newFlags, -1);
  }

  /* ─── 阶段三：进行对抗技能选择弹窗（玩家B） ─────────────────────────── */

  static showRespondDialog(msgId, initFlags) {
    // 【无法拼点】：兜底——任何路径进来都拦住，只能走【承受】
    if (initFlags?.noClash) {
      ui.notifications?.warn("这张技能【无法拼点】，只能承受。");
      return;
    }
    // 防守方：当前用户控制的角色
    const defActor =
      game.user.character ??
      canvas.tokens?.controlled?.[0]?.actor ??
      null;

    if (!defActor) {
      ui.notifications.warn("请先选中你的角色 Token 或在用户设置中指定角色");
      return;
    }

    // 发起方自己不能作为防守方响应自己的对抗
    if (defActor.id === initFlags.attackerId) {
      ui.notifications.warn("发起对抗的角色不能对自己的发起进行对抗");
      return;
    }

    // 指定目标：发起时若拖拽到某个 token 上，则只有该角色能响应
    if (initFlags.targetActorId && defActor.id !== initFlags.targetActorId) {
      const tgtName = game.actors.get(initFlags.targetActorId)?.name ?? "指定目标";
      ui.notifications.warn(`本次对抗已指定目标【${tgtName}】，其他角色无法对抗`);
      return;
    }

    // 行动值为 0：再也接不下任何一次拼点失败，因此不能再用普通技能硬拼，
    // 但仍可以用【守备技能】应战（闪避/格挡/反击等）。
    // 这只影响"被动应战"这条路——自己回合主动使用技能不看行动值。
    const apExhausted = (defActor.system?.ap?.value ?? 0) <= 0;

    // 恐慌时只能用 EGO 响应
    const isInPanic = !!ClashManager._getBuff(defActor, "panic");

    // 恐慌 + 行动值为 0：恐慌把可用手段压缩成只剩 E.G.O，而行动值为 0 时对抗
    // 用不了 E.G.O（只能用守备技能，恐慌又不给用），于是彻底接不下这一击。
    // 注意：这只卡"被动应战"，自己回合主动出击照样能放 E.G.O。
    if (isInPanic && apExhausted) {
      ui.notifications.warn(`【陷入恐慌】${defActor.name} 行动值为 0，无法用 E.G.O 对抗，只能承受伤害！`);
      return;
    }

    if (apExhausted) {
      const defSkillId = defActor.system?.skills?.defense ?? null;
      if (!defSkillId || !defActor.items.get(defSkillId)) {
        ui.notifications.warn(`${defActor.name} 行动值为 0 且没有装备守备技能，只能承受伤害`);
        return;
      }
    }

    if (isInPanic) {
      const cfg    = CONFIG.LIMBUSCOMPANY ?? {};
      const hasEgo = (cfg.EGO_GRADES ?? []).some(grade => {
        const egoId = defActor.system.skills?.ego?.[grade];
        return egoId && defActor.items.get(egoId);
      });
      if (!hasEgo) {
        ui.notifications.warn(`【陷入恐慌】${defActor.name} 没有可用的 E.G.O 技能，只能承受伤害！`);
        return;
      }
    }

    ClashManager._buildPickerDialog(defActor, (chosenItem, slotIdx) => {
      ClashManager.showPerformDialog(defActor, chosenItem, msgId, initFlags, slotIdx);
    }, isInPanic, apExhausted);
  }

  /**
   * 技能选择弹窗。
   * @param {boolean} panicMode     陷入恐慌：只能选 E.G.O
   * @param {boolean} defenseOnly   行动值为 0：只能选守备技能
   */
  static _buildPickerDialog(actor, onPick, panicMode = false, defenseOnly = false) {
    const sheet    = actor.sheet;
    const bagState = sheet?._combatBagState;
    const sys      = actor.system;
    const basicIds = sys.skills?.basic ?? [];
    const cfg      = CONFIG.LIMBUSCOMPANY ?? {};

    // 顶部3格：激活1 / 激活2 / 守备
    const slot0Id   = bagState?.slots?.[0] ?? basicIds[0] ?? null;
    const slot1Id   = bagState?.slots?.[1] ?? basicIds[1] ?? null;
    const defenseId = sys.skills?.defense ?? null;

    const getItem = (id) => id ? actor.items.get(id) : null;

    const active0  = getItem(slot0Id);
    const active1  = getItem(slot1Id);
    const defItem  = getItem(defenseId);

    // 剩余基础技能格（bag槽 2-5，或直接取 equip 数组）
    const restIds = bagState
      ? bagState.slots.slice(2).filter(Boolean)
      : basicIds.slice(2).filter(Boolean);
    const restItems = restIds.map(id => getItem(id)).filter(Boolean);

    // EGO 技能
    const egoEntries = (cfg.EGO_GRADES ?? []).map(grade => ({
      grade,
      item: getItem(sys.skills?.ego?.[grade] ?? null),
    }));

    // ─── slot HTML 工厂 ───
    // slotIdx: 对应 bagState.slots 的下标（-1 = 守备/EGO，不属于 6-bag）
    // 技能格：方形图 + 罪孽色描边（此处不使用罪孽边框图，图标更大更清晰）。
    // 悬停 Title 卡由 render 阶段统一挂载，这里不再写 title 原生提示，
    // 避免与 Title 卡重复弹两层。
    const octaSlotHtml = (item, extraClass = "", slotIdx = -1, disabled = false) => {
      if (!item) return `<div class="clash-pick-slot clash-pick-empty"></div>`;
      const sin = ClashManager._sinColor(item.system?.sinType);
      const cls = disabled ? "clash-pick-slot clash-pick-disabled" : `clash-pick-slot ${extraClass}`;
      return `
        <div class="${cls}" data-item-id="${item.id}" data-slot-index="${slotIdx}">
          <img src="${item.img}" style="border-color:${sin};" alt="${item.name}">
        </div>`;
    };

    /** EGO 槽（含等级名）；仅在该等级已配置技能时调用 */
    const circleSlotHtml = (item, grade = "") => {
      const sin = ClashManager._sinColor(item.system?.sinType);
      return `
        <div class="clash-pick-ego">
          <div class="clash-pick-slot" data-item-id="${item.id}" data-slot-index="-1">
            <img src="${item.img}" style="border-color:${sin};" alt="${item.name}">
          </div>
          ${grade ? `<span class="clash-pick-ego-grade">${grade}</span>` : ""}
        </div>`;
    };

    const panicNotice = panicMode
      ? `<div style="font-size:.75rem;color:#E8A444;text-align:center;padding:4px 0 6px;font-style:italic;">
           【陷入恐慌】只能使用 E.G.O 技能
         </div>`
      : defenseOnly
      ? `<div style="font-size:.75rem;color:#6EC1E4;text-align:center;padding:4px 0 6px;font-style:italic;">
           行动值为 0：只能使用【守备技能】应战
         </div>`
      : "";

    // 顶部：两个已激活技能 + 守备技能，上下各一条金色渐变分割线
    const topRow = `
      ${panicNotice}
      ${ClashManager._goldDivider()}
      <div class="clash-pick-row">
        ${octaSlotHtml(active0, "clash-pick-active", 0, panicMode || defenseOnly)}
        ${octaSlotHtml(active1, "clash-pick-active", 1, panicMode || defenseOnly)}
        ${octaSlotHtml(defItem, "", -1, panicMode)}
      </div>
      ${ClashManager._goldDivider()}`;

    // 展开区：6-bag 剩余技能 + EGO 技能，统一按固定 3 列排布。
    // EGO 空等级不渲染（与快捷 HUD 的处理一致）。
    const expandedSlots = [
      ...restItems.map((it, j) => octaSlotHtml(it, "", 2 + j, panicMode || defenseOnly)),
      // 行动值为 0 时 E.G.O 也不能用（它不是守备技能）
      ...egoEntries.filter(e => e.item)
        .map(e => defenseOnly ? octaSlotHtml(e.item, "", -1, true) : circleSlotHtml(e.item, e.grade)),
    ];
    const expandedHtml = expandedSlots.length ? `
      <div class="clash-pick-expanded" style="display:none;">
        <div class="clash-pick-grid">${expandedSlots.join("")}</div>
      </div>` : "";

    const content = `
      <div class="limbuscompany clash-pick-dialog">
        ${topRow}
        ${expandedSlots.length ? `
          <div class="clash-pick-expand-wrap">
            <button class="clash-pick-expand-btn" title="展开更多技能">▼</button>
          </div>` : ""}
        ${expandedHtml}
      </div>`;

    const dlg = new Dialog({
      title: "拼点对抗",
      content,
      buttons: {},
      render: (dlgHtml) => {
        // 悬停显示技能 Title 卡（与角色卡/快捷 HUD 同一套卡片）。
        // item-sheet.mjs 静态 import 了本文件，这里改用动态 import 规避循环依赖；
        // 卡片 controller 记录在 dlg 上，关闭弹窗时统一销毁，避免残留。
        import("../sheets/item-sheet.mjs").then(({ attachHoverableTitleCard, buildItemTitleCard }) => {
          dlg._pickCardCtrls = [];
          dlgHtml.find(".clash-pick-slot[data-item-id]").each((_i, el) => {
            const it = actor.items.get(el.dataset.itemId);
            if (!it) return;
            dlg._pickCardCtrls.push(attachHoverableTitleCard(el, () => buildItemTitleCard(it)));
          });
        }).catch(err => console.error("ClashManager: 挂载技能 Title 卡失败", err));

        // 展开/折叠
        dlgHtml.find(".clash-pick-expand-btn").on("click", (e) => {
          const $exp = dlgHtml.find(".clash-pick-expanded");
          const open = $exp.is(":visible");
          $exp.toggle(!open);
          $(e.currentTarget).text(open ? "▼" : "▲");
          // 展开/折叠后让弹窗高度重新自适应内容，否则会留白或被截断
          dlg.setPosition({ height: "auto" });
        });

        // 被禁用的槽：说明为什么点不了
        dlgHtml.on("click", ".clash-pick-disabled", () => {
          ui.notifications.warn(panicMode
            ? "【陷入恐慌】无法使用基础或守备技能！"
            : "行动值为 0：只能使用【守备技能】应战");
        });

        // 选中技能（携带 slotIdx 供后续推进战斗袋）
        dlgHtml.on("click", ".clash-pick-slot:not(.clash-pick-empty):not(.clash-pick-disabled)", (e) => {
          const itemId  = e.currentTarget.dataset.itemId;
          const slotIdx = parseInt(e.currentTarget.dataset.slotIndex ?? "-1");
          const item    = actor.items.get(itemId);
          if (!item) return;
          dlg.close();
          onPick(item, slotIdx);
        });
      },
      close: () => {
        // 关闭弹窗时摘掉挂在 body 上的 Title 卡，避免残留在屏幕上
        dlg._pickCardCtrls?.forEach(c => c.close?.());
        dlg._pickCardCtrls = [];
      },
    }, { width: 360 });   // 容纳展开区 3 列 × --pick-slot(74px) + 间距

    dlg.render(true);
  }

  /* ─── 阶段四：进行对抗弹窗（与发起对抗一致，标题/按钮不同） ─────────── */

  static async showPerformDialog(defActor, defItem, initMsgId, initFlags, slotIdx = -1) {
    const sys       = defItem.system ?? {};
    const formula   = sys.diceFormula ?? "1d4";
    const catIcon   = ClashManager._catIcon(sys.category);
    const catLabel  = ClashManager._catLabel(sys.category);
    const isEgo     = sys.type === "ego";
    const isInPanic = isEgo && !!ClashManager._getBuff(defActor, "panic");

    const content = `
      <div class="limbuscompany clash-dialog-v2">
        <div style="font-size:24px;font-weight:bold;color:#E8C9A2;margin-bottom:8px;">${defItem.name}</div>
        <div style="display:flex;align-items:center;gap:8px;margin-bottom:14px;">
          ${catIcon ? `<img src="${catIcon}" style="width:24px;height:24px;" alt="${catLabel}">` : ""}
          <span style="font-size:24px;color:#EBBD68;">${formula.toUpperCase()}</span>
        </div>
        <div style="margin-bottom:12px;">
          <label style="display:block;font-size:.75rem;color:#9A8462;margin-bottom:4px;">加值修正</label>
          <input type="text" name="bonus" placeholder="±N 或 1d4+2"
                 style="width:100%;box-sizing:border-box;background:#1A1208;
                        color:#E8C9A2;font-size:.85rem;padding:6px 8px;border-radius:3px;outline:none;">
        </div>
      </div>`;
// border:1px solid #C9A84C;
    return new Promise(resolve => {
      new Dialog({
        title: "进行对抗",
        content,
        buttons: {
          perform: {
            label: "进行对抗",
            callback: async (dlg) => {
              // ── 防守方使用 EGO 时的前置检查（含恐慌调整）────────────────
              if (isEgo) {
                const sanityCost       = isCreature(defActor) ? 0 : sys.sanityCost ?? 0;
                const effectiveSinCost = sys.sinCost ?? [];
                const effectiveSanityCost =
                  (isInPanic && !ClashManager._hasCorrodeForm(sys)) ? 0 : sanityCost;
                if (!SinResourceHUD.canAffordSins(effectiveSinCost)) {
                  ui.notifications.warn("罪孽资源不足，无法使用此 EGO 技能！");
                  resolve(false);
                  return;
                }
                const sanCur = defActor.system?.sanity?.value ?? SANITY.base;
                await SinResourceHUD.consumeSins(effectiveSinCost);
                if (effectiveSanityCost > 0) {
                  await defActor.setSanity?.(ClashManager._egoSanityAfterCost(sanCur, effectiveSanityCost));
                }
              }

              const bonusStr = dlg.find("[name='bonus']").val()?.trim() || "";
              const bonus    = parseInt(bonusStr) || 0;
              const full     = bonus !== 0 ? `${formula}${bonus >= 0 ? "+" : ""}${bonus}` : formula;
              const roll     = new Roll(full);
              await roll.evaluate();
              ClashManager.applyDiceRollMods(defActor, roll, { item: defItem, isDefense: true });

              // 推进防守方战斗袋（技能消失，后面的技能填充）。
              // 战斗袋状态是各客户端本地的，必须在防守方自己这台机器上推进——
              // _sendResponseAndResolve 对非 GM 玩家会把结算整个委托给 GM，
              // 放在那里推的是 GM 端的状态，玩家自己的 6-bag 纹丝不动。
              if (slotIdx >= 0) {
                const defSheet = defActor.sheet;
                if (defSheet?._combatBagState) defSheet._animateCombatSkillUse?.(slotIdx);
              }

              // TOTAL 演出与 DiceSoNice 推迟到 [攻击时/拼点时] 之后统一播放：
              // 那些效果可能改写骰子公式导致重投，先演一次就白演了。
              await ClashManager._sendResponseAndResolve(
                defActor, defItem, roll, full, initMsgId, initFlags, slotIdx
              );
              // 进行对抗确认后：+1 对应 sinType 罪孽
              const sinType = sys.sinType;
              if (sinType) await SinResourceHUD.addSin(sinType, 1);
              resolve(true);
            },
          },
          cancel: { label: "取消", callback: () => resolve(false) },
        },
        default: "perform",
        render: (dlg) => {
          dlg.closest(".dialog").find(".dialog-button.perform").css({
            background: "#5F3E22", color: "#E8C9A2", border: "none",
            "font-size": "1rem", "font-weight": "bold",
            padding: "8px 0", width: "100%", cursor: "pointer",
          });
        },
      }).render(true);
    });
  }

  /* ─── 阶段五：进行对抗聊天框 + 自动拼点结算 ─────────────────────────── */

  static async _sendResponseAndResolve(defActor, defItem, defRoll, defFormula, initMsgId, initFlags, slotIdx = -1) {
    // 非 GM 玩家无权直接更新 GM 控制的 Actor（攻击方），委托 GM 执行整个结算流程
    if (!game.user.isGM) {
      console.log("[ClashManager] 非GM玩家，通过 ChatMessage 委托 GM 执行对抗结算 | defActor:", defActor.id, "| defItem:", defItem.id);
      const payload = JSON.parse(JSON.stringify({
        defActorId:   defActor.id,
        defItemId:    defItem.id,
        defRollTotal: defRoll.total,
        // 带上完整骰子数据，GM 端重建真 Roll 才能播 DiceSoNice
        defRollData:  (typeof defRoll.toJSON === "function") ? defRoll.toJSON() : null,
        defFormula,
        initMsgId,
        initFlags,
        slotIdx,
      }));
      // 创建仅 GM 可见的空白触发消息，GM 端的 createChatMessage hook 捕获并处理
      await ChatMessage.create({
        content: "",
        whisper: game.users.filter(u => u.active && u.isGM).map(u => u.id),
        flags: { limbusCompany_FVTT: { type: "clashResolveTrigger", ...payload } },
      });
      return;
    }

    const sys        = defItem.system ?? {};
    const effectDesc = ClashManager._effectDesc(defItem);

    // 进行对抗聊天框（对抗按钮置灰，无承受按钮）
    const responseContent = `
      <div class="limbus-clash-card" data-clash-type="response">
        ${ClashManager._chatHeader(defActor, "进行对抗")}
        ${ClashManager._goldDivider()}
        ${ClashManager._skillRow(defItem)}
        <div style="display:flex;gap:8px;margin-top:8px;margin-bottom:4px;">
          <button disabled style="width:50px;height:30px;background:#3A3028;color:#6A5A48;
                                  border:1px solid #4A3820;font-size:.85rem;cursor:not-allowed;
                                  border-radius:2px;">对抗</button>
        </div>
        ${ClashManager._goldDivider()}
        ${effectDesc ? `<div style="font-size:.8rem;line-height:1.5;">${effectDesc}</div>` : ""}
      </div>`;

    await ClashManager._safeChatCreate({
      speaker: ChatMessage.getSpeaker({ actor: defActor }),
      content: responseContent,
      flags: {
        limbusCompany_FVTT: {
          type:       "clash-response",
          defenderId: defActor.id,
          itemId:     defItem.id,
          rollTotal:  defRoll.total,
          formula:    defFormula,
          itemName:   defItem.name,
          itemImg:    defItem.img,
          category:   sys.category ?? "",
          sinType:    sys.sinType  ?? "",
        },
      },
    });

    // 拼点结算所需的攻击方角色（提前获取，供 [使用时] 触发使用）
    const atkActor = game.actors.get(initFlags.attackerId);


    // 拼点结算
    const defCategory = sys.category ?? "";

    // 攻击方技能物品（用于 activity 触发）
    // 若技能由反应的 UUID 触发（非角色自有物品），需通过 fromUuid 回退查找
    // let 而非 const：[攻击前] 里若把这一骰转换成了别的技能，下面会换成新卡
    let atkItem = atkActor?.items?.get(initFlags.itemId)
      ?? (initFlags.itemUuid ? await fromUuid(initFlags.itemUuid).catch(() => null) : null)
      ?? null;
    // 共享的 perTurn 计数器（攻守双方共用，本次对抗内全程共享）
    // _actMsgs：汇总本次对抗所有 activity 消息，结束时统一发一条，避免并发 create 导致 Foundry 清理竞态
    const _fc      = {};
    const _actMsgs = [];
    // 【援护防御】顶上来时被替下的那个队友（target:"covered" 用它）
    const coveredForActor = initFlags.coveredForId ? (game.actors.get(initFlags.coveredForId) ?? null) : null;
    // 开场先清一次上一场没还原干净的临时改动。
    // 骰数/面数/基础值/攻击容量都是「改前存原值 → [攻击后] 还原 → 删 flag」，
    // 但只要有任何一条路径没走到还原（异常、提前 return、跨客户端写失败），
    // tempMods 就会留在物品上；下一场 _stashItemMod 看到 flag 已存在便不再记，
    // 于是在已经被加过的值上继续加——点数就一场比一场大。
    // 这里补一次幂等的还原：没有残留时是空操作。
    await ClashManager._restoreItemModsOnly(atkItem, defItem);
    // 再抄一份快照，收尾时无条件写回——不依赖 flag 活到那一刻
    const _statSnap = ClashManager.snapItemStats(atkItem, defItem);

    // 本次对抗内的零散承受（追击、引爆伤害…）合并成一张卡，不各发各的
    ClashManager._beginTakeAgg();
    // ④效果 useSkill 发起的新对抗排队，等【结算结果】之后再弹
    ClashManager._beginSkillLaunchQueue();
    // [追加伤害] 同样排队，和主伤害一起落进承受结算卡
    ClashManager._beginExtraDmgQueue();
    // 拼点理智变化可能把人打进【士气低落】，进而弹出一张【恐慌鉴定】卡。
    // 开着聚合，这些行就并成一张、排在对抗卡之后，而不是插在中间。
    ClashManager._beginPanicAgg();
    // 本场对抗中的【流血】发作先攒起来，等【结算结果】之后再公示
    ClashManager._beginBleedBuf();
    // [受到伤害时] 的效果带到承受结算卡上（伤害要等【结算结果】才应用，
    // 所以先存进卡的 flags，按钮按下时再一起呈现）
    const _takeEffectRows = [];
    const atkCtx = { atkActor, defActor, owner: atkActor, other: defActor, coveredForActor, _fireCounts: _fc, _actMsgs, _currentItemId: atkItem?.id ?? "" };
    const defCtx = { atkActor, defActor, owner: defActor, other: atkActor, coveredForActor, _fireCounts: _fc, _actMsgs, _currentItemId: defItem?.id ?? "" };

    // 在任何 activity 触发前，记录攻守双方当前骰子公式（用于之后检测公式变化后重投）
    const atkBaseFormulaOrig = initFlags.baseFormula ?? initFlags.formula;
    const defBaseFormulaOrig = defItem?.system?.diceFormula ?? defFormula;

    // ── [攻击前]：玩家B点击【对抗】后，拼点/结算前触发 ──────────────────
    await ClashManager._applyActivitiesAndEquip(atkItem, "攻击前", atkCtx);
    await ClashManager._applyActivitiesAndEquip(defItem, "攻击前", defCtx);

    // [攻击前] 里把这一骰转换成了别的技能时，把引用换成新卡。
    // 不换的话后面全程攥着老卡：图标、名字、骰式、[命中时] 效果都还是转换前的，
    // 表现就是"卡换了、结算没换"。换成新卡之后，下面那段"公式变了就重投"
    // 自然会按新技能的骰式重投一次——骰数/面数也就跟着变了。
    // 换下来的老卡仍要参与 [攻击后] 的临时改动还原，所以单独记一份。
    const _swappedOut = [];
    for (const [ctx2, setItem] of [[atkCtx, (v) => { atkItem = v; }],
                                   [defCtx, (v) => { defItem = v; }]]) {
      const newId = ctx2._convertedActingId;
      if (!newId) continue;
      const swapped = ctx2.owner?.items?.get(newId) ?? null;
      if (!swapped) continue;
      _swappedOut.push(ctx2.owner?.items?.get(ctx2._currentItemId) ?? null);
      setItem(swapped);
      ctx2._currentItemId = swapped.id;
      // 攻方那张卡的图标/名字是从 initFlags 里读的（宣言时就快照好了），
      // 不同步改的话卡面还画着老图标
      if (ctx2 === atkCtx) {
        initFlags.itemId   = swapped.id;
        initFlags.itemUuid = swapped.uuid;
        initFlags.itemName = swapped.name;
        initFlags.itemImg  = swapped.img;
      }
      _actMsgs.push({ trigger: "技能转换", itemName: swapped.name,
        msgs: [`本骰改由【${swapped.name}】结算（图标与骰式一并替换）`] });
    }

    // ── [攻击时] / [拼点时]：无论对抗类型，攻击时效果均应在此触发 ───────
    // 【流血】挂在 [攻击时] 与 [拼点时] 上，因此连击时每次交锋都会再发作一次
    await ClashManager._applyActivitiesAndEquip(atkItem, "攻击时", atkCtx);
    await ClashManager._applyActivitiesAndEquip(defItem,  "攻击时", defCtx);
    await ClashManager._dispatchOnAttack(atkActor, atkItem, atkCtx);
    await ClashManager._dispatchOnAttack(defActor, defItem, defCtx);
    await ClashManager._processBleed(atkActor);
    if (ClashManager._defActsAsAttack(defCategory)) await ClashManager._processBleed(defActor);
    await ClashManager._applyActivitiesAndEquip(atkItem, "拼点时", atkCtx);
    await ClashManager._applyActivitiesAndEquip(defItem,  "拼点时", defCtx);

    // ── [攻击时/拼点时] 可能修改骰子公式（diceAdj/diceFacesAdj/baseValue）──
    // 若公式与发起时不同，重新投骰，保留手动加值部分
    // 公式重投的骰子同样要有 DSN 动画，且攻守两边重投时一起入场
    const _rerollShow = [];
    // 手动加值部分（"+3" 之类）与基础公式：重投与演出都要用
    const atkBonusPart  = String(initFlags.formula ?? "").slice(String(atkBaseFormulaOrig ?? "").length);
    const atkBonusVal   = parseInt(atkBonusPart) || 0;
    const defBonusPart0 = String(defFormula ?? "").slice(String(defBaseFormulaOrig ?? "").length);
    const defBonusVal   = parseInt(defBonusPart0) || 0;

    // 连击结果：奖励威力 + 由连击循环判定的胜负（含重投惩罚，不能用裸骰值重判）
    let _comboBonus     = 0;
    let _forcedAtkWins  = null;
    let atkFinalTotal   = initFlags.rollTotal;
    let atkFinalFormula = initFlags.formula;
    let atkFinalBase    = atkBaseFormulaOrig;
    const newAtkBase = atkItem?.system?.diceFormula ?? atkBaseFormulaOrig;
    if (newAtkBase !== atkBaseFormulaOrig) {
      const newAtkFull = newAtkBase + atkBonusPart;
      const rerollAtk  = new Roll(newAtkFull);
      await rerollAtk.evaluate();
      ClashManager.applyDiceRollMods(atkActor, rerollAtk, { item: atkItem, isDefense: false });
      atkFinalTotal   = rerollAtk.total;
      atkFinalFormula = newAtkFull;
      atkFinalBase    = newAtkBase;
      _rerollShow.push({ roll: rerollAtk, actor: atkActor, side: "atk" });
      _actMsgs.push({ trigger: "公式重投", itemName: atkItem?.name ?? "攻击方", msgs: [`公式变化（${atkBaseFormulaOrig} → ${newAtkBase}），重新投骰：${rerollAtk.result} = <b>${rerollAtk.total}</b>`] });
    }

    let defFinalTotal   = defRoll.total;
    let defFinalFormula = defFormula;
    let defFinalBase    = defBaseFormulaOrig;
    const newDefBase = defItem?.system?.diceFormula ?? defBaseFormulaOrig;
    if (newDefBase !== defBaseFormulaOrig) {
      const newDefFull = newDefBase + defBonusPart0;
      const rerollDef    = new Roll(newDefFull);
      await rerollDef.evaluate();
      ClashManager.applyDiceRollMods(defActor, rerollDef, { item: defItem, isDefense: true });
      defFinalTotal   = rerollDef.total;
      defFinalFormula = newDefFull;
      defFinalBase    = newDefBase;
      _rerollShow.push({ roll: rerollDef, actor: defActor, side: "def" });
      _actMsgs.push({ trigger: "公式重投", itemName: defItem?.name ?? "防守方", msgs: [`公式变化（${defBaseFormulaOrig} → ${newDefBase}），重新投骰：${rerollDef.result} = <b>${rerollDef.total}</b>`] });
    }

    // 演出用的最终骰：发生过公式重投的一方用重投后的骰
    const atkRollFx = _rerollShow.find(e => e.side === "atk")?.roll
      ?? (initFlags.rollData ? Roll.fromJSON(JSON.stringify(initFlags.rollData)) : null);
    const defRollFx = _rerollShow.find(e => e.side === "def")?.roll ?? defRoll;

    // 演出用的分段（闪避 / 格挡 / 反击共用）
    const _atkPartsFx = ClashManager._buildTotalParts({
      roll: atkRollFx, actor: atkActor, opponent: defActor,
      rollTotal: atkFinalTotal ?? 0, bonus: atkBonusVal,
      baseFormula: atkFinalBase ?? "", category: initFlags.category ?? "",
      sinType: initFlags.sinType ?? "",
      isDefender: false,
    });
    const _defPartsFx = ClashManager._buildTotalParts({
      roll: defRollFx, actor: defActor, opponent: atkActor,
      rollTotal: defFinalTotal ?? 0, bonus: defBonusVal,
      baseFormula: defFinalBase ?? "", category: defItem?.system?.category ?? "",
      counterType: defItem?.system?.counterType ?? "", sinType: defItem?.system?.sinType ?? "",
      isDefender: true,
    });
    const _coinsFx = {
      atk: atkActor?.system?.ap?.value ?? 0,
      def: defActor?.system?.ap?.value ?? 0,
    };
    const _diceTypeFx = {
      atk: atkItem?.system?.diceType ?? "default",
      def: defItem?.system?.diceType ?? "default",
    };
    let totalFxId;
    const panels = {
      atk: skillPanel(TokenActions.tokenOf(atkActor), atkItem, atkFinalBase, initFlags),
      def: skillPanel(TokenActions.tokenOf(defActor), defItem, defFinalBase),
    };
    const _rollsFx = { atk: atkRollFx, def: defRollFx };

    // ── 出手前的站位 ────────────────────────────────────────────────────
    // 击退模式下，近战武器（含长矛/锁链这种范围 >1 的）在拼点前贴近目标；
    // 远程武器**不移动**，隔着距离直接开拼——击退与追击的差异见 knockback.mjs。
    if (canvas?.ready) {
      const atkTok0 = ClashManager._tokenOfActor(atkActor);
      const defTok0 = ClashManager._tokenOfActor(defActor);
      ClashVFX.broadcastFacing(atkTok0, defTok0);
      if (atkTok0 && defTok0 && ClashKnockback.active && !ClashKnockback.weaponRangeOf(atkActor).ranged) {
        await ClashKnockback.approach(atkTok0, defTok0);
      }
    }

    const _sumParts = (parts) => parts.reduce((a, p) => a + (p.value ?? 0), 0);
    const _atkEffFx = _sumParts(_atkPartsFx);
    const _defEffFx = _sumParts(_defPartsFx);
    const _hit = (attacker, target, skill, defense) => {
      return ClashManager._strikeVfx(attacker, target, skill, {defense});
    };

    // 两侧独立，禁止本骰命中不影响对方正常反击。
    const noDamageBySide = { atk: !!atkCtx.noDamage, def: !!defCtx.noDamage };

    // 反击 / 格挡不是交锋，而是一前一后各骰一次：
    // 【格挡】防守方先出（先挡），【反击】进攻方先出（后反击）；命中的一方带命中声
    if (defCategory === "counter" || defCategory === "block") {
      totalFxId = await ClashTotalFX.playSequence({
        panels,
        order:    defCategory === "block" ? ["def", "atk"] : ["atk", "def"],
        label:    defCategory === "block" ? "格挡" : "反击",
        parts:    { atk: _atkPartsFx, def: _defPartsFx },
        diceType: _diceTypeFx,
        coins:    _coinsFx,
        // 格挡：只有进攻方结算伤害；反击：双方都结算伤害
        hitOn:    (defCategory === "block" ? ["atk"] : ["atk", "def"]).filter(side => !noDamageBySide[side]),
        startDice: (side) => ClashManager._showDiceEach([
          { roll: _rollsFx[side], actor: side === "atk" ? atkActor : defActor },
        ]),
        // 各方"当当当"结算完，紧接着就打出自己的击退
        onSideDone: async (side) => {
          if (noDamageBySide[side]) return;
          if (side === "atk") {
            // 反击：进攻方照常把守方打退；格挡：挡住了就不推，没挡住才推
            if (defCategory === "block" && _atkEffFx <= _defEffFx) {
              await ClashVFX.broadcastReaction(atkActor, defActor, "guard", ClashKnockback.weaponRangeOf(atkActor).ranged);
              return;
            }
            await _hit(atkActor, defActor, atkItem, defCategory === "block" ? "guard" : undefined);
            await ClashKnockback.repel({
              winner: atkActor, loser: defActor, winScore: _atkEffFx, chase: false,
              onWallHit: (a) => ClashManager._wallSeismicBlast(a, { attacker: atkActor, bucket: atkCtx._actMsgs }),
            });
          } else if (defCategory === "counter") {
            // 反击方反手扑回来，再把进攻方打退
            if (ClashKnockback.active) {
              const a = ClashManager._tokenOfActor(defActor), b = ClashManager._tokenOfActor(atkActor);
              if (a && b && !ClashKnockback._facing(a, b)) await ClashKnockback.approach(a,b);
            }
            await _hit(defActor, atkActor, defItem);
            await ClashKnockback.repel({
              winner: defActor, loser: atkActor, winScore: _defEffFx,
              chase: false,
              onWallHit: (a) => ClashManager._wallSeismicBlast(a, { attacker: defActor, bucket: defCtx._actMsgs }),
            });
          }
        },
      });
    }

    // 汇总 [攻击时/拼点时] 后所有可能被修改的攻击方字段，统一覆盖 initFlags
    // 目前覆盖字段：rollTotal / formula（骰子公式变化重投）、weight（weightAdj 修改攻击容量）
    const atkWeightCur = atkItem?.system?.weight ?? initFlags.weight;
    const effectiveInitFlags = (
      atkFinalTotal   !== initFlags.rollTotal ||
      atkFinalFormula !== initFlags.formula   ||
      atkWeightCur    !== initFlags.weight
    ) ? { ...initFlags, rollTotal: atkFinalTotal, formula: atkFinalFormula, weight: atkWeightCur }
      : initFlags;

    // 构造最终防守骰对象（含公式重投后的 total）
    const defFinalRoll = defFinalTotal !== defRoll.total
      ? { ...defRoll, total: defFinalTotal }
      : defRoll;

    // 反击/防御：不走拼点流程，直接结算
    // 反击 / 格挡：不走拼点流程，直接结算。
    // 建卡一律放在所有 activity 跑完之后——「详细信息」要连 [攻击后] 一起收进去，
    // 与拼点对抗卡同理。
    if (defCategory === "counter") {
      // 反击：守方拼点胜/主动命中攻方，攻方拼点败/被命中
      await ClashManager._applyActivitiesAndEquip(defItem,  "拼点胜利", defCtx);
      await ClashManager._applyActivitiesAndEquip(atkItem,  "拼点失败", atkCtx);
      // 双方互相命中（攻方命中守方 + 守方反击命中攻方）
      if (!noDamageBySide.atk) await ClashManager._applyActivitiesAndEquip(atkItem, "命中时", atkCtx);
      if (!noDamageBySide.def) await ClashManager._applyActivitiesAndEquip(defItem, "命中时", defCtx);
      await ClashManager._applyActivitiesAndEquip(atkItem,  "攻击后", atkCtx);
      await ClashManager._applyActivitiesAndEquip(defItem,  "攻击后", defCtx);
      await ClashManager._restoreAllItemMods(atkItem, defItem, ..._swappedOut);
      await ClashManager.restoreItemSnaps(_statSnap);
      ClashManager._armReactionCheck({ lastSkillUuid: atkItem?.uuid ?? null, attacker: atkActor, defender: defActor });
      await ClashManager._resolveDirectCounter(atkActor, defActor, effectiveInitFlags, defItem, defFinalRoll, defFinalFormula, _actMsgs, totalFxId, noDamageBySide);
      // 结算过程中的零散承受（追击、追加伤害、引爆…）排在结算卡**之后**发，
      // 否则聊天里会先冒出两张【承受结算】、再出【反击】，读起来是倒的
      await ClashManager._flushExtraDmg();
      await ClashManager._flushTakeAgg();
      await ClashManager._flushPanicAgg();
      await ClashManager._flushSkillLaunches();
      await ClashManager._flushReactionCheck();
      return;
    }
    if (defCategory === "block") {
      // 格挡：攻方命中守方（守方未命中攻方）
      if (!noDamageBySide.atk) await ClashManager._applyActivitiesAndEquip(atkItem, "命中时", atkCtx);
      await ClashManager._applyActivitiesAndEquip(atkItem,  "攻击后", atkCtx);
      await ClashManager._applyActivitiesAndEquip(defItem,  "攻击后", defCtx);
      await ClashManager._restoreAllItemMods(atkItem, defItem, ..._swappedOut);
      await ClashManager.restoreItemSnaps(_statSnap);
      ClashManager._armReactionCheck({ lastSkillUuid: atkItem?.uuid ?? null, attacker: atkActor, defender: defActor });
      await ClashManager._resolveDirectBlock(atkActor, defActor, effectiveInitFlags, defItem, defFinalRoll, defFinalFormula, _actMsgs, totalFxId, noDamageBySide.atk);
      await ClashManager._flushExtraDmg();
      await ClashManager._flushTakeAgg();
      await ClashManager._flushPanicAgg();
      await ClashManager._flushSkillLaunches();
      await ClashManager._flushReactionCheck();
      return;
    }

    // ── 闪避：双方同时出手，只拼一次，不消耗行动值也不碎硬币 ──────────
    if (defCategory === "dodge") {
      const atkEffFx = _atkEffFx, defEffFx = _defEffFx;
      totalFxId = await ClashTotalFX.play({
        panels, decisive: true,
        atkParts: _atkPartsFx, defParts: _defPartsFx,
        rerollSides: _rerollShow.map(e => e.side),
        atkCoins: _coinsFx.atk, defCoins: _coinsFx.def,
        atkDiceType: _diceTypeFx.atk, defDiceType: _diceTypeFx.def,
        noBreak: true,
        // 闪避失败（攻击方胜）才有命中声
        hitSfx: atkEffFx > defEffFx && !atkCtx.noDamage,
        startDice: () => ClashManager._showDiceEach([
          { roll: atkRollFx, actor: atkActor },
          { roll: defRollFx, actor: defActor },
        ]),
      });
      // 闪避成功不击退；没闪过才被推开一次，且攻方不追击
      if (atkEffFx > defEffFx && !atkCtx.noDamage) {
        await _hit(atkActor, defActor, atkItem, "dodge");
        await ClashKnockback.repel({
          winner: atkActor, loser: defActor, winScore: atkEffFx, chase: false,
          onWallHit: (a) => ClashManager._wallSeismicBlast(a, { attacker: atkActor, bucket: atkCtx._actMsgs }),
        });
      } else if (atkEffFx <= defEffFx) {
        await ClashVFX.broadcastReaction(atkActor, defActor, "dodge", ClashKnockback.weaponRangeOf(atkActor).ranged);
      }
    }
    // ── 连击：行动币 = 失败重投机会，输光了才由这一次的胜方结算伤害 ──────
    else {
      const combo = await ClashManager._runComboClash({
        atkActor, defActor, atkItem, defItem, atkCtx, defCtx,
        atkFormula: atkFinalBase ?? "", atkBonus: atkBonusVal,
        atkTotal0: atkFinalTotal ?? 0, atkRoll0: atkRollFx,
        atkCategory: initFlags.category ?? "",
        defFormula: defFinalBase ?? "", defBonus: defBonusVal,
        defTotal0: defFinalTotal ?? 0, defRoll0: defRollFx,
        defCategory,
        rerollSides: _rerollShow.map(e => e.side),
      });
      totalFxId = combo.totalFxId;
      atkFinalTotal = combo.atkTotal;
      defFinalTotal = combo.defTotal;
      _comboBonus   = combo.comboBonus ?? 0;
      // 拼点胜负由连击循环判定（含重投惩罚 / 无币 -3），结算不能拿裸骰值重判
      _forcedAtkWins = combo.atkWins;
    }
    // 连击后攻击方的骰值已变，结算卡片要用最后一次交锋的值
    const finalInitFlags = { ...effectiveInitFlags, rollTotal: atkFinalTotal };

    const resolution = ClashManager._computeResolution({
      comboBonus: _comboBonus, forcedAtkWins: _forcedAtkWins, noDamageBySide,
      atkActor,    atkTotal:    atkFinalTotal,   atkFormula:  atkFinalFormula,
      atkItemName: initFlags.itemName, atkItemImg: initFlags.itemImg,
      atkCategory: initFlags.category ?? "",           atkSinType:  initFlags.sinType ?? "",
      defActor,    defTotal:    defFinalTotal,          defFormula:  defFinalFormula,
      defItemName: defItem.name,       defItemImg: defItem.img,
      defCategory,                                     defSinType:  sys.sinType ?? "",
      defCounterType: sys.counterType ?? "",
    });

    // 与结算卡共用同一个结果，不能再调用一次 _computeResolution（会重新判定暴击）。
    const hit = !resolution.dodgeWin && !resolution.noDamage;
    if (hit) {
      await ClashTotalFX.damage({ [resolution.atkWins ? "atk" : "def"]: resolution.finalDamage }, totalFxId);
    }
    // 呼吸暴击触发：层数-1
    if (resolution.breatheCrit && resolution.winner) {
      await ClashManager._reduceBuffStacks(resolution.winner, "breathing");
    }

    // ── [拼点胜利/失败] / [命中时] / [暴击命中时] / [受到伤害时] ────────
    const { atkWins, dodgeWin, breatheCrit } = resolution;
    // 【不可摧毁】反击暂存，稍后在 _sendResolveMsg 后触发
    let _unbreakableCounterArgs = null;
    {
      if (atkWins) {
        // 攻击方拼点胜
        await ClashManager._applyActivitiesAndEquip(atkItem, "拼点胜利", atkCtx);
        await ClashManager._applyActivitiesAndEquip(defItem,  "拼点失败", defCtx);
        // 【不可摧毁】：防守方拼点失败后自动反击攻击方（延迟到 _sendResolveMsg 后）
        if (defItem?.system?.diceType === "unbreakable") {
          _unbreakableCounterArgs = [defItem, defActor, atkActor, defCtx];
        }
        // 命中（攻击方对防守方造成伤害）
        if (hit) {
          await ClashManager._applyActivitiesAndEquip(atkItem, "命中时", atkCtx);
          if (breatheCrit) {
            await ClashManager._applyActivitiesAndEquip(atkItem, "暴击命中时", atkCtx);
          }
          // 防守方受到伤害（技能 + 装备格物品）
          await ClashManager._dispatchTakeDamage(defItem, defActor, atkActor, defCtx, _takeEffectRows);
        }
      } else {
        // 防守方拼点胜（攻击方落败）
        await ClashManager._applyActivitiesAndEquip(atkItem, "拼点失败", atkCtx);
        await ClashManager._applyActivitiesAndEquip(defItem,  "拼点胜利", defCtx);
        // 【不可摧毁】：攻击方拼点失败后自动反击防守方（延迟到 _sendResolveMsg 后）
        if (atkItem?.system?.diceType === "unbreakable") {
          _unbreakableCounterArgs = [atkItem, atkActor, defActor, atkCtx];
        }
        // 防守方命中攻击方（闪避胜利不造成伤害，其余胜利均命中）
        if (hit) {
          await ClashManager._applyActivitiesAndEquip(defItem, "命中时", defCtx);
          // 攻击方受到伤害（技能 + 装备格物品）
          await ClashManager._dispatchTakeDamage(atkItem, atkActor, defActor, atkCtx, _takeEffectRows);
        }
      }

      // ── 自定义 BUFF onClashWin 钩子 ────────────────────────────────────
      // 胜者的所有 BUFF 中，若有注册 onClashWin 的自定义 BUFF，则对败者触发
      const winner = atkWins ? atkActor : defActor;
      const loser  = atkWins ? defActor : atkActor;
      if (winner && loser) {
        // 与 onRoundEnd 同一约定：返回字符串则并进本次对抗卡的「详细信息」，
        // 处理器不再自己发 ChatMessage（【防御姿态】原先就是自己发的）
        for (const buff of [...(winner.system?.buffs ?? [])]) {
          const handler = resolveBuffHandler(buff);
          if (typeof handler?.onClashWin !== "function") continue;
          const line = await handler.onClashWin(winner, loser, buff);
          if (typeof line === "string" && line) {
            _actMsgs.push({ trigger: "拼点胜利", itemName: handler.label ?? buff.name ?? "",
                            ownerName: winner.name, msgs: [line] });
          }
        }
        // 败者侧的 onClashLose（与 onClashWin 对称）
        for (const buff of [...(loser.system?.buffs ?? [])]) {
          const handler = resolveBuffHandler(buff);
          if (typeof handler?.onClashLose !== "function") continue;
          const line = await handler.onClashLose(loser, winner, buff);
          if (typeof line === "string" && line) {
            _actMsgs.push({ trigger: "拼点失败", itemName: handler.label ?? buff.name ?? "",
                            ownerName: loser.name, msgs: [line] });
          }
        }
      }
    }

    // ── 拼点理智变化（非平局、非闪避胜利时结算）──────────────────────────
    const sanityNotes = [];
    if (!dodgeWin) {
      const { gainNote, lossNote } = await ClashManager._applySanityFromClash(
        resolution.winner, resolution.loser
      );
      if (gainNote) sanityNotes.push(gainNote);
      if (lossNote) sanityNotes.push(lossNote);
    }

    // ── [攻击后]：结算完对抗结果后触发 ────────────────────────────────
    // 必须在建卡**之前**跑完：详细信息要连 [攻击后] 一起收进折叠区，
    // 建完卡再回头 update 一次太脆（占位符被清洗、跨客户端权限都会让它静默失败）。
    // 骰值改动只影响 item，resolution 里的点数早就算好了，不受影响。
    await ClashManager._applyActivitiesAndEquip(atkItem, "攻击后", atkCtx);
    await ClashManager._applyActivitiesAndEquip(defItem,  "攻击后", defCtx);
    await ClashManager._restoreAllItemMods(atkItem, defItem, ..._swappedOut);
    await ClashManager.restoreItemSnaps(_statSnap);

    // 【不可摧毁】反击：建卡之前先算好（只算不发），触发行、结算说明与伤害
    // 全部并进【拼点对抗】卡，由同一个【结算结果】一起落地
    const _ubCounter = _unbreakableCounterArgs
      ? await ClashManager._computeUnbreakableCounter(..._unbreakableCounterArgs)
      : null;

    ClashManager._armReactionCheck({ lastSkillUuid: atkItem?.uuid ?? null, attacker: atkActor, defender: defActor });
    await ClashManager._sendResolveMsg(
      resolution, finalInitFlags, defActor, defItem, defFormula, sanityNotes, _actMsgs, _takeEffectRows,
      _ubCounter);
    // 结算过程中的零散承受排在【拼点对抗】之后
    await ClashManager._flushExtraDmg();
    await ClashManager._flushTakeAgg();
    await ClashManager._flushPanicAgg();
    await ClashManager._flushSkillLaunches();
    await ClashManager._flushReactionCheck();
  }

  /* ─── 阶段五a：连击（行动值决定的多次交锋）──────────────────────────── */

  /**
   * 连击：同一次对抗内的多次交锋（行动币 = 失败重投机会）。
   *
   * 规则（见 策划文件/大纲.txt → 对战 → 拼点）：
   *   · 第一次投掷免费，双方各投一次；
   *   · 行动币是**容量不是消耗品**：币数 = 本次对抗里允许失败几次，
   *     拼点过程中一枚都不扣；
   *   · 输一次 → **双方重掷**再拼（要的就是能翻盘的连续碰撞），输方累计 -1 拼点威力；
   *   · 平局同样**双方重掷**，不计入失败次数、不加惩罚；
   *   · 一般骰每重投一次，自己的拼点威力**累计 -1**；【不可摧毁】骰免这个惩罚；
   *     威力增减只影响拼点胜负，不影响伤害，且只在本次对抗内有效；
   *   · 重投后打平＝翻盘失败（本系统没有平局）；首投打平由攻方承担举证责任；
   *   · 0 币的防守方不能重投，且拼点威力额外 -3；
   *   · 失败次数用满（＝失败次数超过币数）即彻底失败；
   *   · 对抗结束时胜方摧毁败方 1 枚币（当前币数 -1，持续到回合开始补满）
   *     （【不可摧毁】骰不被摧毁，对方已 0 币则无事发生）；
   *   · 连击奖励：本次对抗内每拼点 3 次（含首投、不论胜负）最终威力 +1，不封顶，
   *     结束时一次性结算给胜方。
   *
   * 【不可摧毁】拼点彻底失败后仍走既有流程（输了照样反击，见
   * _computeUnbreakableCounter）。连击途中只重新结算 [拼点时]（连带【流血】），
   * 其余触发时机仍然只在最后结算一次，不会滚雪球。
   *
   * DiceSoNice 只在第一次交锋播放；胜负决出后，再单独为胜方演一次【伤害计算】。
   *
   * @returns {{atkTotal:number, defTotal:number, rounds:number,
   *            comboBonus:number, atkWins:boolean}}
   */
  static async _runComboClash(ctx) {
    const { atkActor, defActor, atkItem, defItem, atkCtx, defCtx,
            atkFormula, atkBonus, atkTotal0, atkRoll0, atkCategory,
            defFormula, defBonus, defTotal0, defRoll0, defCategory,
            rerollSides = [] } = ctx;

    const partsOf = (side, total, roll) => (side === "atk")
      ? ClashManager._buildTotalParts({
          actor: atkActor, opponent: defActor, roll, rollTotal: total, bonus: atkBonus,
          baseFormula: atkFormula, category: atkCategory,
          sinType: atkItem?.system?.sinType ?? "",
          isDefender: false })
      : ClashManager._buildTotalParts({
          actor: defActor, opponent: atkActor, roll, rollTotal: total, bonus: defBonus,
          baseFormula: defFormula, category: defCategory,
          counterType: defItem?.system?.counterType ?? "",
          sinType:     defItem?.system?.sinType     ?? "",
          isDefender: true });
    const sum   = (parts) => parts.reduce((a, p) => a + (p.value ?? 0), 0);
    const apOf  = (actor) => actor?.system?.ap?.value ?? 0;

    const MAX_ROUNDS = 40;           // 兜底防止死循环（正常由行动币耗尽终止）
    let exchanges = 0;               // 本次对抗的拼点次数（含首投），用于连击奖励
    let atkCur  = atkTotal0;
    let defCur  = defTotal0;
    let atkRollCur = atkRoll0;
    let defRollCur = defRoll0;
    const pen = { atk: 0, def: 0 };  // 重投累计的拼点威力惩罚（仅本次对抗）
    let lastRerollSide = "";         // 最近一次是谁在续拼（仅用于日志）
    const fails = { atk: 0, def: 0 };  // 本次对抗内各自失败了几次（≤ 币数）
    let winSide = "";                // 决出胜负的一方
    let winRoll = null;              // 决胜那一掷（【伤害计算】沿用它，不重掷）
    let winParts = null;
    let totalFxId;
    const panels = {
      atk: skillPanel(TokenActions.tokenOf(atkActor), atkItem, atkFormula),
      def: skillPanel(TokenActions.tokenOf(defActor), defItem, defFormula),
    };

    const bonusStr = (b) => b ? `${b > 0 ? "+" : ""}${b}` : "";

    // 每轮独立抽取双方招式，平局和未破币的决胜轮也各播一次。
    const playExchange = (coin = false, loser = null, burst = false) => {
      return ClashVFX.broadcastClash(atkActor, defActor, {
        attack: exchanges - 1, loser, burst,
        defense: defCategory === "clashBlock" ? "guard" : undefined,
        rangedA: ClashKnockback.weaponRangeOf(atkActor).ranged,
        rangedB: ClashKnockback.weaponRangeOf(defActor).ranged,
        sinA: atkItem?.system?.sinType ?? "", sinD: defItem?.system?.sinType ?? "",
        catA: ClashManager._vfxCategory(atkItem), catD: ClashManager._vfxCategory(defItem),
        fxA: effectRef(atkItem), fxD: effectRef(defItem),
        coin,
      });
    };

    while (exchanges < MAX_ROUNDS) {
      exchanges++;
      // 开场把镜头推给进攻方，让所有人看着同一处开打
      if (exchanges === 1) ClashVFX.broadcastPan(ClashVFX.centerOf(atkActor));

      if (exchanges > 1) {
        // 连击途中只重跑 [拼点时]（【流血】也挂在这里，会再发作一次）；
        // 改写技能自身的效果由 COMBO_ONCE_EFFECTS 拦下，不会重复累加
        atkCtx._comboRound = exchanges;
        defCtx._comboRound = exchanges;
        await ClashManager._applyActivitiesAndEquip(atkItem, "拼点时", atkCtx);
        await ClashManager._applyActivitiesAndEquip(defItem, "拼点时", defCtx);
        await ClashManager._processBleed(atkActor);
        if (ClashManager._defActsAsAttack(defCategory)) await ClashManager._processBleed(defActor);
        atkCtx._comboRound = 1;
        defCtx._comboRound = 1;

        // 双方重掷：连续碰撞才有翻盘的快感，锁死一边就没戏了
        atkRollCur = new Roll(atkFormula + bonusStr(atkBonus));
        defRollCur = new Roll(defFormula + bonusStr(defBonus));
        await atkRollCur.evaluate();
        await defRollCur.evaluate();
        ClashManager.applyDiceRollMods(atkActor, atkRollCur, { item: atkItem, isDefense: false });
        ClashManager.applyDiceRollMods(defActor, defRollCur, { item: defItem, isDefense: true });
        atkCur = atkRollCur.total ?? 0;
        defCur = defRollCur.total ?? 0;
      }

      const aParts = partsOf("atk", atkCur, atkRollCur);
      const dParts = partsOf("def", defCur, defRollCur);
      // 重投惩罚与「0 币防守」都做成分项，玩家在结算表里看得见扣在哪儿
      if (pen.atk) aParts.push({ name: `失败×${pen.atk}`, value: -pen.atk });
      if (pen.def) dParts.push({ name: `失败×${pen.def}`, value: -pen.def });
      const defBroke = apOf(defActor) <= 0;
      if (defBroke) dParts.push({ name: "无币", value: -3 });

      const aEff = sum(aParts), dEff = sum(dParts);
      ClashTotalFX._log(`拼点第 ${exchanges} 次：` +
        `攻 ${aEff}（币 ${apOf(atkActor)}，已失败 ${fails.atk} 次，罚 -${pen.atk}）` +
        ` vs 守 ${dEff}（币 ${apOf(defActor)}，已失败 ${fails.def} 次，罚 -${pen.def}` +
        `${defBroke ? "，无币 -3" : ""}）`);

      const decisive = aEff !== dEff && (aEff > dEff ? fails.def >= apOf(defActor) : fails.atk >= apOf(atkActor));
      const noDamage = !!(aEff > dEff ? atkCtx.noDamage : defCtx.noDamage);
      await ClashTotalFX.play({
        panels, lost: { ...fails }, decisive, noDamage,
        atkParts: aParts, defParts: dParts,
        rerollSides: exchanges === 1 ? rerollSides : [],
        // 硬币 = 行动币：还能重投几次
        atkCoins: apOf(atkActor), defCoins: apOf(defActor),
        atkDiceType: atkItem?.system?.diceType ?? "default",
        defDiceType: defItem?.system?.diceType ?? "default",
        // DiceSoNice 只在第一次交锋掷，之后的交锋数字滚一下即可
        startDice: exchanges === 1
          ? () => ClashManager._showDiceEach([
              { roll: atkRollCur, actor: atkActor }, { roll: defRollCur, actor: defActor },
            ])
          : null,
      });

      // 平局：不分胜负、不扣币、不加惩罚，直接双方重掷再拼一次（激烈的碰撞）
      if (aEff === dEff) {
        await playExchange();
        ClashTotalFX._log("平局：双方重掷，再拼一次");
        continue;
      }
      const atkWon = aEff > dEff;

      const loserSide   = atkWon ? "def" : "atk";
      const loserActor  = atkWon ? defActor : atkActor;
      const loserItem   = atkWon ? defItem  : atkItem;
      const loserUnbreak = loserItem?.system?.diceType === "unbreakable";
      // 先按当前行动币预判破币画面。行动币结算仍在斥力及撞墙效果之后。
      const lastChance = fails[loserSide] >= apOf(loserActor);
      await playExchange(lastChance && !loserUnbreak && apOf(loserActor) > 0, loserSide, !lastChance);
      await ClashKnockback.repel({
        winner: atkWon ? atkActor : defActor,
        loser:  atkWon ? defActor : atkActor,
        winScore: Math.max(aEff, dEff),
        chase: true,
        // 保留交锋击退，空弹不能借撞墙引爆目标的震颤。
        onWallHit: noDamage ? null : (actor) => ClashManager._wallSeismicBlast(actor,
          { attacker: atkWon ? atkActor : defActor, bucket: atkCtx._actMsgs }),
      });

      fails[loserSide] += 1;
      const canReroll = fails[loserSide] <= apOf(loserActor);
      if (!canReroll) {
        winSide  = atkWon ? "atk" : "def";
        winRoll  = atkWon ? atkRollCur : defRollCur;
        winParts = atkWon ? aParts : dParts;
        ClashTotalFX._log(
          `${loserActor?.name ?? "败方"} 的失败次数已用满（${apOf(loserActor)} 次），对抗结束`);
        // 对抗结束：胜方摧毁败方 1 枚币（币数 -1，一直持续到回合开始补满；
        // 【不可摧毁】骰不被摧毁，已经 0 枚则无事发生）
        if (!loserUnbreak && apOf(loserActor) > 0) {
          await ClashManager._safeDocUpdate(loserActor,
            { "system.ap.value": apOf(loserActor) - 1 });
          ClashTotalFX._log(`胜方摧毁 ${loserActor?.name ?? "败方"} 1 枚行动币`);
        }
        break;
      }

      // 一般骰每失败一次累计 -1 拼点威力；【不可摧毁】免惩罚
      if (!loserUnbreak) pen[loserSide] += 1;
      lastRerollSide = loserSide;
    }

    // 连击奖励：每拼点 3 次（含首投、不论胜负）最终威力 +1，不封顶
    const comboBonus = Math.floor(exchanges / 3);
    if (comboBonus) ClashTotalFX._log(`连击奖励：拼点 ${exchanges} 次 → 最终威力 +${comboBonus}`);

    // 胜负已定 → 单独为胜方演一次【伤害计算】：点数与决胜那次一致，不重掷，
    // 但这一掷会真的把骰子摆出来（DiceSoNice）
    const winCtx = winSide === "atk" ? atkCtx : defCtx;
    if (winSide && !winCtx.noDamage) {
      const winActor = winSide === "atk" ? atkActor : defActor;
      totalFxId = await ClashTotalFX.playSolo({
        panel: panels[winSide], side: winSide, parts: winParts, label: ClashTotalFX.LABEL_DAMAGE,
        coins: apOf(winActor),
        diceType: (winSide === "atk" ? atkItem : defItem)?.system?.diceType ?? "default",
        startDice: () => ClashManager._showDiceEach([{ roll: winRoll, actor: winActor }]),
      });

      // 最后一击：朝败方连挥，次数 = 骰式里的骰子数量（3D6 挥三次）
      const loseActor = winSide === "atk" ? defActor : atkActor;
      const winItem   = winSide === "atk" ? atkItem : defItem;
      await ClashManager._strikeVfx(winActor, loseActor, winItem, {attack:exchanges});
      await ClashKnockback.repel({
        winner: winActor, loser: loseActor,
        winScore: winParts.reduce((a, p) => a + (p.value ?? 0), 0),
        chase: false,
        onWallHit: (actor) => ClashManager._wallSeismicBlast(actor, { attacker: winActor, bucket: atkCtx._actMsgs }),
      });
    }

    return {
      atkTotal: atkCur, defTotal: defCur, rounds: exchanges,
      comboBonus, atkWins: winSide === "atk", totalFxId,
    };
  }

  /* ─── 阶段五b：拼点结算逻辑 ────────────────────────────────────────────── */

  static _computeResolution({ atkActor, atkTotal, atkFormula, atkItemName, atkItemImg, atkCategory, atkSinType,
                               defActor, defTotal, defFormula, defItemName, defItemImg, defCategory, defSinType,
                               atkCounterType = "", defCounterType = "",
                               comboBonus = 0, forcedAtkWins = null, noDamageBySide = {} }) {

    // ── 技能分类分组 ──────────────────────────────────────────────────────
    // 守备技能（全部）→ 使用忍耐/破绽调整骰数
    const ALL_DEF_CATS   = new Set(["dodge","block","counter","clashBlock","clashCounter"]);
    // 使用防御等级（而非攻击等级）进行等级差比较的守备技能（不含反击系列）
    const DEF_LEVEL_CATS = new Set(["dodge","block","clashBlock"]);
    const PHYS_CATS      = new Set(["slash","blunt","pierce"]);
    const SIN_TYPES      = new Set(["wrath","lust","sloth","gluttony","gloom","pride","envy"]);

    // ── BUFF 辅助 ─────────────────────────────────────────────────────────
    // 骰数/等级类 BUFF 均使用 stacks（层数）；守护/易损使用 intensity（强度）
    const gs = (actor, type) => ClashManager._getBuffVal(actor, type).stacks;
    const gi = (actor, type) => ClashManager._getBuffVal(actor, type).intensity;

    // ── 各方等级（攻击方始终用 atkLv；防守方：DEF型技能用 defLv，其余用 atkLv）
    const atkSideLv = ClashManager._effAtkLv(atkActor);
    const defSideLv = DEF_LEVEL_CATS.has(defCategory)
      ? ClashManager._effDefLv(defActor) : ClashManager._effAtkLv(defActor);

    // 等级差加值（仅等级高的一方获得，差值每3级 +1 有效骰数）
    const atkLvBonus = Math.floor(Math.max(0, atkSideLv - defSideLv) / 3);
    const defLvBonus = Math.floor(Math.max(0, defSideLv - atkSideLv) / 3);

    // ── 各方有效骰数（骰子结果 + BUFF 修正 + 等级差加值）────────────────
    // 攻击方（基础/EGO 技能）：强壮/虚弱 + 拼点威力提升/降低 + 等级差
    const atkDiceMod = gs(atkActor, "strong")       - gs(atkActor, "weak")
                     + gs(atkActor, "clashPowerUp")  - gs(atkActor, "clashPowerDown")
                     + ClashManager._condPowerMod(atkActor, {
                         category: atkCategory, counterType: atkCounterType, sinType: atkSinType });

    // 防守方：守备技能 → 忍耐/破绽；基础/EGO → 强壮/虚弱；两者都再加拼点威力 + 等级差
    const defIsDefCat = ALL_DEF_CATS.has(defCategory);
    const defDiceMod  = (defIsDefCat
      ? (gs(defActor, "endure")  - gs(defActor, "breach"))
      : (gs(defActor, "strong")  - gs(defActor, "weak")))
      + ClashManager._condPowerMod(defActor, {
          category: defCategory, counterType: defCounterType, sinType: defSinType });
    const defPwrMod   = gs(defActor, "clashPowerUp") - gs(defActor, "clashPowerDown");

    const atkEffective = atkTotal + atkDiceMod + atkLvBonus;
    const defEffective = defTotal + defDiceMod + defPwrMod + defLvBonus;

    // ── 胜负判定（基于含等级差的有效骰数）───────────────────────────────
    // 平局不再是一种独立结果：
    // ·连击路径（_runComboClash）本来就把平局当作"不扣行动值、再拼一次"，
    //   循环到分出胜负为止，返回上来的点数不可能相等；
    // ·闪避只拼一次、也不扣行动值，所以平局判**闪避成功**（躲开了，无伤害）——
    //   闪避判定的是"够不够快躲开"，不需要决出胜负。
    // 其余极端情况（连拼 20 次兜底）平局归攻击方。
    // forcedAtkWins：连击循环已经按重投惩罚 / 无币 -3 判过胜负，这里直接沿用，
    // 否则拿裸骰值重判会和刚才演出的结果对不上
    const atkWins  = (forcedAtkWins !== null) ? !!forcedAtkWins
      : (defCategory === "dodge")
        ? atkEffective > defEffective        // 闪避：平局算守方躲开
        : atkEffective >= defEffective;
    const winner   = atkWins ? atkActor : defActor;
    const loser    = atkWins ? defActor : atkActor;
    const noDamage = !!noDamageBySide[atkWins ? "atk" : "def"];
    // 连击奖励：本次对抗内每拼点 3 次 +1 最终威力，对抗结束时一次性加给胜方
    const winScore = (atkWins ? atkEffective : defEffective) + (comboBonus || 0);
    const winCat   = atkWins ? atkCategory  : defCategory;
    const winSin   = atkWins ? atkSinType   : defSinType;

    // ── 呼吸（breathing）：命中方判定暴击（在抗性计算之前） ──────────────
    // 暴击判定先于抗性，critMult 作为额外倍率参与 winScore 计算，
    // 触发时层数-1 由调用方执行
    const breatheBuff = noDamage ? null : ClashManager._getBuff(winner, "breathing");
    let   breatheCrit = false;
    let   critMult    = 1.0;
    if (breatheBuff && breatheBuff.stacks > 0) {
      const critChance = (breatheBuff.intensity ?? 1) * 0.05;
      breatheCrit = Math.random() < critChance;
      if (breatheCrit) critMult = 1.5;
    }

    // ── 物理抗性（含上装 resistanceAdj 覆盖）────────────────────────────
    const effRes     = loser ? ClashManager._getEffectiveResistances(loser) : {};
    const physResStr = PHYS_CATS.has(winCat) ? (effRes[winCat] ?? "x1.0") : "x1.0";
    const physMult   = ClashManager._parseResistance(physResStr);

    // ── 罪孽抗性 ─────────────────────────────────────────────────────────
    const sinResStr = (loser && SIN_TYPES.has(winSin))
      ? (loser.system?.egoResistances?.[winSin] ?? "x1.0")
      : "x1.0";
    const sinMult   = ClashManager._parseResistance(sinResStr);

    // ── 守护/易损（使用 stacks 层数，在抗性前加减骰数，之后再乘以抗性倍率）──
    const guard   = gs(loser, "guard");
    const fragile = gs(loser, "fragile");

    // ── 最终伤害 ──────────────────────────────────────────────────────────
    // 计算顺序：winScore → critMult → +易损-守护 → ×physMult × sinMult
    // 易损/守护先修正骰数，再由抗性倍率整体放大/缩小
    const totalMult    = critMult * physMult * sinMult;
    const adjustedBase = Math.max(0, Math.round(winScore * critMult) + fragile - guard);

    // 闪避：拼点胜利或平局 → 躲开，无伤害
    const dodgeWin  = defCategory === "dodge" && !atkWins;

    let finalDamage;
    if (dodgeWin || noDamage) {
      finalDamage = 0;
    } else if (defCategory === "clashBlock") {
      if (!atkWins) {
        // 强化防御拼点胜利：完全格挡，无伤害
        finalDamage = 0;
      } else {
        // 强化防御拼点失败：伤害减去格挡骰数
        finalDamage = Math.max(0, Math.round(adjustedBase * physMult * sinMult) - defEffective);
      }
    } else {
      finalDamage = Math.max(0, Math.round(adjustedBase * physMult * sinMult));
    }

    // ── 结算说明 ──────────────────────────────────────────────────────────
    const loserName = loser?.name ?? "?";
    const notes     = [];



    // 攻击方骰数（有 BUFF 或等级差时展示修正过程）
    const atkModParts = [];
    if (atkDiceMod !== 0) atkModParts.push(`BUFF(${atkDiceMod >= 0 ? "+" : ""}${atkDiceMod})`);
    if (atkLvBonus  > 0)  atkModParts.push(`等级差(+${atkLvBonus})`);
    const atkBuffStr = atkModParts.length > 0
      ? `+${atkModParts.join("+")}=${atkEffective}` : "";


    // 防守方骰数
    const defModParts = [];
    if ((defDiceMod + defPwrMod) !== 0) defModParts.push(`BUFF(${(defDiceMod + defPwrMod) >= 0 ? "+" : ""}${defDiceMod + defPwrMod})`);
    if (defLvBonus > 0) defModParts.push(`等级差(+${defLvBonus})`);
    const defBuffStr = defModParts.length > 0
      ? `+${defModParts.join("+")}=${defEffective}` : "";



    if (noDamage) {
      notes.push(`${winner?.name ?? "?"} 获胜，本骰不造成伤害，跳过命中`);
    } else if (dodgeWin && atkEffective === defEffective) {
      notes.push(`平局 → ${defActor?.name ?? "?"} 闪避成功（无伤害）`);
    } else {
      notes.push(`${winner?.name ?? "?"} 获胜，${loserName} 败北`);

      // 呼吸暴击注释（在易损/守护和抗性之前）
      const critBase = Math.round(winScore * critMult);
      if (breatheCrit) notes.push(`【呼吸】触发暴击！×1.5 → ${critBase}`);

      // 易损/守护注释（在抗性之前）
      const showEffects = !dodgeWin && !(defCategory === "clashBlock" && !atkWins);
      if (showEffects && fragile > 0) notes.push(`【易损】+${fragile} 层：${critBase} → ${critBase + fragile}（抗性前）`);
      if (showEffects && guard   > 0) notes.push(`【守护】-${guard} 层：${critBase + fragile} → ${adjustedBase}（抗性前）`);

      // 守备技能特殊说明 + 抗性说明
      const resParts = [];
      if (physMult !== 1.0) resParts.push(`${ClashManager._catLabel(winCat)}${physMult > 1 ? "弱性" : "抗性"}×${physMult}`);
      if (sinMult  !== 1.0) resParts.push(`${ClashManager._sinLabel(winSin)} 抗性×${sinMult}`);

      if (dodgeWin) {
        notes.push(`${defActor?.name ?? "?"} 闪避成功！攻击无效`);
      } else if (defCategory === "clashBlock" && !atkWins) {
        notes.push(`${defActor?.name ?? "?"} 格挡成功！攻击完全抵消`);
      } else if (defCategory === "clashBlock" && atkWins) {
        const baseNote = resParts.length > 0
          ? `基础 ${adjustedBase} 由于 ${resParts.join(" + ")} 受到伤害` : `受到伤害`;
        notes.push(`${loserName} ${baseNote}，格挡减免 ${defEffective}，最终 ${finalDamage} 点`);
      } else {
        notes.push(resParts.length > 0
          ? `${loserName} 由于 ${resParts.join(" + ")} 受到 ${finalDamage} 点伤害`
          : `${loserName} 受到 ${finalDamage} 点伤害`);
      }
    }

    // 结算表：左=攻方 中=项目 右=守方，由 _buildScoreTable 渲染
    const scoreRows = {
      atkLv: atkSideLv, defLv: defSideLv,
      atkRoll: atkTotal, defRoll: defTotal,
      atkLvBonus, defLvBonus,
      atkMod: atkDiceMod, defMod: defDiceMod + defPwrMod,
      atkSum: atkEffective, defSum: defEffective,
      comboBonus, comboSide: atkWins ? "atk" : "def",
    };

    return {
      atkWins, winner, loser, scoreRows, comboBonus,
      atkTotal: atkEffective, defTotal: defEffective, winScore,
      atkItemName, atkItemImg, atkFormula, atkActor,
      defItemName, defItemImg, defFormula, defActor,
      finalDamage, notes, breatheCrit, dodgeWin, defCategory, noDamage,
    };
  }

  /* ─── 阶段五c：拼点结算聊天框 ──────────────────────────────────────────── */

  /**
   * 拼点结算表：左=攻方数值　中=项目　右=守方数值。
   * 不列「总和」——上面「拼点结算」那两个大数字就是总和，重复一次没意义。
   * 带 + 的数值蓝色、带 − 的红色，0 与无符号项保持常规色。
   * 旧版是一段「6D4+13=25 +BUFF(+6)+等级差(+1)=32」的连排公式，
   * 两边要对着读才知道差在哪；拆成三栏后同一项目左右并排，一眼看得出。
   */
  /** 把「受到 96 点伤害」里的数字标红——结论行里最该被一眼看到的就是它 */
  static _hlDamage(text) {
    return String(text).replace(/受到\s*(\d+)\s*点/g,
      '受到 <span style="color:#E84444;font-weight:bold;">$1</span> 点');
  }

  static _buildScoreTable(r) {
    if (!r) return "";
    const sign = (v) => {
      const n = Number(v) || 0;
      if (n > 0) return `<span style="color:#7FB6D6;">+${n}</span>`;
      if (n < 0) return `<span style="color:#E84444;">${n}</span>`;
      return `<span style="color:#6A5A48;">0</span>`;
    };
    const plain = (v) => `<span style="color:#E8C9A2;">${v}</span>`;

    const row = (label, left, right) => `
      <div style="display:grid;grid-template-columns:1fr auto 1fr;align-items:baseline;
                  gap:10px;padding:2px 0;">
        <div style="text-align:right;font-variant-numeric:tabular-nums;">${left}</div>
        <div style="color:#9A8462;font-size:.72rem;min-width:34px;text-align:center;">${label}</div>
        <div style="text-align:left;font-variant-numeric:tabular-nums;">${right}</div>
      </div>`;

    return `
      <div style="margin:6px 0;font-size:.86rem;">
        ${row("等级", plain(r.atkLv),   plain(r.defLv))}
        ${row("骰掷", plain(r.atkRoll), plain(r.defRoll))}
        ${row("等差", sign(r.atkLvBonus), sign(r.defLvBonus))}
        ${row("加成", sign(r.atkMod),     sign(r.defMod))}
        ${r.comboBonus
            ? row("连击",
                r.comboSide === "atk" ? sign(r.comboBonus) : "",
                r.comboSide === "def" ? sign(r.comboBonus) : "")
            : ""}
      </div>`;
  }

  static async _sendResolveMsg(res, initFlags, defActor, defItem, defFormula, sanityNotes = [], actMsgs = [], takeEffects = [], ubCounter = null) {
    const {
      atkWins, atkTotal, defTotal,
      atkItemName, atkItemImg, atkFormula, atkActor,
      defItemName, defItemImg,
      loser, finalDamage, notes, dodgeWin, defCategory: resDC,
    } = res;

    const defCat = resDC ?? defItem?.system?.category ?? "";
    const isClashCounterWin = !atkWins && defCat === "clashCounter";
    const isClashBlockWin   = !atkWins && defCat === "clashBlock";
    const isDodgeWin        = !!dodgeWin;
    // 拼点本身没伤害，但【不可摧毁】反击 / [追加伤害] 有——照样得给个
    // 【结算结果】把它们落地
    const ubDmg             = ubCounter?.finalDmg ?? 0;
    const _extraDmg         = ClashManager._takeExtraDmg();
    const noTake            = (res.noDamage || isDodgeWin || isClashBlockWin) && ubDmg <= 0 && !_extraDmg;

    const atkTotalStyle = atkWins
      ? "font-size:2rem;font-weight:bold;color:#E8C9A2;"
      : "font-size:2rem;font-weight:bold;color:#B84444;";
    const defTotalStyle = !atkWins
      ? "font-size:2rem;font-weight:bold;color:#E8C9A2;"
      : "font-size:2rem;font-weight:bold;color:#B84444;";
    // 闪避平局时两边点数相等，显示 "=" 但结果是守方躲开
    const cmp = atkTotal === defTotal ? "=" : (atkTotal > defTotal ? ">" : "<");

    const resolveTitle = isClashCounterWin ? "⚔️ 强化反击"
                       : isDodgeWin        ? "闪避成功"
                       : isClashBlockWin   ? "格挡成功"
                       : "拼点对抗";



    // 容量扩散信息：谁打出伤害就带谁的攻击容量。
    // 攻击方获胜 → 用攻击技能；反击/可拼点反击获胜 → 用守备技能（守备技能同样有攻击容量）。
    const isCounterWin = !atkWins && (defCat === "counter" || defCat === "clashCounter");
    const weightSpread = res.noDamage ? null : atkWins ? {
      attackerId: atkActor?.id      ?? "",
      rollTotal:  initFlags.rollTotal ?? 0,
      category:   initFlags.category  ?? "",
      sinType:    initFlags.sinType   ?? "",
      weight:     initFlags.weight    ?? 1,
      itemId:     initFlags.itemId    ?? "",
      itemName:   initFlags.itemName  ?? "",
      itemImg:    initFlags.itemImg   ?? "",
    } : isCounterWin ? {
      attackerId: defActor?.id ?? "",
      rollTotal:  res.defTotal ?? 0,
      category:   defItem?.system?.counterType ?? defItem?.system?.category ?? "",
      sinType:    defItem?.system?.sinType ?? "",
      weight:     defItem?.system?.weight  ?? 1,
      itemId:     defItem?.id   ?? "",
      itemName:   defItemName   ?? "",
      itemImg:    defItemImg    ?? "",
    } : null;

    // 防守成功（无伤害）时卡上没有【结算结果】按钮，攒下的流血没人来发，当场公示
    const _bleedResolve = ClashManager._takeBleedBuf();

    // 结算结果：直接扣血，不需要人再选一次 Token（handleApplyDamage 本来就优先用
    // flags 里的目标 id）。重新骰掷仅 GM 可见——玩家能随意重摇结果，规则就没意义了。
    const isGM = game.user?.isGM ?? false;
    const takeSection = noTake
        ? `<div style="padding:4px 0;display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
             <span style="font-size:.85rem;color:#6EE06E;font-weight:bold;">${res.noDamage ? "本骰不造成伤害" : "✓ 防守成功，无伤害"}</span>
             ${isGM ? `<button class="clash-btn-redo lc-btn dim"
                       style="margin-left:auto;height:30px;padding:0 14px;background:#241B12;color:#9A8462;
                              border:1px solid #5A3A1A;border-radius:2px;cursor:pointer;font-size:.85rem;">重新骰掷</button>` : ""}
           </div>`
        : `<div class="lc-btn-row" style="display:flex;gap:8px;align-items:stretch;">
             <button class="clash-btn-settle lc-btn primary"
                     data-target-actor-id="${loser?.id ?? ""}"
                     data-damage="${finalDamage}"
                     style="flex:1;height:30px;padding:0 14px;background:#5F3E22;color:#E8C9A2;
                            border:1px solid #C9A84C;border-radius:2px;cursor:pointer;font-size:.85rem;">
               结算结果
             </button>
             ${isGM ? `<button class="clash-btn-redo lc-btn dim"
                       style="height:30px;padding:0 14px;background:#241B12;color:#9A8462;
                              border:1px solid #5A3A1A;border-radius:2px;cursor:pointer;font-size:.85rem;">重新骰掷</button>` : ""}
           </div>`;

    // 【不可摧毁】反击：结论行下面接触发行 + 结算说明，伤害并入下面的【结算结果】
    const ubBlock = !ubCounter ? "" : `
        <div style="margin:8px 0 4px;font-size:.82rem;color:#E8C9A2;">
          <strong>${ubCounter.itemName}</strong>（不可摧毁骰）触发，对
          <strong>${ubCounter.targetActor?.name ?? "?"}</strong> 发起反击
          ${ubCounter.breatheCrit ? `<span style="color:#FFD066;font-weight:bold;">　暴击！</span>` : ""}
        </div>
        <div style="font-size:.78rem;color:#9A8462;line-height:1.7;margin:0 0 4px;">
          <div style="color:#C9A84C;">结算说明</div>
          ${ubCounter.calcNotes.map(n => `<div>${ClashManager._hlDamage(n)}</div>`).join("")}
        </div>`;

    const content = `
      <div class="limbus-clash-card" data-clash-type="resolve">
        ${ClashManager._chatHeader(atkActor ?? { img: "", name: "?" }, resolveTitle)}
        ${ClashManager._goldDivider()}
        <div style="display:flex;align-items:flex-start;gap:12px;margin:8px 0;">
          <div style="flex:1;text-align:center;">
            <div style="font-size:12px;color:#9A8462;margin-bottom:4px;">${atkActor?.name ?? "?"}</div>
            <img src="${atkItemImg ?? ""}" style="width:50px;height:50px;object-fit:cover;display:block;margin:0 auto;" alt="">
            <div style="font-size:12px;color:#E8C9A2;margin-top:4px;">${atkItemName ?? ""}</div>
            <div style="font-size:11px;color:#EBBD68;">${atkFormula ?? ""}</div>
          </div>
          <div style="align-self:center;font-size:1.6rem;font-weight:bold;color:#C9A84C;padding:0 4px;">${isClashCounterWin ? "⚔️" : "VS"}</div>
          <div style="flex:1;text-align:center;">
            <div style="font-size:12px;color:#9A8462;margin-bottom:4px;">${defActor?.name ?? "?"}</div>
            <img src="${defItemImg ?? ""}" style="width:50px;height:50px;object-fit:cover;display:block;margin:0 auto;" alt="">
            <div style="font-size:12px;color:#E8C9A2;margin-top:4px;">${defItemName ?? ""}</div>
            <div style="font-size:11px;color:#EBBD68;">${defFormula ?? ""}</div>
          </div>
        </div>
        ${ClashManager._goldDivider()}
        <div style="text-align:center;margin:8px 0;">
          <div style="font-size:14px;color:#C9A84C;margin-bottom:6px;">拼点结算</div>
          <div style="display:flex;align-items:center;justify-content:center;gap:14px;">
            <span style="${atkTotalStyle}">${atkTotal}</span>
            <span style="font-size:1.5rem;color:#C9A84C;">${cmp}</span>
            <span style="${defTotalStyle}">${defTotal}</span>
          </div>
        </div>
        ${ClashManager._goldDivider()}
        ${ClashManager._buildScoreTable(res.scoreRows)}
        ${ClashManager._buildDetailsFold(actMsgs)}
        <div style="height:30px;"></div>
        ${sanityNotes.length ? `
        <div class="limbus-sanity-toggle-row"
             style="display:flex;align-items:center;gap:6px;cursor:pointer;margin:4px 0 0;user-select:none;">
          <div style="flex:1;height:1px;background:linear-gradient(to right,transparent,#C9A84C);"></div>
          <span class="limbus-sanity-toggle"
                style="font-size:.72rem;color:#C9A84C;padding:0 4px;line-height:1;">▼ 理智</span>
          <div style="flex:1;height:1px;background:linear-gradient(to left,transparent,#C9A84C);"></div>
        </div>
        <div class="limbus-sanity-section"
             style="display:none;font-size:.8rem;line-height:1.8;padding:4px 6px;
                    background:rgba(0,0,0,.25);border-radius:3px;margin-bottom:4px;">
          ${sanityNotes.map(n => `<div>${n}</div>`).join("")}
        </div>` : ""}
        <div style="height:30px;"></div>
        ${notes.length ? `
        <div style="font-size:.8rem;color:#9A8462;line-height:1.7;margin:0 0 4px;">
          ${notes.map(n => `<div>${ClashManager._hlDamage(n)}</div>`).join("")}
        </div>` : ""}
        ${ubBlock}
        ${takeSection}
      </div>`;

    if (noTake) await ClashManager.settleBleedNow(_bleedResolve);

    return await ClashManager._safeChatCreate({
      speaker: ChatMessage.getSpeaker({ actor: atkActor }),
      content,
      flags: {
        limbusCompany_FVTT: {
          type:          "clash-resolve",
          targetActorId: loser?.id ?? "",
          // 谁打出的这份伤害——【结算结果】里 onTakeDamage 钩子要靠它认伤害来源。
          // res 里只给了 loser，赢家按 atkWins 反推（防守方赢＝反击/可拼点反击打的伤害）
          attackerId:    (atkWins ? atkActor?.id : defActor?.id) ?? "",
          damage:        finalDamage,
          takeEffects,
          weightSpread,
          // 本场对抗中发作的【流血】：等【结算结果】按下去才公示
          bleedMsgs:     noTake ? [] : _bleedResolve,
          // 反应检查交给【结算结果】：扣完血再扫，前置条件读到的才是新数值
          reactionCheck: noTake ? null : ClashManager._takeReactionCheck(),
          skillLaunches: noTake ? null : ClashManager._takeSkillLaunches(),
          // [追加伤害]：和主伤害一起落进同一张承受结算卡
          extraDmg:      noTake ? null : _extraDmg,
          // 【不可摧毁】反击的伤害跟着同一个【结算结果】一起落地
          unbreakable:   ubCounter ? {
            targetActorId: ubCounter.targetActor?.id ?? "",
            attackerId:    atkActor?.id ?? "",
            damage:        ubCounter.finalDmg,
            category: initFlags.category, sinType: initFlags.sinType,
          } : null,
          // 整局重掷所需：重新骰一次双方，再跑一遍完整流程（仅 GM）
          redoData: {
            defActorId: defActor?.id ?? "",
            defItemId:  defItem?.id  ?? "",
            defFormula: defFormula   ?? "",
            initFlags,
          },
        },
      },
    });
  }

  /* ─── 详细信息：按触发时机排序，注入拼点对抗卡的折叠区 ───────────────── */

  /** 卡面上的触发时机顺序，详细信息按它排序 */
  static TRIGGER_ORDER = [
    "攻击前", "攻击时", "拼点时", "拼点胜利", "拼点失败",
    "命中时", "暴击命中时", "攻击后",
  ];

  /**
   * 「▼ 详细信息」折叠区：本次对抗收集到的全部 activity 消息，按卡面的触发时机排序。
   * 建卡时直接拼进去——早先是建完卡再 msg.update() 注入，那条路太脆：
   * 占位符会被清洗、跨客户端还有写权限问题，失败时整块静默消失。
   * @param {object[]} actMsgs
   */
  static _buildDetailsFold(actMsgs, { label = "详细信息", color = "#C9A84C" } = {}) {
    if (!actMsgs?.length) return "";

    const order = ClashManager.TRIGGER_ORDER;
    const rank  = (t) => { const i = order.indexOf(t); return i < 0 ? order.length : i; };

    // 同一触发时机的多条合并到一组，组间按卡面顺序排
    const groups = new Map();
    for (const e of actMsgs) {
      if (!groups.has(e.trigger)) groups.set(e.trigger, []);
      for (const m of (e.msgs ?? [])) {
        const src = `${e.ownerName && e.ownerName !== e.itemName ? `${e.ownerName}·` : ""}${e.itemName ?? ""}`;
        groups.get(e.trigger).push({ m, src });
      }
    }
    const n = [...groups.values()].reduce((a, v) => a + v.length, 0);
    if (!n) return "";

    const body = [...groups.entries()]
      .sort((a, b) => rank(a[0]) - rank(b[0]))
      .map(([trigger, rows]) => `
        <div class="lc-trig-g">
          <div class="k">${trigger}</div>
          ${rows.map(r => `<div class="v">${r.m}${r.src ? ` <span class="src">· ${r.src}</span>` : ""}</div>`).join("")}
        </div>`).join("");

    return `
      <div class="limbus-detail-toggle-row"
           style="display:flex;align-items:center;gap:6px;cursor:pointer;margin:6px 0 0;user-select:none;">
        <div style="flex:1;height:1px;background:linear-gradient(to right,transparent,${color});"></div>
        <span class="limbus-detail-toggle"
              style="font-size:.72rem;color:${color};padding:0 4px;line-height:1;">▼ ${label}（${n}）</span>
        <div style="flex:1;height:1px;background:linear-gradient(to left,transparent,${color});"></div>
      </div>
      <div class="limbus-detail-section"
           style="display:none;font-size:.8rem;line-height:1.8;padding:6px 8px;
                  background:rgba(0,0,0,.25);border-radius:3px;margin:4px 0 0;">
        ${body}
      </div>`;
  }

  /** 丢掉 removed 这一格之后，"宣言时就在场"的下标表怎么变（右边整体左移一格） */
  static _shiftDeclaredIdx(list = [], removed = 0) {
    return list.filter(i => i !== removed).map(i => (i > removed ? i - 1 : i));
  }

  static _discardLabel(rule) {
    if (rule.discardMode === "another") return "另一张";
    if (rule.discardMode === "reserve") return "预备区的";
    return `Lv.${ClashManager._parseDiscardLevels(rule.discardLevel).join("/")} 的`;
  }

  /** 每位角色独立冻结槽位。消耗、效果及嵌套的「丢弃时」都共用，补位牌不再参与。 */
  static _discardSlots(ctx, actor) {
    ctx._discards ??= new Map();
    if (!ctx._discards.has(actor)) ctx._discards.set(actor, { active: [0, 1], reserve: [2] });
    return ctx._discards.get(actor);
  }

  static async _discardSkills(actor, rule, ctx, item, other) {
    const own = actor === (ctx.owner ?? ctx.atkActor);
    const slots = ClashManager._discardSlots(ctx, actor);
    const mode = rule.discardMode ?? "level";
    const current = own ? ctx._currentItemId ?? item?.id ?? "" : "";
    const { discardedIds = [], slotIndices = [] } = await actor?.sheet?._discardCombatSkill?.(
      mode, rule.discardLevel ?? 1, current,
      mode === "reserve" ? slots.reserve : slots.active
    ) ?? {};
    for (const idx of [...slotIndices].reverse()) {
      slots.active = ClashManager._shiftDeclaredIdx(slots.active, idx);
      slots.reserve = ClashManager._shiftDeclaredIdx(slots.reserve, idx);
    }
    const cards = discardedIds.map(id => actor.items.get(id)).filter(Boolean);
    if (!cards.length) return `丢弃（${ClashManager._discardLabel(rule)}技能）——没有可丢弃的技能。`;
    // 一次同时丢多张只触发一次「丢弃时」，并沿用已缩减的槽位，防止补牌递归。
    await ClashManager._applyActivities(cards[0], "丢弃时", {
      owner: actor, other, atkActor: ctx.atkActor ?? actor, defActor: ctx.defActor ?? other,
      _fireCounts: ctx._fireCounts, _actMsgs: ctx._actMsgs ?? [],
      _discards: ctx._discards, _currentItemId: current,
    });
    return `丢弃${cards.map(it => `Lv.${it.system?.level ?? "?"}【${it.name}】`).join("、")}。`;
  }

  /**
   * 在战斗袋里定位这条【丢弃】消耗要丢的槽位。
   *
   * 规则：只看激活槽 0/1（预备模式看槽 2）；触发这条消耗的技能永远不会丢弃自己，
   * 【等级】模式也只是判断"另一张"是不是该等级。
   * 【等级】模式下 0/1 两格都符合时两张一起丢——但【丢弃时】只触发一次。
   * 【等级】可以写成多个（"2/3" 或 [2,3]），表示"Lv.2 或 Lv.3"，任一命中即丢。
   *
   * @param {number[]|null} declaredIdx 还剩哪些"宣言时就在场"的槽位下标。
   *        给了就只认这些位置，本次结算中途补位顶上来的新牌不会被后面的消耗吃掉。
   * @returns {number[]} 命中的槽位下标（升序）；空数组表示没有可丢的牌
   */
  static _findDiscardSlots(owner, slots = [], cost = {}, selfId = "", declaredIdx = null) {
    const ok = (i) => !declaredIdx || declaredIdx.includes(i);
    const mode = cost.discardMode ?? "level";
    if (mode === "reserve") {
      const id = slots[2];
      return (id && id !== selfId && ok(2)) ? [2] : [];
    }
    const levels = ClashManager._parseDiscardLevels(cost.discardLevel);
    const hits   = [];
    for (let i = 0; i <= 1; i++) {
      const id = slots[i];
      if (!id || id === selfId) continue;          // 永远不丢自己
      if (!ok(i)) continue;                        // 宣言之后才顶上来的牌不算
      if (mode === "another") return [i];          // 【另一个】只丢一张
      const sk = owner?.items?.get(id);
      if (sk && levels.includes(sk.system?.level ?? 1)) hits.push(i);
    }
    return hits;
  }

  /**
   * 【丢弃·等级】的等级值解析。
   * 单个等级写数字（2）；"或"关系写成 "2/3"（也接受 "、"「,」空格 分隔）或数组 [2,3]。
   * @returns {number[]} 至少含一个等级；解析不出东西时退回 [1]
   */
  static _parseDiscardLevels(raw) {
    const list = Array.isArray(raw) ? raw : String(raw ?? 1).split(/[^0-9]+/);
    const out  = list.map(v => parseInt(v)).filter(v => Number.isInteger(v) && v > 0);
    return out.length ? [...new Set(out)] : [1];
  }

  /* ─── 本次攻击内的临时骰面改动 ─────────────────────────────────────── */

  /**
   * 把 "system.diceCount" 这类字段名换算成**当前生效那一套**的真实路径。
   * 技能可能停在 E.G.O 侵蚀形态或训练等级 Ⅳ/Ⅴ 上，这时顶层字段是投影结果，
   * 直接写顶层等于拿高阶数值覆盖掉底层那一套（症状：打一场架，Ⅲ阶变成了Ⅳ阶）。
   */
  static _modPath(item, path) {
    const bare = String(path).startsWith("system.") ? String(path).slice(7) : String(path);
    return `system.${activeVariantPrefix(item)}${bare}`;
  }

  /** 把变体路径还原成通用字段名，用于和 TEMP_MOD_PATHS 比对 */
  static _bareModPath(path) {
    return String(path).replace(/^system\.(?:corrode\.|trainForms\.lv\d\.)/, "system.");
  }

  /** 会写回物品、因而需要打完还原的字段 */
  static TEMP_MOD_PATHS = [
    "system.diceCount", "system.diceFaces", "system.baseValue",
    "system.weight", "system.diceType", "system.noClash",
  ];

  /**
   * 改动前把原值记到物品 flag 上（同一次攻击里只记第一次的原值），
   * 供 [攻击后] 结束时还原——这四个字段一律只在本次攻击内有效。
   */
  static async _stashItemMod(item, path) {
    if (!item) return;
    const cur = item.getFlag?.("limbusCompany_FVTT", "tempMods") ?? {};
    if (Object.prototype.hasOwnProperty.call(cur, path)) return;   // 已经记过原值
    const orig = foundry.utils.getProperty(item, path);
    await ClashManager._safeDocUpdate(item, {
      [`flags.limbusCompany_FVTT.tempMods`]: { ...cur, [path]: orig },
    });
  }

  /**
   * 把某个路径从 tempMods 里摘掉：这条改动要**永久**留下，不参与 [攻击后] 还原。
   * 同一次攻击里先临时后永久时必须摘，否则还原会拿旧原值把永久改动抹平。
   */
  static async _forgetItemMod(item, path) {
    if (!item) return;
    const cur = item.getFlag?.("limbusCompany_FVTT", "tempMods") ?? {};
    if (!Object.prototype.hasOwnProperty.call(cur, path)) return;
    const next = { ...cur };
    delete next[path];
    await ClashManager._safeDocUpdate(item, {
      "flags.limbusCompany_FVTT.-=tempMods": null,
      "flags.limbusCompany_FVTT.tempMods": next,
    });
  }

  /** 一次攻击结束：把临时改动过的骰数/面数/基础值/攻击容量还原回去 */
  static async _restoreItemMods(item) {
    if (!item) return;
    const mods = item.getFlag?.("limbusCompany_FVTT", "tempMods");
    if (!mods || !Object.keys(mods).length) return;
    const update = { "flags.limbusCompany_FVTT.-=tempMods": null };
    for (const [path, orig] of Object.entries(mods)) {
      if (ClashManager.TEMP_MOD_PATHS.includes(ClashManager._bareModPath(path))) update[path] = orig;
    }
    await ClashManager._safeDocUpdate(item, update);
  }

  /**
   * 只还原骰数/面数/基础值/攻击容量，**不**碰临时技能转换。
   * 开场清账用：那时大招还没投出去，顺手把 afterUse 的转换还原掉就全毁了。
   */
  static async _restoreItemModsOnly(...items) {
    for (const item of items) {
      if (!item) continue;
      await ClashManager._restoreItemMods(item);
      for (const eq of ClashManager._getEquippedItems(item.parent ?? null)) {
        await ClashManager._restoreItemMods(eq);
      }
    }
  }

  /* ─── 快照式还原 ─────────────────────────────────────────────────────────
   * tempMods flag 那套（改前存原值 → [攻击后] 还原 → 删 flag）依赖 flag 一路
   * 活到还原那一刻。只要中间有一步没走到，原值就永久丢了，物品的公式从此定格在
   * 被加过的数值上（2D4+4 打完变成 3D4+6，下一次从 3D4+6 起跳）。
   *
   * 这里改成不依赖任何持久化状态：对抗开场把参战物品的四个字段抄进函数作用域，
   * 收尾时无条件写回。快照活在调用栈上，不会因为 flag 读写失败而丢。
   * ──────────────────────────────────────────────────────────────────── */

  /** 抄下参战物品（技能 + 双方装备格）的骰值字段 */
  static snapItemStats(...actorsOrItems) {
    const seen = new Map();
    const add  = (it) => {
      if (!it || seen.has(it.id)) return;
      const vals = {};
      for (const path of ClashManager.TEMP_MOD_PATHS) {
        const real = ClashManager._modPath(it, path);
        vals[real] = foundry.utils.getProperty(it, real);
      }
      seen.set(it.id, { item: it, vals });
    };
    for (const x of actorsOrItems) {
      if (!x) continue;
      add(x);
      for (const eq of ClashManager._getEquippedItems(x.parent ?? null)) add(eq);
    }
    return [...seen.values()];
  }

  /** 把快照原样写回；顺带清掉 tempMods，两套机制不打架 */
  static async restoreItemSnaps(snaps) {
    for (const { item, vals } of (snaps ?? [])) {
      if (!item) continue;
      const update = {};
      for (const [path, orig] of Object.entries(vals)) {
        if (orig === undefined) continue;
        if (foundry.utils.getProperty(item, path) !== orig) update[path] = orig;
      }
      if (item.getFlag?.("limbusCompany_FVTT", "tempMods")) {
        update["flags.limbusCompany_FVTT.-=tempMods"] = null;
      }
      if (Object.keys(update).length) await ClashManager._safeDocUpdate(item, update);
    }
  }

  /**
   * 把一个角色身上**所有**带临时改动的物品还原。
   *
   * 对抗流程会在 [攻击后] 精确还原参战的那几件，但非对抗路径不会：
   * 装备卡/技能卡的【激活】（[使用时]）、[回合开始时]、[反应] 等等
   * 同样能改骰数/面数/基础值，却没有任何收尾——改完就永久留在物品上。
   * 回合结束时用这个兜一次，把那些改动降级成「本回合内有效」。
   */
  static async restoreActorItemMods(actor) {
    for (const item of (actor?.items ?? [])) {
      const mods = item.getFlag?.("limbusCompany_FVTT", "tempMods");
      if (mods && Object.keys(mods).length) await ClashManager._restoreItemMods(item);
    }
  }

  /** 攻防双方的技能与装备格物品一起还原 */
  static async _restoreAllItemMods(...items) {
    const actors = new Set();
    for (const item of items) {
      if (!item) continue;
      await ClashManager._restoreItemMods(item);
      for (const eq of ClashManager._getEquippedItems(item.parent ?? null)) {
        await ClashManager._restoreItemMods(eq);
      }
      if (item.parent) actors.add(item.parent);
    }
    // 骰子数值还原完，顺带处理临时技能转换的还原。
    // 放在这里 = [攻击后] 已经派发完，临时形态该做的事都做完了。
    // 先「使用一次后还原」——这次真正投出去的就是 items 里的这几张；
    // 再「本次结算后还原」，把这次结算里刚换上、并不打算留到下次的那些收回。
    for (const item of items) {
      if (!item?.parent) continue;
      await ClashManager._revertTempSkillConvertsOnUse(item.parent, item.id);
    }
    for (const actor of actors) {
      await ClashManager._revertTempSkillConverts(actor, "afterClash");
    }
  }

  /* ─── 临时技能转换的还原登记 ─────────────────────────────────────────────
   * 【相关技能转换】默认是永久的，还原要靠目标技能自己再写一条转换回去。
   * 但那条"转回去"挂在**目标技能**上，它分不清自己是被哪条路径换上来的——
   * 永久转换和临时转换共用同一个强化形态时，任何一次使用都会把两边一起还原。
   * 所以还原改成挂在**转换这一侧**：谁临时换的，谁负责到点换回去。
   * 记录写在角色 flag 上（跨 action 持久化），栈式：后进先出地还原。
   * ──────────────────────────────────────────────────────────────────── */
  static TEMP_CONVERT_FLAG = "tempSkillConverts";

  static async _pushTempSkillConvert(actor, fromId, toId, until, slot = null) {
    if (!actor || !fromId || !toId) return;
    const list = foundry.utils.deepClone(
      actor.getFlag?.("limbusCompany_FVTT", ClashManager.TEMP_CONVERT_FLAG) ?? []);
    list.push({ from: fromId, to: toId, until, slot });
    await ClashManager._safeDocUpdate(actor,
      { [`flags.limbusCompany_FVTT.${ClashManager.TEMP_CONVERT_FLAG}`]: list });
  }

  /**
   * 按记录把**一个**槽位还原回去。
   * 绝不使用 replaceSkillSlot(rec.to, rec.from)——那会把所有装着 rec.to 的槽位
   * 一起改掉：基础槽和守备槽同时转成同一个强化形态时，用掉守备的那次会把
   * 基础技能格也写成守备技能。老数据没有 slot，就在还原当下定位一个装着
   * rec.to 的槽位，只动那一格。
   */
  static async _applyTempConvertRevert(actor, rec) {
    const slot = rec?.slot?.kind ? rec.slot : (actor.findSkillSlot?.(rec?.to) ?? null);
    if (!slot?.kind) return false;
    return actor.setSkillSlot?.(slot, rec.from);
  }

  /**
   * 还原到期的临时技能转换。
   * @param {Actor}  actor
   * @param {string} until  "afterClash" / "endOfTurn"；传 "all" 还原全部（长休、脱战等）
   */
  static async _revertTempSkillConverts(actor, until) {
    if (!actor) return;
    const list = actor.getFlag?.("limbusCompany_FVTT", ClashManager.TEMP_CONVERT_FLAG) ?? [];
    if (!list.length) return;
    const due  = [];
    const keep = [];
    for (const rec of list) {
      (until === "all" || rec?.until === until ? due : keep).push(rec);
    }
    if (!due.length) return;
    // 后进先出：多层临时转换时按相反顺序剥回去，中间状态才不会错位
    for (const rec of [...due].reverse()) await ClashManager._applyTempConvertRevert(actor, rec);
    await ClashManager._safeDocUpdate(actor,
      { [`flags.limbusCompany_FVTT.${ClashManager.TEMP_CONVERT_FLAG}`]: keep });
  }

  /**
   * 「使用一次后还原」：转换出来的形态被真正用掉一次（作为攻方或守方的骰参与了
   * 一次结算）之后还原。
   *
   * 关键点：**所有指向同一个形态的记录一起还原**。基础技能槽和守备技能槽都被换成
   * 了同一张强化技能时，它整体只是"一次"资源——任一边用掉，另一边也跟着还原回去，
   * 而不是各留各的。按槽位记账，所以两个槽各自回到各自原来的技能。
   *
   * @param {Actor}  actor
   * @param {string} usedItemId  本次结算里真正投出去的那张技能的 id
   */
  static async _revertTempSkillConvertsOnUse(actor, usedItemId) {
    if (!actor || !usedItemId) return;
    const list = actor.getFlag?.("limbusCompany_FVTT", ClashManager.TEMP_CONVERT_FLAG) ?? [];
    if (!list.length) return;
    const due  = list.filter(r => r?.until === "afterUse" && r?.to === usedItemId);
    if (!due.length) return;
    const keep = list.filter(r => !due.includes(r));
    for (const rec of [...due].reverse()) await ClashManager._applyTempConvertRevert(actor, rec);
    await ClashManager._safeDocUpdate(actor,
      { [`flags.limbusCompany_FVTT.${ClashManager.TEMP_CONVERT_FLAG}`]: keep });
  }

  /* ─── EGO 罪孽抗性修改 ────────────────────────────────────────────────── */

  /**
   * EGO 的两种形态：消耗理智的【觉醒】、陷入恐慌的【侵蚀】。
   * 罪孽消耗与罪孽抗性两形态共用；类型 / 骰数 / 攻击容量 / 理智消耗 / 描述 /
   * 激活效果各自独立，由 SkillData.prepareDerivedData 按持有者是否恐慌
   * 直接投影到 item.system 上，因此这里读 sys.* 拿到的已经是当前形态的值。
   *
   * @returns {boolean} 该 EGO 是否配置了侵蚀形态数据
   */
  static _hasCorrodeForm(sys = {}) {
    return !!sys.corrode?.initialized;
  }

  static async _applyEgoResistanceChanges(actor, item) {
    const adj = item.system?.egoResistanceAdj;
    if (!adj?.length) return;
    const VALID = CONFIG.LIMBUSCOMPANY?.RESISTANCE_VALUES ?? ["x0.5","x1.0","x2.0","x2.5","x3.0"];
    const update = {};
    for (const { sinType, multiplier } of adj) {
      if (!sinType || !VALID.includes(multiplier)) continue;
      update[`system.egoResistances.${sinType}`] = multiplier;
    }
    if (Object.keys(update).length) await ClashManager._safeDocUpdate(actor, update);
  }

  /* ─── 整局重掷（仅 GM，剧情关卡放水用）───────────────────────────────── */

  /**
   * 把这一场对抗从头再打一遍：双方重新骰掷，完整流程再走一次。
   *
   * ⚠️ 这是**重打**，不是撤销。上一次已经发生的事不会回滚——加出去的 BUFF、
   * 扣掉的资源、已经引爆的震颤都还在，重打一遍还会再来一次。回滚做不干净
   * （很多效果不可逆），所以这里选择诚实地重打，由 GM 自行裁定要不要手动收拾。
   * 也因此它只给 GM：玩家能随意重摇自己不满意的结果，规则就没意义了。
   */
  static async redoClash(redoData) {
    if (!game.user?.isGM) {
      ui.notifications?.warn("只有 GM 可以重新骰掷。");
      return;
    }
    if (!redoData?.initFlags) return;

    const { defActorId, defItemId, defFormula, initFlags } = redoData;
    const defActor = game.actors.get(defActorId ?? "");
    const defItem  = defActor?.items?.get(defItemId ?? "");
    if (!defActor || !defItem) {
      ui.notifications?.warn("找不到防守方或其技能，无法重新骰掷。");
      return;
    }

    // 攻击方：按原公式重骰，写回 initFlags.rollTotal
    const atkFormula = initFlags.formula ?? initFlags.diceFormula ?? "";
    const flags2 = foundry.utils.deepClone(initFlags);
    if (atkFormula) {
      const atkRoll = await new Roll(atkFormula).evaluate();
      flags2.rollTotal = atkRoll.total;
    }

    // 防守方：按原公式重骰
    const defRoll = await new Roll(defFormula || "1d4").evaluate();

    await ClashManager._sendResponseAndResolve(
      defActor, defItem, defRoll, defFormula, initFlags.msgId ?? "", flags2, -1);
  }

  /* ─── 阶段六：直接承受（跳过对抗，玩家B点聊天框承受） ────────────────── */

  static async handleDirectTake(initFlags) {
    const selActor =
      game.user.character ??
      canvas.tokens?.controlled?.[0]?.actor ??
      null;

    if (!selActor) {
      ui.notifications.warn("请先选中承受伤害的角色 Token");
      return;
    }

    // 发起方不能承受自己发起的攻击
    if (selActor.id === initFlags.attackerId) {
      ui.notifications.warn("发起对抗的角色不能承受自己的攻击，请由目标玩家操作");
      return;
    }

    // 指定目标：发起时若拖拽到某个 token 上，则只有该角色能承受
    if (initFlags.targetActorId && selActor.id !== initFlags.targetActorId) {
      const tgtName = game.actors.get(initFlags.targetActorId)?.name ?? "指定目标";
      ui.notifications.warn(`本次对抗已指定目标【${tgtName}】，其他角色无法承受`);
      return;
    }

    const atkActor  = game.actors.get(initFlags.attackerId);
    const defActor  = selActor;
    ClashVFX.broadcastFacing(TokenActions.tokenOf(atkActor), TokenActions.tokenOf(defActor));
    // 单方面攻击只显示攻击者技能，结算时再显示实际伤害。
    let totalFxId;
    if (initFlags.rollData) {
      const takeRoll  = Roll.fromJSON(JSON.stringify(initFlags.rollData));
      const takeBase  = initFlags.baseFormula ?? initFlags.formula ?? "";
      const takeBonus = parseInt(String(initFlags.formula ?? "").slice(takeBase.length)) || 0;
      totalFxId = await ClashTotalFX.playSolo({
        panel: skillPanel(TokenActions.tokenOf(atkActor), atkActor?.items?.get(initFlags.itemId), takeBase, initFlags),
        side:  "atk",
        coins: atkActor?.system?.ap?.value ?? 0,
        parts: ClashManager._buildTotalParts({
          roll: takeRoll, actor: atkActor, opponent: selActor,
          rollTotal: initFlags.rollTotal ?? 0, bonus: takeBonus,
          baseFormula: takeBase, category: initFlags.category ?? "",
          sinType: initFlags.sinType ?? "",
          isDefender: false, includeClashPower: false,
        }),
        startDice: () => ClashManager._showDiceEach([{ roll: takeRoll, actor: atkActor }]),
      });
    }
    const rollTotal = initFlags.rollTotal ?? 0;
    const category  = initFlags.category ?? "";
    const sinType   = initFlags.sinType  ?? "";
    const PHYS_CATS = ["slash", "blunt", "pierce"];
    const SIN_TYPES = ["wrath","lust","sloth","gluttony","gloom","pride","envy"];
    const PHYS_LABELS = { slash: "斩击", blunt: "打击", pierce: "突刺" };
    const SIN_LABELS  = { wrath:"暴怒", lust:"色欲", sloth:"怠惰",
                          gluttony:"暴食", gloom:"忧郁", pride:"傲慢", envy:"嫉妒" };

    const gs = (actor, type) => ClashManager._getBuffVal(actor, type).stacks;
    const gi = (actor, type) => ClashManager._getBuffVal(actor, type).intensity;

    // 优先使用 base actor（确保角色卡与 linked tokens 同步）
    const baseActor = game.actors.get(selActor.id) ?? selActor;

    // ── Activity 触发（承受路径）—— 必须在伤害计算之前，公式可能被修改 ─────
    const atkItem2  = atkActor?.items?.get(initFlags.itemId)
      ?? (initFlags.itemUuid ? await fromUuid(initFlags.itemUuid).catch(() => null) : null)
      ?? null;
    const _fc2      = {};
    const _actMsgs2 = [];
    const coveredForActor = initFlags.coveredForId ? (game.actors.get(initFlags.coveredForId) ?? null) : null;
    // 同上：开场清一次上一场的残留，并抄快照
    await ClashManager._restoreItemModsOnly(atkItem2);
    const _statSnap2 = ClashManager.snapItemStats(atkItem2);

    ClashManager._beginTakeAgg();
    ClashManager._beginSkillLaunchQueue();
    ClashManager._beginExtraDmgQueue();
    ClashManager._beginPanicAgg();
    // 单方面攻击同样是攻击动作，攻击方的【流血】要发作（守方没出手，不发作）
    ClashManager._beginBleedBuf();
    const _takeEffectRows2 = [];
    const atkCtx2 = { atkActor, defActor: baseActor, owner: atkActor, other: baseActor, coveredForActor, _fireCounts: _fc2, _actMsgs: _actMsgs2, _currentItemId: atkItem2?.id ?? "" };
    const defCtx2 = { atkActor, defActor: baseActor, owner: baseActor, other: atkActor, coveredForActor, _fireCounts: _fc2, _actMsgs: _actMsgs2, _currentItemId: "" };

    // 记录触发前原始公式，用于检测变化后重投
    const atkBaseFormulaOrig2 = initFlags.baseFormula ?? initFlags.formula;

    // [攻击前] [攻击时]
    await ClashManager._applyActivitiesAndEquip(atkItem2, "攻击前", atkCtx2);
    await ClashManager._applyActivitiesAndEquip(atkItem2, "攻击时", atkCtx2);
    await ClashManager._dispatchOnAttack(atkActor, atkItem2, atkCtx2);
    await ClashManager._processBleed(atkActor);

    // [攻击时] 可能修改骰子公式（diceAdj/diceFacesAdj/baseValue），检测并重投
    let finalRollTotal = rollTotal;
    {
      const newAtkBase = atkItem2?.system?.diceFormula ?? atkBaseFormulaOrig2;
      if (newAtkBase !== atkBaseFormulaOrig2) {
        const bonusPart  = (initFlags.formula ?? "").slice(atkBaseFormulaOrig2.length);
        const newAtkFull = newAtkBase + bonusPart;
        const rerollAtk  = new Roll(newAtkFull);
        await rerollAtk.evaluate();
        ClashManager.applyDiceRollMods(atkActor, rerollAtk, { item: atkItem2, isDefense: false });
        finalRollTotal = rerollAtk.total;
        // 重投同样走单条 TOTAL 演出，带【公式重投】标记
        totalFxId = await ClashTotalFX.playSolo({
          panel: skillPanel(TokenActions.tokenOf(atkActor), atkItem2, newAtkBase, initFlags),
          side:   "atk",
          reroll: true,
          coins:  atkActor?.system?.ap?.value ?? 0,
          parts:  ClashManager._buildTotalParts({
            roll: rerollAtk, actor: atkActor, opponent: baseActor,
            rollTotal: rerollAtk.total, bonus: parseInt(bonusPart) || 0,
            baseFormula: newAtkBase, category: initFlags.category ?? "",
            sinType: initFlags.sinType ?? "",
            isDefender: false, includeClashPower: false,
          }),
          startDice: () => ClashManager._showDiceEach([{ roll: rerollAtk, actor: atkActor }]),
        });
        _actMsgs2.push({
          trigger:  "公式重投",
          itemName: atkItem2?.name ?? "攻击方",
          msgs:     [`公式变化（${atkBaseFormulaOrig2} → ${newAtkBase}），重新投骰：${rerollAtk.result} = <b>${rerollAtk.total}</b>`],
        });
      }
    }

    const noDamage = !!atkCtx2.noDamage;
    if (!noDamage) await ClashManager._applyActivitiesAndEquip(atkItem2, "命中时", atkCtx2);

    // 【呼吸法】暴击：本体就是 [命中时] 的判定，[暴击命中时] 是它的衍生。
    // 判定必须在伤害计算之前——暴击倍率要和拼点路径一样参与最终伤害。
    let critMult2 = 1.0;
    const breatheBuff2 = !noDamage && atkActor ? ClashManager._getBuff(atkActor, "breathing") : null;
    if (breatheBuff2 && (breatheBuff2.stacks ?? 0) > 0
        && Math.random() < (breatheBuff2.intensity ?? 1) * 0.05) {
      critMult2 = 1.5;
      await ClashManager._reduceBuffStacks(atkActor, "breathing");
      await ClashManager._applyActivitiesAndEquip(atkItem2, "暴击命中时", atkCtx2);
      _actMsgs2.push({
        trigger: "暴击命中时", itemName: "呼吸法",
        msgs: ["【呼吸法】暴击：伤害 ×1.5，消耗 1 层"],
      });
    }

    // ── 攻击方 BUFF 修正（承受不拼点，拼点威力↑↓不计入）──────────────────
    const strong  = atkActor ? gs(atkActor, "strong") : 0;
    const weak    = atkActor ? gs(atkActor, "weak")   : 0;
    const atkDiceMod = strong - weak
      + ClashManager._condPowerMod(atkActor, {
          category: atkItem2?.system?.category ?? initFlags.category ?? "",
          sinType:  atkItem2?.system?.sinType  ?? initFlags.sinType  ?? "" });

    // ── 等级差加值（防御等级 > 攻击等级时无加成）──────────────────────────
    const atkLv   = atkActor ? ClashManager._effAtkLv(atkActor) : 0;
    const defLv   = ClashManager._effDefLv(defActor);
    const lvBonus = Math.floor(Math.max(0, atkLv - defLv) / 3);

    // ── 有效骰数（使用重投后的 finalRollTotal）─────────────────────────────
    const effectiveAtk = finalRollTotal + atkDiceMod + lvBonus;

    // ── 守护（层数）/ 易损（层数） ──────────────────────────────────────
    const guard   = gs(defActor, "guard");
    const fragile = gs(defActor, "fragile");
    // 计算顺序与拼点路径一致：有效骰数 → 暴击倍率 → +易损-守护 → ×抗性
    const critAtk     = Math.round(effectiveAtk * critMult2);
    const adjustedAtk = Math.max(0, critAtk + fragile - guard);

    // ── 物理抗性 & 罪孽抗性 ────────────────────────────────────────────
    const effRes    = ClashManager._getEffectiveResistances(defActor);
    const physResStr = PHYS_CATS.includes(category) ? (effRes[category] ?? "x1.0") : "x1.0";
    const sinResStr  = SIN_TYPES.includes(sinType)
      ? (defActor.system?.egoResistances?.[sinType] ?? "x1.0") : "x1.0";
    const physMult = ClashManager._parseResistance(physResStr);
    const sinMult  = ClashManager._parseResistance(sinResStr);

    // ── 最终伤害 ──────────────────────────────────────────────────────────
    const finalDamage = noDamage ? 0 : Math.max(0, Math.round(adjustedAtk * physMult * sinMult));

    // ── 逐步结算说明 ──────────────────────────────────────────────────────
    const calcNotes = [];
    let step = finalRollTotal;

    calcNotes.push(`骰点结果：${step}`);

    if (atkDiceMod !== 0) {
      const parts = [];
      if (strong > 0) parts.push(`强壮+${strong}`);
      if (weak   > 0) parts.push(`虚弱-${weak}`);
      step += atkDiceMod;
      calcNotes.push(`攻击方BUFF（${parts.join("，")}）→ 有效骰数 ${step}`);
    }

    if (lvBonus > 0) {
      step += lvBonus;
      calcNotes.push(`等级差加值（攻Lv${atkLv} vs 防Lv${defLv}，差${atkLv - defLv}，+${lvBonus}）→ ${step}`);
    } else if (defLv > atkLv) {
      calcNotes.push(`等级差：防御等级${defLv} > 攻击等级${atkLv}，无加成`);
    }

    if (critMult2 !== 1.0) {
      const prev = step;
      step = critAtk;
      calcNotes.push(`【呼吸法】暴击 ×1.5：${prev} → ${step}`);
    }

    if (noDamage) {
      calcNotes.push("本骰不造成伤害，跳过命中");
    } else {
      if (fragile > 0 || guard > 0) {
        const prev = step;
        step = adjustedAtk;
        const parts = [];
        if (fragile > 0) parts.push(`易损+${fragile}`);
        if (guard   > 0) parts.push(`守护-${guard}`);
        calcNotes.push(`${parts.join("，")}：${prev} → ${step}`);
      }

      if (physMult !== 1.0 || sinMult !== 1.0) {
        const resParts = [];
        if (physMult !== 1.0) resParts.push(`${PHYS_LABELS[category] ?? category}抗性${physResStr}`);
        if (sinMult  !== 1.0) resParts.push(`${SIN_LABELS[sinType]  ?? sinType}罪孽抗性${sinResStr}`);
        calcNotes.push(`${resParts.join(" × ")}：${step} → ${finalDamage}`);
      }

      // [受到伤害时]：承受方受伤（技能 + 装备格物品 + BUFF 的 onTakeDamage）
      await ClashManager._dispatchTakeDamage(atkItem2, baseActor, atkActor, defCtx2, _takeEffectRows2);

      // 单方面攻击（承受）：不拼点，只把对方打退一次，攻击方不追击
      await ClashTotalFX.damage({ atk: finalDamage }, totalFxId);
      await ClashManager._strikeVfx(atkActor, baseActor, atkItem2);
      await ClashKnockback.repel({
        winner: atkActor, loser: baseActor, winScore: step, chase: false,
        onWallHit: (a) => ClashManager._wallSeismicBlast(a, { attacker: atkActor, bucket: _actMsgs2 }),
      });
    }

    // 攻击容量得在还原临时改动**之前**取——[攻击前] 的 weightAdj 写在 item 上，
    // _restoreAllItemMods 一跑就被还原了，再读就永远是宣言时的旧值，
    // 容量扩散会因此判不出来（与 resolveClash 里的 effectiveInitFlags 同理）。
    const atkWeightCur2 = atkItem2?.system?.weight ?? initFlags.weight ?? 1;

    // [攻击后]：必须在建卡之前跑完，详细信息才收得全（与拼点对抗卡同理）
    await ClashManager._applyActivitiesAndEquip(atkItem2, "攻击后", atkCtx2);
    await ClashManager._restoreAllItemMods(atkItem2);
    await ClashManager.restoreItemSnaps(_statSnap2);

    // 单方面攻击卡：与拼点对抗卡同一套流程——先把结果摆出来，
    // 扣血、破裂/沉沦/震颤引爆等等都等【结算结果】按下去才发生。
    ClashManager._armReactionCheck({ lastSkillUuid: atkItem2?.uuid ?? null, attacker: atkActor, defender: defActor });
    await ClashManager._sendDirectTakeMsg({
      actMsgs: _actMsgs2, takeEffects: _takeEffectRows2,
      scoreRows: { atkLv, defLv, roll: finalRollTotal, lvBonus, mod: atkDiceMod },
      atkActor, defActor: baseActor, item: atkItem2,
      finalDamage, calcNotes, noDamage,
      initFlags: { ...initFlags, weight: atkWeightCur2 },
      weightSpread: !noDamage && atkWeightCur2 >= 2 ? {
        attackerId: atkActor?.id     ?? "",
        rollTotal:  initFlags.rollTotal ?? 0,
        category:   initFlags.category  ?? "",
        sinType:    initFlags.sinType   ?? "",
        weight:     atkWeightCur2,
        itemId:     initFlags.itemId    ?? "",
        itemName:   initFlags.itemName  ?? "",
        itemImg:    initFlags.itemImg   ?? "",
      } : null,
    });

    // 结算过程中的零散承受排在【单方面攻击】之后
    await ClashManager._flushExtraDmg();
    await ClashManager._flushTakeAgg();
    await ClashManager._flushPanicAgg();
    await ClashManager._flushSkillLaunches();
    await ClashManager._flushReactionCheck();
  }

  /**
   * 单方面攻击的骰掷结果表。
   * 只有一方出手，所以除了「等级」（左攻击等级 / 右防御等级）之外都是单值。
   * 不列「总和」——总和就是下面那个大大的结算数字，重复一次没意义。
   */
  static _buildSoloScoreTable({ atkLv, defLv, roll, lvBonus, mod }) {
    const sign = (v) => {
      const n = Number(v) || 0;
      if (n > 0) return `<span style="color:#7FB6D6;">+${n}</span>`;
      if (n < 0) return `<span style="color:#E84444;">${n}</span>`;
      return `<span style="color:#6A5A48;">0</span>`;
    };
    const row = (label, left, right = "") => `
      <div style="display:grid;grid-template-columns:1fr auto 1fr;align-items:baseline;
                  gap:10px;padding:2px 0;">
        <div style="text-align:right;font-variant-numeric:tabular-nums;">${left}</div>
        <div style="color:#9A8462;font-size:.72rem;min-width:34px;text-align:center;">${label}</div>
        <div style="text-align:left;font-variant-numeric:tabular-nums;">${right}</div>
      </div>`;

    return `
      <div style="margin:6px 0;font-size:.86rem;">
        ${row("等级", `<span style="color:#E8C9A2;">${atkLv}</span>`,
                      `<span style="color:#E8C9A2;">${defLv}</span>`)}
        ${row("骰掷", `<span style="color:#E8C9A2;">${roll}</span>`)}
        ${row("等差", sign(lvBonus))}
        ${row("加成", sign(mod))}
      </div>`;
  }

  // 单方面攻击、反击共用。没有主伤害时，独立的追加伤害仍需结算。
  // 没有按钮时当场结算流血，其他队列由调用方在发卡后照常清空。
  static async _directSettlement(noDamage) {
    const extraDmg = ClashManager._takeExtraDmg();
    const noTake = noDamage && !extraDmg;
    const bleed = ClashManager._takeBleedBuf();
    if (noTake) await ClashManager.settleBleedNow(bleed);
    return {
      noTake,
      flags: {
        extraDmg,
        bleedMsgs: noTake ? [] : bleed,
        reactionCheck: noTake ? null : ClashManager._takeReactionCheck(),
        skillLaunches: noTake ? null : ClashManager._takeSkillLaunches(),
      },
    };
  }

  /**
   * 单方面攻击卡：在【发起对抗】阶段直接点【承受】走的就是这条路。
   * 结构与拼点对抗卡一致，只是没有对手那一侧，也没有胜负——
   * 头像标题 → 技能 → 结算数字 → 详细信息 → 结算结果 / 重新骰掷。
   */
  static async _sendDirectTakeMsg({ atkActor, defActor, item, finalDamage, noDamage = false,
                                    calcNotes = [], initFlags = {}, weightSpread = null,
                                    actMsgs = [], takeEffects = [], scoreRows = null }) {
    const isGM = game.user?.isGM ?? false;
    const settlement = await ClashManager._directSettlement(noDamage);
    const img  = item?.img ?? initFlags.itemImg ?? "";
    const name = item?.name ?? initFlags.itemName ?? "技能";
    const sys  = item?.system ?? {};
    const meta = [ClashManager._catLabel(sys.category), sys.diceFormula]
      .filter(Boolean).join(" · ");

    const content = `
      <div class="limbus-clash-card" data-clash-type="direct-take">
        ${ClashManager._chatHeader(atkActor ?? { img: "", name: "?" }, "单方面攻击")}
        ${ClashManager._goldDivider()}

        <div style="display:flex;align-items:center;gap:10px;">
          <img src="${img}" style="width:50px;height:50px;object-fit:cover;flex-shrink:0;" alt="">
          <div style="min-width:0;">
            <div style="font-size:13px;color:#E8C9A2;">${defActor?.name ?? "?"}</div>
            <div style="font-size:12px;color:#9A8462;">${name}${meta ? `　<span style="color:#EBBD68;">${meta}</span>` : ""}</div>
          </div>
        </div>

        ${ClashManager._goldDivider()}
        ${scoreRows ? ClashManager._buildSoloScoreTable(scoreRows) : ""}
        <div style="text-align:center;margin:8px 0;">
          <div style="font-size:14px;color:#C9A84C;margin-bottom:6px;">结算</div>
          <div style="font-size:2rem;font-weight:bold;color:#B84444;">${finalDamage}</div>
        </div>

        ${ClashManager._goldDivider()}
        ${ClashManager._buildDetailsFold(actMsgs)}
        ${calcNotes.length ? `
        <div style="font-size:.8rem;color:#9A8462;line-height:1.7;margin:4px 0 8px;">
          ${calcNotes.map(n => `<div>${n}</div>`).join("")}
        </div>` : ""}

        ${ClashManager._goldDivider()}
        <div class="lc-btn-row" style="display:flex;gap:8px;align-items:stretch;">
          ${settlement.noTake ? '<span>本骰不造成伤害</span>' : `<button class="clash-btn-settle lc-btn primary"
                  data-target-actor-id="${defActor?.id ?? ""}"
                  data-damage="${finalDamage}"
                  style="flex:1;height:30px;padding:0 14px;background:#5F3E22;color:#E8C9A2;
                         border:1px solid #C9A84C;border-radius:2px;cursor:pointer;font-size:.85rem;">
            结算结果
          </button>`}
          ${isGM ? `<button class="clash-btn-redo lc-btn dim"
                    style="height:30px;padding:0 14px;background:#241B12;color:#9A8462;
                           border:1px solid #5A3A1A;border-radius:2px;cursor:pointer;font-size:.85rem;">重新骰掷</button>` : ""}
        </div>
      </div>`;

    return await ClashManager._safeChatCreate({
      speaker: ChatMessage.getSpeaker({ actor: atkActor }),
      content,
      flags: {
        limbusCompany_FVTT: {
          type:          "clash-resolve",   // 复用拼点对抗卡的按钮处理器
          targetActorId: defActor?.id ?? "",
          attackerId:    atkActor?.id ?? "",
          damage:        finalDamage,
          takeEffects,
          weightSpread,
          ...settlement.flags,
          directRedo:    { initFlags },
        },
      },
    });
  }

  /**
   * 单方面攻击的整局重掷（仅 GM）。攻击方按原公式重骰一次，再走一遍承受流程。
   * 与 redoClash 一样是**重打不是撤销**，已发生的效果不回滚。
   */
  static async redoDirectTake(directRedo) {
    if (!game.user?.isGM) {
      ui.notifications?.warn("只有 GM 可以重新骰掷。");
      return;
    }
    const initFlags = directRedo?.initFlags;
    if (!initFlags) return;

    const flags2  = foundry.utils.deepClone(initFlags);
    const formula = initFlags.formula ?? "";
    if (formula) {
      const roll = await new Roll(formula).evaluate();
      flags2.rollTotal = roll.total;
      flags2.rollData  = (typeof roll.toJSON === "function") ? roll.toJSON() : null;
    }
    await ClashManager.handleDirectTake(flags2);
  }

  /* ─── 容量扩散承受 ──────────────────────────────────────────────────────── */

  /** 构建容量扩散卡 HTML（remainingUses / hits 变化时复用于更新消息内容）。 */
  static _buildWeightSpreadContent(flags, remainingUses, atkActor) {
    const actor       = atkActor ?? game.actors.get(flags.attackerId);
    const btnDisabled = remainingUses <= 0 || !!flags.running;
    const btnStyle    = btnDisabled
      ? "background:#2A2521;color:#6A5A48;border:1px solid #3A3227;cursor:not-allowed;"
      : "background:#5F3E22;color:#E8C9A2;border:1px solid #C9A84C;cursor:pointer;";
    const btnLabel    = flags.running ? "扩散中…" : remainingUses <= 0 ? "（已用尽）" : `结算结果（×${remainingUses}）`;

    // 容量方块：拼点那一击本身占 1 点
    const cap  = flags.weight ?? 1;
    const used = cap - 1 - remainingUses;
    const sqs  = Array.from({ length: cap }, (_, i) => {
      const spent = i <= used;
      return `<span style="display:inline-block;width:9px;height:9px;transform:rotate(45deg);
        margin-right:4px;border:1px solid ${spent ? "#443A2A" : "#6B5822"};
        background:${spent ? "#2A2521" : "#C9A84C"};"></span>`;
    }).join("");

    const modeLabel = flags.spreadMode === "spray" ? "广域乱射" : "链式扩散";
    const ft        = ((flags.spreadRange ?? 1) * 5 + 2.5).toFixed(1);
    const indisLabel = flags.indiscriminate
      ? `<span style="font-size:.62rem;color:#B84444;margin-left:6px;font-weight:bold;">无差别攻击</span>`
      : "";
    const modeLine  = cap >= 2
      ? `<span style="font-size:.62rem;color:#C9A84C;margin-left:6px;">${modeLabel} · ${ft}ft</span>${indisLabel}`
      : indisLabel;

    // 战果：每个目标一个 40px 缩小版结算块（与承受结算卡同构，小一档）
    const hits  = flags.hits ?? [];
    const total = hits.reduce((a2, h) => a2 + (h.dmg ?? 0), 0);
    const log = hits.length
      ? hits.map(h => {
          const tgt = game.actors.get(h.actorId);
          return ClashManager._hpBlock({
            actor:  tgt ?? { name: h.name, img: "icons/svg/mystery-man.svg" },
            oldHp:  h.oldHp ?? 0, newHp: h.newHp ?? 0, maxHp: h.maxHp ?? 1,
            triggers: [
              ...(h.note ? [{ k: "命中", v: h.note }] : []),
              ...(h.trg ?? []),
            ],
            sm: true,
          });
        }).join("")
      : `<div style="color:#5B4F40;font-size:.7rem;font-style:italic;padding:2px 0;">尚无战果</div>`;

    return `
      <div class="limbus-clash-card" data-clash-type="weight-spread">
        ${ClashManager._chatHeader(actor, "容量扩散")}
        ${ClashManager._goldDivider()}
        <div class="lc-spread-meta">
          <span class="sk">【${flags.itemName ?? "技能"}】</span>容量扩散
          <span class="mode">　${modeLabel} · <span class="ft">${ft}ft</span></span>${indisLabel}
        </div>
        <div style="margin:4px 0 0;">
          <span style="font-size:.62rem;color:#9A8462;margin-right:4px;">攻击容量</span>${sqs}
        </div>
        ${ClashManager._goldDivider()}
        ${log}
        ${hits.length ? `<div style="border-top:1px solid #3A3227;margin-top:6px;padding-top:3px;
            font-size:.68rem;color:#9A8462;">合计
            <span style="color:#B84444;font-weight:bold;">${total}</span> · 命中 ${hits.length} 次</div>` : ""}
        <div style="height:30px;"></div>
        ${ClashManager._buildDetailsFold(flags.actMsgs ?? [])}
        ${ClashManager._goldDivider()}
        <div class="lc-btn-row" style="display:flex;gap:8px;align-items:stretch;">
          <button class="clash-btn-weight-take"
                  style="flex:1;height:30px;padding:0 14px;${btnStyle}font-size:.85rem;border-radius:2px;"
                  ${btnDisabled ? "disabled" : ""}>
            ${btnLabel}
          </button>
        </div>
        <div style="font-size:.62rem;color:#6A5A48;margin-top:4px;">
          ${cap >= 2
            ? (flags.spreadMode === "spray" ? "范围内随机抽取，可能重复命中" : "范围内逐个打过去，不重复")
            : "点击自动结算这一次扩散"}
        </div>
      </div>`;
  }

  /** 发送容量扩散承受聊天卡。 */
  static async _sendWeightSpreadCard(initFlags, atkActor, firstHit = null) {
    const remainingUses = (initFlags.weight ?? 1) - 1;
    const atkItem = atkActor?.items?.get(initFlags.itemId ?? "") ?? null;
    const spreadFlags = {
      type:          "clash-weight-spread",
      attackerId:    initFlags.attackerId,
      itemId:        initFlags.itemId,
      itemName:      initFlags.itemName,
      itemImg:       initFlags.itemImg,
      rollTotal:     initFlags.rollTotal,
      category:      initFlags.category,
      sinType:       initFlags.sinType,
      weight:        initFlags.weight ?? 1,
      spreadMode:    atkItem?.system?.spreadMode  ?? "chain",
      spreadRange:   atkItem?.system?.spreadRange ?? 1,
      indiscriminate: !!atkItem?.system?.indiscriminate,
      anchorId:      firstHit?.actorId ?? initFlags.firstTargetId ?? "",
      hits:          firstHit ? [firstHit] : [],
      remainingUses,
    };
    await ClashManager._safeChatCreate({
      speaker: ChatMessage.getSpeaker({ actor: atkActor }),
      content: ClashManager._buildWeightSpreadContent(spreadFlags, remainingUses, atkActor),
      flags:   { limbusCompany_FVTT: spreadFlags },
    });
  }

  /**
   * 单个扩散目标的伤害计算（与拼点伤害同一套：强壮/虚弱 → 等级差 → 易损/守护 → 抗性）
   * @returns {{ finalDamage: number, calcNotes: string[], resNote: string }}
   */
  static _spreadDamage(atkActor, defActor, { rollTotal = 0, category = "", sinType = "", critMult = 1.0 } = {}) {
    const PHYS_CATS   = ["slash", "blunt", "pierce"];
    const SIN_TYPES   = ["wrath","lust","sloth","gluttony","gloom","pride","envy"];
    const PHYS_LABELS = { slash: "斩击", blunt: "打击", pierce: "突刺" };
    const SIN_LABELS  = { wrath:"暴怒", lust:"色欲", sloth:"怠惰",
                          gluttony:"暴食", gloom:"忧郁", pride:"傲慢", envy:"嫉妒" };
    const gs = (actor, type) => ClashManager._getBuffVal(actor, type).stacks;

    const strong     = atkActor ? gs(atkActor, "strong") : 0;
    const weak       = atkActor ? gs(atkActor, "weak")   : 0;
    const atkDiceMod = strong - weak
      + ClashManager._condPowerMod(atkActor, { category, sinType });

    const atkLv   = atkActor ? ClashManager._effAtkLv(atkActor) : 0;
    const defLv   = ClashManager._effDefLv(defActor);
    const lvBonus = Math.floor(Math.max(0, atkLv - defLv) / 3);

    const effectiveAtk = rollTotal + atkDiceMod + lvBonus;
    const guard        = gs(defActor, "guard");
    const fragile      = gs(defActor, "fragile");
    // 与拼点/单方面攻击同序：有效骰数 → 暴击倍率 → +易损-守护 → ×抗性
    const critAtk      = Math.round(effectiveAtk * critMult);
    const adjustedAtk  = Math.max(0, critAtk + fragile - guard);

    const effRes     = ClashManager._getEffectiveResistances(defActor);
    const physResStr = PHYS_CATS.includes(category) ? (effRes[category] ?? "x1.0") : "x1.0";
    const sinResStr  = SIN_TYPES.includes(sinType)
      ? (defActor.system?.egoResistances?.[sinType] ?? "x1.0") : "x1.0";
    const physMult   = ClashManager._parseResistance(physResStr);
    const sinMult    = ClashManager._parseResistance(sinResStr);
    const finalDamage = Math.max(0, Math.round(adjustedAtk * physMult * sinMult));

    const calcNotes = [`骰点结果：${rollTotal}（容量扩散）`];
    let step = rollTotal;
    if (atkDiceMod !== 0) {
      step += atkDiceMod;
      const parts = [];
      if (strong > 0) parts.push(`强壮+${strong}`);
      if (weak   > 0) parts.push(`虚弱-${weak}`);
      calcNotes.push(`攻击方BUFF（${parts.join("，")}）→ 有效骰数 ${step}`);
    }
    if (lvBonus > 0) {
      step += lvBonus;
      calcNotes.push(`等级差（攻Lv${atkLv} vs 防Lv${defLv}，差${atkLv - defLv}，+${lvBonus}）→ ${step}`);
    }
    if (critMult !== 1.0) {
      const prev = step;
      step = critAtk;
      calcNotes.push(`【呼吸法】暴击 ×1.5：${prev} → ${step}`);
    }
    if (fragile > 0 || guard > 0) {
      const prev = step;
      step = adjustedAtk;
      const parts = [];
      if (fragile > 0) parts.push(`易损+${fragile}`);
      if (guard   > 0) parts.push(`守护-${guard}`);
      calcNotes.push(`${parts.join("，")}：${prev} → ${step}`);
    }
    const resParts = [];
    if (physMult !== 1.0) resParts.push(`${PHYS_LABELS[category] ?? category}抗性${physResStr}`);
    if (sinMult  !== 1.0) resParts.push(`${SIN_LABELS[sinType]  ?? sinType}罪孽抗性${sinResStr}`);
    if (resParts.length) calcNotes.push(`${resParts.join(" × ")}：${step} → ${finalDamage}`);

    return { finalDamage, calcNotes, resNote: resParts.join(" × ") };
  }

  /* ─── 容量扩散：自动连续结算 ─────────────────────────────────────────── */

  /** 攻击方 token（优先控制中的那一个） */
  static _tokenOfActor(actor) {
    if (!actor || !canvas?.ready) return null;
    return TokenActions.tokenOf(actor);
  }

  /**
   * 某个角色的敌对阵营 actor id 列表（与效果编辑器【敌对全部】同一套：
   * 走世界设定里的小队编成 squadTeam1 / squadTeam2）。
   * @returns {string[]|null} null 表示没配小队，调用方退回 token 阵营判断
   */
  static _foeIdsOf(actorId) {
    let t1 = [], t2 = [];
    try { t1 = game.settings.get("limbusCompany_FVTT", "squadTeam1") ?? []; } catch { /* 未注册 */ }
    try { t2 = game.settings.get("limbusCompany_FVTT", "squadTeam2") ?? []; } catch { /* 未注册 */ }
    if (!t1.length && !t2.length) return null;
    if (t1.includes(actorId)) return t2;
    if (t2.includes(actorId)) return t1;
    return null;
  }

  /**
   * 两个角色是不是**友方**。
   * 先按小队编成判（GM 在【小队编成】里配的那两队），没配小队才退回
   * Token 阵营——与容量扩散的敌对判定（_foeIdsOf）同一套口径，免得
   * 「谁是敌人」在两处给出不同答案。自己算自己的友方。
   */
  static _isAllyOf(a, b) {
    if (!a || !b) return false;
    if (a.id === b.id) return true;
    const foes = ClashManager._foeIdsOf(a.id);
    if (foes) return !foes.includes(b.id);
    const ta = ClashManager._tokenOfActor(a), tb = ClashManager._tokenOfActor(b);
    if (!ta || !tb) return false;          // 判不出来时不当友方：宁可照常打
    return ta.document.disposition === tb.document.disposition;
  }

  /**
   * 【二元性】指向友方：辅助结算。
   *
   * 没有骰、没有对抗、没有伤害，所以整条链路里只剩"效果"这一件事：
   * 按 [使用时] → [攻击前] → [攻击后] 依次派发，消息收进一张【辅助】卡。
   * （[攻击时] / [命中时] / [暴击命中时] 一律不派发——这一发压根没打中谁。）
   */
  static async _resolveDualitySupport(actor, item, target) {
    const _actMsgs = [];
    const ctx = {
      atkActor: actor, defActor: target,
      owner: actor, other: target,
      _fireCounts: {}, _actMsgs, _currentItemId: item?.id ?? "",
    };

    ClashManager._beginTakeAgg?.();
    for (const trigger of ["使用时", "攻击前", "攻击后"]) {
      await ClashManager._applyActivitiesAndEquip(item, trigger, ctx);
    }
    // [攻击前] 里改了骰数/面数之类的临时改动，这里一并还原——
    // 这一发不投骰，留着会污染这张卡的下一次使用
    await ClashManager._restoreAllItemMods(item);

    const fold = ClashManager._buildDetailsFold(_actMsgs, { label: "详细信息" });
    await ClashManager._safeChatCreate({
      speaker: ChatMessage.getSpeaker({ actor }),
      content: `
        <div class="limbus-clash-card" data-clash-type="support">
          ${ClashManager._chatHeader(actor, "二元性")}
          ${ClashManager._goldDivider()}
          <div style="display:flex;align-items:center;gap:10px;margin:8px 0;">
            <img src="${item.img}" style="width:44px;height:44px;object-fit:cover;border-radius:3px;" alt="">
            <div style="flex:1;">
              <div style="font-size:15px;color:#E8C9A2;font-weight:bold;">${item.name}</div>
              <div style="font-size:12px;color:#9A8462;">
                指向友方 <strong style="color:#E8C9A2;">${target?.name ?? "?"}</strong>：不造成伤害，不进行对抗
              </div>
            </div>
          </div>
          ${fold}
          ${ClashManager._goldDivider()}
        </div>`,
    });
    await ClashManager._flushTakeAgg?.();
  }

  /** 切比雪夫格距（1 格 = 5ft；半径 N → N×5+2.5 ft） */
  static _cellDist(a, b) {
    if (!sameLevel(a, b)) return Infinity;
    const gs = canvas?.grid?.size ?? 100;
    return Math.max(
      Math.round(Math.abs(a.center.x - b.center.x) / gs),
      Math.round(Math.abs(a.center.y - b.center.y) / gs),
    );
  }

  /**
   * 点击【承受】：按技能配置的扩散方式自动连续结算，直到打满攻击容量。
   *  链式扩散：以上一个受害者为中心，范围内不重复的敌人逐个打
   *  广域乱射：以拼点对手为中心，范围内随机抽（可能重复）
   * 每一发：攻击方瞬移到目标身边空位 → TOTAL 累加（无骰子动画）→ 结算伤害
   */
  static async handleWeightTake(msgId, flags) {
    let remaining = flags.remainingUses ?? 0;
    if (remaining <= 0) { ui.notifications.warn("扩散承受次数已用尽"); return; }
    if (flags.running)  return;

    const atkActor = game.actors.get(flags.attackerId);
    const atkTok   = ClashManager._tokenOfActor(atkActor);
    if (!atkTok) { ui.notifications.warn("找不到攻击方 Token，无法进行容量扩散"); return; }

    const msg  = game.messages.get(msgId);
    const mode = flags.spreadMode  ?? "chain";
    const rng  = Math.max(1, flags.spreadRange ?? 1);
    const hits = [...(flags.hits ?? [])];
    const setCard = async (extra = {}) => {
      if (!msg) return;
      const f = { ...flags, hits, remainingUses: remaining, ...extra };
      await ClashManager._safeDocUpdate(msg, {
        flags: { limbusCompany_FVTT: f },
        content: ClashManager._buildWeightSpreadContent(f, remaining, atkActor),
      });
    };
    await setCard({ running: true });

    // 镜头给攻击方 + 亮出当前累计 TOTAL
    let total = hits.reduce((a, h) => a + (h.dmg ?? 0), 0);
    ClashVFX.broadcastPan({ ...atkTok.center });
    await ClashTotalFX.spreadOpen({ label: "容量扩散", total });

    // 【无差别攻击】：敌我不分，范围内所有人（含友方）都算候选目标，只排除攻击者自己
    const indiscriminate = !!flags.indiscriminate;
    const foeIds      = indiscriminate ? null : ClashManager._foeIdsOf(atkActor?.id ?? "");
    let   started     = false;
    // 扩散全程共用一份触发计数与消息表：次数限制按整次扩散算，消息最后统一发
    const fireCounts  = {};
    const actMsgs     = [];
    const hitActorIds = new Set(hits.map(h => h.actorId));
    let anchorId = flags.anchorId || hits[0]?.actorId || "";

    while (remaining > 0) {
      const anchorTok = ClashManager._tokenOfActor(game.actors.get(anchorId)) ?? atkTok;
      const centerTok = (mode === "spray")
        ? (ClashManager._tokenOfActor(game.actors.get(flags.hits?.[0]?.actorId ?? anchorId)) ?? anchorTok)
        : anchorTok;

      const cands = (canvas.tokens?.placeables ?? []).filter(t => {
        if (!t.actor || t.id === atkTok.id || t.actor.id === atkActor?.id) return false;
        if ((t.actor.system?.hp?.value ?? 0) <= 0) return false;
        // 敌对判定：优先用小队编成，没配小队才退回 token 阵营
        if (!indiscriminate) {
          if (foeIds) { if (!foeIds.includes(t.actor.id)) return false; }
          else if (t.document.disposition === atkTok.document.disposition) return false;
        }
        if (ClashManager._cellDist(centerTok, t) > rng) return false;
        if (mode === "chain" && hitActorIds.has(t.actor.id)) return false;          // 链式不重复
        return true;
      });
      if (!cands.length) {
        console.warn("[容量扩散] 范围内没有可打的目标", {
          模式: mode, 范围格数: rng, 中心: centerTok?.actor?.name,
          敌对名单: foeIds, 场上Token: (canvas.tokens?.placeables ?? []).map(t => ({
            名字: t.actor?.name, id: t.actor?.id, 格距: ClashManager._cellDist(centerTok, t),
          })),
        });
        if (!started) {
          ui.notifications.info(indiscriminate
            ? `容量扩散（无差别攻击）：范围内（${rng} 格）没有其他可打的单位`
            : foeIds
              ? `容量扩散：范围内（${rng} 格）没有其他敌对目标`
              : "容量扩散：未编成小队，改用 Token 阵营判断，范围内没有敌对目标");
        }
        break;
      }
      started = true;

      const tgtTok = (mode === "spray")
        ? cands[Math.floor(Math.random() * cands.length)]
        : cands[0];
      const tgtActor = tgtTok.actor;

      // ① 瞬移到目标身边（风线由 approach 负责）
      // 乱射：绕到目标背后，一发一发换位置；链式：正面扑上去。
      // 远程武器不挪窝——跟出手前的站位同一条规矩（见 resolveClash 的
      // weaponRangeOf 判断），否则拿枪的会一发一发瞬移到每个目标脸上。
      if (!ClashKnockback.weaponRangeOf(atkActor).ranged) {
        await ClashKnockback.approach(atkTok, tgtTok, { behind: mode === "spray" });
      }
      await new Promise(r => setTimeout(r, ClashManager.SPREAD_STEP_MS));

      // ② 伤害计算（乱射每发重投，链式沿用拼点骰点）
      let roll = flags.rollTotal ?? 0;
      if (mode === "spray") {
        const item = atkActor?.items?.get(flags.itemId ?? "");
        const fml  = item?.system?.diceFormula;
        if (fml) { const r = new Roll(fml); await r.evaluate(); roll = r.total; }
      }
      // 【呼吸法】暴击：判定必须在伤害计算之前，×1.5 才进得去
      // （[暴击命中时] 仍在下面 ④ 和 [命中时] 一起跑，触发顺序不变）
      const _breathe = ClashManager._getBuff(atkActor, "breathing");
      const _crit    = !!_breathe && (_breathe.stacks ?? 0) > 0
                    && Math.random() < (_breathe.intensity ?? 1) * 0.05;

      const { finalDamage, calcNotes, resNote } =
        ClashManager._spreadDamage(atkActor, tgtActor, {
          rollTotal: roll, category: flags.category, sinType: flags.sinType,
          critMult: _crit ? 1.5 : 1.0,
        });

      // ③ TOTAL 累加 + 目标处 +N
      ClashVFX.broadcastPlus({ ...tgtTok.center }, finalDamage);
      ClashVFX.broadcastBurst({ ...tgtTok.center });
      await ClashTotalFX.spreadTick({
        from: total, to: total + finalDamage, ms: ClashManager.SPREAD_TOTAL_MS,
        combo: `${hits.length + 1} 连击`,
      });
      total += finalDamage;

      // ④ 本骰的 [命中时] / [暴击命中时]：每一发扩散都算一次命中
      const atkItem = atkActor?.items?.get(flags.itemId ?? "") ?? null;
      if (atkItem) {
        const hitCtx = {
          atkActor, defActor: tgtActor, owner: atkActor, other: tgtActor,
          _fireCounts: fireCounts, _actMsgs: actMsgs, _currentItemId: atkItem.id,
        };
        await ClashManager._applyActivitiesAndEquip(atkItem, "命中时", hitCtx);
        // 【呼吸法】暴击已在伤害计算前判定，这里只负责消耗层数与衍生触发
        if (_crit) {
          await ClashManager._reduceBuffStacks(atkActor, "breathing");
          await ClashManager._applyActivitiesAndEquip(atkItem, "暴击命中时", hitCtx);
        }
      }

      // ⑤ 落账（静默：不发独立承受卡，结果记在扩散卡上）
      const take = await ClashManager._applyAndSendTake(tgtActor, finalDamage, {
        calcNotes, attacker: atkActor, takeLabel: "容量扩散-承受", silent: true,
        category: flags.category, sinType: flags.sinType, item: atkItem,
      });
      // 触发行：与承受结算卡同一套写法
      const trg = [];
      if (take?.ruptureDmg)      trg.push({ k: "破裂触发", v: `附加 <b>${take.ruptureDmg}</b> 点固定伤害` });
      trg.push(...ClashManager._sinkingRows(take));
      if (take?.tremorTriggered) {
        const lines = take.tremorMsgs?.length ? take.tremorMsgs : ["消耗 1 层【震颤】，混乱阈值前移"];
        for (const l of lines) trg.push({ k: "震颤引爆", v: l });
      }
      hits.push({
        actorId: tgtActor.id, name: tgtActor.name, dmg: finalDamage,
        // 血条所需：结算前后生命值与上限
        oldHp: take?.oldHp ?? 0, newHp: take?.finalHp ?? 0, maxHp: take?.maxHp ?? 1,
        trg,
        note: [mode === "spray" ? `骰 ${roll}` : "", resNote].filter(Boolean).join(" · "),
      });
      hitActorIds.add(tgtActor.id);
      if (mode === "chain") anchorId = tgtActor.id;     // 链式：锚点前移
      remaining--;
      await setCard({ running: remaining > 0 });
      await new Promise(r => setTimeout(r, 90));
    }

    ClashTotalFX.spreadClose();
    // 详细信息并入扩散卡的折叠区，不再单发一条汇总消息
    await setCard({ running: false, anchorId, actMsgs });
  }

  /** 容量扩散的节奏（ms）：瞬移到位后的停顿 / TOTAL 累加时长 */
  static SPREAD_STEP_MS  = 220;
  static SPREAD_TOTAL_MS = 200;

  /* ─── 【不可摧毁】拼点失败触发反击 ──────────────────────────────────── */

  /**
   * 若 loserItem 的 diceType 为 "unbreakable"，在拼点失败后自动对 targetActor 发起反击：
   * - 变动值（面数）固定为 1：NdF+B → 每颗骰子固定投出 1 点 → 确定值 = 骰数N + 基础值B
   * - 反击最终值 = (骰数 + 基础值) + BUFF（强壮/虚弱） × 抗性（守护/易损）
   * - 可触发 loserItem 的 [命中时] / [暴击命中时] 效果
   *
   * **只算不发**：反击原先自己发一张头卡 + 一张承受结算 + 一条详细信息汇总，
   * 三条消息挂在拼点对抗卡后面，读起来是断的。现在改为在建卡**之前**算好，
   * 把触发行与结算说明并进【拼点对抗】卡，伤害交给同一个【结算结果】一起落地；
   * [命中时]/[暴击命中时] 也直接推进主详细信息桶。
   * @returns {{targetActor:Actor, itemName:string, finalDmg:number,
   *            calcNotes:string[], breatheCrit:boolean}|null}
   */
  static async _computeUnbreakableCounter(loserItem, loserActor, targetActor, loserCtx) {
    if (loserCtx?.noDamage || !loserItem || loserItem.system?.diceType !== "unbreakable") return null;
    if (!loserActor || !targetActor) return null;

    // 解析技能公式，提取骰数（N）和基础值（B）
    // 支持格式：NdF、NdF+B、NdF-B（F=面数，被替换为1，故每骰=1点）
    const baseFormula = loserItem.system?.diceFormula ?? "1d4";
    const m = /^(\d+)[dD](\d+)\s*([+-]\s*\d+)?$/.exec(baseFormula.trim());
    let rollBase;
    let formulaDisplay;
    if (m) {
      const diceCount = parseInt(m[1]) || 1;
      const modifier  = m[3] ? parseInt(m[3].replace(/\s/g, "")) : 0;
      rollBase       = diceCount + modifier;          // 每骰面数=1 → NdF+B = N×1+B
      formulaDisplay = `${diceCount}d1+${modifier} = ${diceCount}×1${modifier >= 0 ? "+" : ""}${modifier} = ${rollBase}`;
    } else {
      // 公式无法解析时回退为纯数值求值
      const r = new Roll(baseFormula);
      await r.evaluate();
      rollBase       = r.total;
      formulaDisplay = `${baseFormula} = ${rollBase}`;
    }

    // BUFF 修正（以失败方为攻击方：强壮/虚弱）
    const gs = (actor, type) => ClashManager._getBuffVal(actor, type).stacks;
    const strong  = gs(loserActor, "strong");
    const weak    = gs(loserActor, "weak");
    const buffMod = strong - weak
      + ClashManager._condPowerMod(loserActor, {
          category:    loserItem.system?.category    ?? "",
          counterType: loserItem.system?.counterType ?? "",
          sinType:     loserItem.system?.sinType     ?? "" });
    const adjusted = rollBase + buffMod;

    // 目标（胜利方）的守护/易损 + 物理/罪孽抗性
    const cat = loserItem.system?.category ?? "";
    const sin = loserItem.system?.sinType  ?? "";
    const PHYS_CATS = new Set(["slash", "blunt", "pierce"]);
    const SIN_TYPES = new Set(["wrath","lust","sloth","gluttony","gloom","pride","envy"]);
    const effRes     = ClashManager._getEffectiveResistances(targetActor);
    const physResStr = PHYS_CATS.has(cat) ? (effRes[cat] ?? "x1.0") : "x1.0";
    const physMult   = ClashManager._parseResistance(physResStr);
    const sinResStr  = SIN_TYPES.has(sin)
      ? (targetActor.system?.egoResistances?.[sin] ?? "x1.0") : "x1.0";
    const sinMult    = ClashManager._parseResistance(sinResStr);
    // 呼吸暴击判定——必须在伤害计算之前，×1.5 才进得去
    // （原先写在 finalDmg 之后，卡上印了「暴击！」但伤害其实没放大）
    const breatheBuff = ClashManager._getBuff(loserActor, "breathing");
    let breatheCrit = false;
    if (breatheBuff && breatheBuff.stacks > 0) {
      breatheCrit = Math.random() < (breatheBuff.intensity ?? 1) * 0.05;
      if (breatheCrit) await ClashManager._reduceBuffStacks(loserActor, "breathing");
    }

    const guard   = gs(targetActor, "guard");
    const fragile = gs(targetActor, "fragile");
    const critBase     = Math.round(adjusted * (breatheCrit ? 1.5 : 1.0));
    const adjustedBase = Math.max(0, critBase + fragile - guard);
    const finalDmg     = Math.max(0, Math.round(adjustedBase * physMult * sinMult));

    // 触发 [命中时] / [暴击命中时]——本方法现在跑在建卡之前，
    // 直接推进主桶，效果就会出现在【拼点对抗】卡的「详细信息」里
    const counterCtx  = loserCtx;
    await ClashManager._applyActivitiesAndEquip(loserItem, "命中时", counterCtx);
    if (breatheCrit) await ClashManager._applyActivitiesAndEquip(loserItem, "暴击命中时", counterCtx);

    // 构建结算说明
    const calcNotes = [`【不可摧毁】反击（变动值=1）：${formulaDisplay}`];
    if (buffMod !== 0) calcNotes.push(`BUFF(强壮${strong}-虚弱${weak}=${buffMod >= 0 ? "+" : ""}${buffMod}) → ${adjusted}`);
    if (breatheCrit) calcNotes.push(`【呼吸法】暴击 ×1.5 → ${critBase}`);
    if (fragile > 0 || guard > 0) calcNotes.push(`易损(+${fragile})/守护(-${guard}) → ${adjustedBase}`);
    if (physMult !== 1.0 || sinMult !== 1.0) calcNotes.push(`抗性(${physResStr}×${sinResStr}) → ${finalDmg}`);

    return { targetActor, itemName: loserItem.name, finalDmg, calcNotes, breatheCrit };
  }

  /* ─── 阶段七：承受结算（应用伤害 + 发送聊天框） ─────────────────────── */

  static async handleApplyDamage(targetActorId, damage, takeEffects = [], attackerId = "", hit = {}) {
    // 反击卡的两份伤害独立结算。正常命中但被减免到 0 的仍走原流程。
    if (hit?.noDamage) return;
    // 优先使用 flags 记录的 base actor（更新后 linked tokens 自动同步）
    const baseActor = game.actors.get(targetActorId);
    const selToken  = canvas.tokens?.controlled?.[0];
    const selActor  = selToken?.actor;
    const actor     = baseActor ?? selActor;

    if (!actor) {
      ui.notifications.warn("找不到目标角色，请先选中 Token");
      return;
    }

    // 收集护盾吸收、onTakeDamage 等 BUFF 钩子消息——【结算结果】按钮这条路径上
    // 没有别的地方会汇总它们，不收就彻底没人报了
    const hookMsgs = [];
    // attacker 一定要传：BUFF 的 onTakeDamage 靠它认「伤害来源」，
    // 不给的话【蝶】这类「为伤害来源恢复理智」的效果会报「没有可恢复的目标」
    const attacker = attackerId ? (game.actors.get(attackerId) ?? null) : null;
    await ClashManager._applyAndSendTake(actor, damage, { hookMsgs, takeEffects, attacker, category: hit?.category, sinType: hit?.sinType });

    // 若选中的是非 linked token actor（与 base actor 为不同文档），额外同步该 token 的 HP
    if (selActor && selActor !== actor && selActor.isToken) {
      const th = selActor.system?.hp?.value ?? 0;
      await selActor.update({ "system.hp.value": Math.max(0, th - damage) });
    }
  }

  /**
   * @param {Actor}  actor
   * @param {number} damage      基础伤害（拼点/直接承受计算后的值）
   * @param {object} [opts]
   * @param {boolean} [opts.isSeismic=false]  是否为【震颤引爆】类型攻击
   */
  /* ─── 承受聚合 ───────────────────────────────────────────────────────────
   * 一次对抗里的零散承受（【本国剑术】追击、【震颤-灼热】/【震颤-崩坏】的引爆
   * 伤害、[追加伤害] 效果…）本来各发各的卡，同一个人被打三下就是三张承受结算。
   * 开启聚合后它们只记账不发卡，最后按角色合并成一张：
   * 先前生命值取第一次的、现在生命值取最后一次的，触发行按顺序累加。
   * ──────────────────────────────────────────────────────────────────── */

  /* ────────────────────────────────────────────────────────────────────
   * 【恐慌鉴定】聚合
   * 一次回合结束里，同一个人可能连着产出好几条恐慌相关消息（士气低落、
   * 1d10 鉴定的 恐惧+1/坚定+1、计数满 3 的 触发恐慌/触发坚定），多个人
   * 就是一屏。聚合后统一成一张卡：每人一行（40px 头像 + 名称 + 结果 +
   * 下一行 OOO OOO 计数），底部接【恐慌触发】【坚定触发】两个折叠。
   * ──────────────────────────────────────────────────────────────────── */

  /** @type {{rows:object[],fear:object[],resolve:object[]}|null} */
  static _panicAgg = null;

  static _beginPanicAgg() { ClashManager._panicAgg = { rows: [], fear: [], resolve: [] }; }

  /**
   * 在聚合中执行一段会产出恐慌消息的流程；可重入——已经处在聚合里就直接跑，
   * 只有最外层负责发卡。回合结束的批量鉴定与角色卡上手动拖点都走这里。
   */
  static async withPanicAgg(fn) {
    if (ClashManager._panicAgg) return fn();
    ClashManager._beginPanicAgg();
    try { return await fn(); }
    finally { await ClashManager._flushPanicAgg(); }
  }

  /**
   * 记一行恐慌鉴定结果。聚合未开启时立刻单发一张只有这一行的卡。
   * @param {Actor}  actor
   * @param {string} label    "恐惧 +1" | "坚定 +1" | "触发恐慌" | "触发坚定" | "士气低落"
   * @param {"fear"|"resolve"} kind  决定行的配色
   * @param {{fear:number,resolve:number}} counters 该行公示的计数
   * @param {string} [note]   行尾小字（如 1d10 = 6（智力 5））
   */
  static async recordPanic(actor, label, kind, counters, note = "") {
    const row = { actor, label, kind, counters, note };
    if (ClashManager._panicAgg) { ClashManager._panicAgg.rows.push(row); return; }
    await ClashManager._sendPanicCard({ rows: [row], fear: [], resolve: [] });
  }

  /** 把恐慌卡 activities 的消息收进对应折叠；聚合未开启时返回 false */
  static pushPanicActMsgs(kind, entries) {
    if (!ClashManager._panicAgg || !entries?.length) return false;
    ClashManager._panicAgg[kind === "fear" ? "fear" : "resolve"].push(...entries);
    return true;
  }

  /** 发出聚合的【恐慌鉴定】卡并关闭聚合 */
  static async _flushPanicAgg() {
    const agg = ClashManager._panicAgg;
    ClashManager._panicAgg = null;
    if (!agg?.rows.length) return;
    await ClashManager._sendPanicCard(agg);
  }

  /** OOO OOO：坚定三点（蓝）+ 恐慌三点（红），已计数的点亮 */
  static _panicDots({ fear = 0, resolve = 0 } = {}) {
    const grp = (n, cls) => `<span class="pc-dot-grp ${cls}">` + Array.from(
      { length: 3 }, (_, i) => `<span class="pc-dot${i < n ? " on" : ""}"></span>`
    ).join("") + `</span>`;
    return `<div class="pc-dots">${grp(resolve, "is-resolve")}${grp(fear, "is-fear")}</div>`;
  }

  static async _sendPanicCard({ rows, fear, resolve }) {
    const rowsHtml = rows.map((r, i) => {
      const cls = r.kind === "fear" ? "is-fear" : "is-resolve";
      return `
        ${i ? '<div class="pc-gap"></div>' : ""}
        <div class="pc-row">
          <img class="pc-avatar" src="${r.actor.img}" alt="${r.actor.name}">
          <div class="pc-main">
            <span class="pc-name">${r.actor.name}</span>
            ${r.note ? `<span class="pc-note">${r.note}</span>` : ""}
          </div>
          <span class="pc-label ${cls}">${r.label}</span>
        </div>
        ${ClashManager._panicDots(r.counters)}`;
    }).join("");

    // 折叠沿用卡片的蓝色调；某个时机没有效果消息时那一条不渲染
    const foldOpts = { color: "#5DADE2" };
    const foldFear    = ClashManager._buildDetailsFold(fear,    { label: "恐慌触发",  ...foldOpts });
    const foldResolve = ClashManager._buildDetailsFold(resolve, { label: "坚定触发",  ...foldOpts });

    await ClashManager._safeChatCreate({
      content: `
        <div class="limbus-panic-card">
          <div class="pc-title">恐慌鉴定</div>
          <div class="pc-divider"></div>
          ${rowsHtml}
          <div class="pc-divider"></div>
          ${foldFear}${foldResolve}
        </div>`,
    });
  }

  /** @type {Map<string,object>|null} */
  static _takeAgg = null;

  static _beginTakeAgg() { ClashManager._takeAgg = new Map(); }

  /** 把聚合到的承受合并成一张卡发出，并关闭聚合 */
  static async _flushTakeAgg() {
    const agg = ClashManager._takeAgg;
    ClashManager._takeAgg = null;
    if (!agg?.size) return;

    for (const rec of agg.values()) {
      if (!rec.actor) continue;
      const content = `
        <div class="limbus-clash-card limbus-take-card"
             style="background:linear-gradient(180deg,#2D0509 0%,#1A0305 100%);"
             data-clash-type="take">
          ${ClashManager._chatHeader(rec.actor, "承受结算")}
          ${ClashManager._goldDivider()}
          ${ClashManager._hpBlock({
            actor: rec.actor, oldHp: rec.oldHp, newHp: rec.newHp,
            maxHp: rec.maxHp, shield: rec.shield, triggers: rec.triggers })}
        </div>`;
      await ClashManager._safeChatCreate({
        speaker: ChatMessage.getSpeaker({ actor: rec.actor }),
        content,
        flags: { limbusCompany_FVTT: { type: "clash-take" } },
      });
    }
  }

  /** 把一次承受记进聚合表 */
  static _recordTake(actor, res, { takeLabel = "", shieldBefore = 0, hookMsgs = null, extraRows = [] } = {}) {
    const agg = ClashManager._takeAgg;
    if (!agg) return;
    const key = actor?.id ?? "";
    let rec = agg.get(key);
    if (!rec) {
      rec = { actor, oldHp: res.oldHp, newHp: res.finalHp, maxHp: res.maxHp,
              shield: shieldBefore, triggers: [] };
      agg.set(key, rec);
    } else {
      rec.newHp = res.finalHp;          // 先前取第一次、现在取最后一次
    }
    // 主伤害（takeLabel 就是默认的「承受结算」）那一行叫「承受」；
    // 其余带来源的（追加伤害·XXX、容量扩散-承受…）原样用它自己的名字
    const label = takeLabel && takeLabel !== "承受结算" ? takeLabel : "承受";
    if (res.damage > 0) rec.triggers.push({ k: label, v: `承受 <b>${res.damage}</b> 点` });
    if (res.ruptureDmg)      rec.triggers.push({ k: "破裂触发", v: `附加 <b>${res.ruptureDmg}</b> 点固定伤害` });
    rec.triggers.push(...ClashManager._sinkingRows(res));
    if (res.tremorTriggered) {
      const lines = res.tremorMsgs?.length ? res.tremorMsgs : ["消耗 1 层【震颤】，混乱阈值前移"];
      for (const l of lines) rec.triggers.push({ k: "震颤引爆", v: l });
    }
    for (const m of (hookMsgs ?? [])) rec.triggers.push({ k: "效果", v: m });
    for (const r of (extraRows ?? [])) rec.triggers.push(r);
  }

  static async _applyAndSendTake(actor, damage, { isSeismic = false, calcNotes = [], attacker = null, hookMsgs = null, takeLabel = "承受结算", category = "", sinType = "", item = null, silent = false, takeEffects = [] } = {}) {
    // 本次结算期间把 [陷入混乱时] 之类的触发收到这里，结束时并进承受卡
    const _prevAmbient = ClashManager._ambientActMsgs;
    ClashManager._ambientActMsgs = [];
    const sys   = actor.system;
    const maxHp = sys.hp?.max ?? 1;

    // ── 出手前：攻击方自定义 BUFF 的伤害修正钩子（与下方进入侧对称）──────
    // 返回 { damage?: number, note?: string } 覆盖本次打出的伤害。
    if (attacker) {
      for (const buff of foundry.utils.deepClone(attacker.system?.buffs ?? [])) {
        const handler = resolveBuffHandler(buff);
        if (typeof handler?.modifyOutgoingDamage !== "function") continue;
        const result = handler.modifyOutgoingDamage(attacker, buff, {
          damage, target: actor, category, sinType, item,
        });
        if (!result || typeof result !== "object") continue;
        if (typeof result.damage === "number") damage = Math.max(0, result.damage);
        if (result.note) calcNotes.push(result.note);
      }
    }

    // ── 受到伤害前：自定义 BUFF 伤害覆盖钩子（如【百折不挠】：伤害归零 + 生命值锁定）──
    // hpLockValue 非 null 时，本次结算跳过护盾/破裂/沉沦/震颤，HP 直接钉死为该值。
    let hpLockValue = null;
    for (const buff of foundry.utils.deepClone(actor.system?.buffs ?? [])) {
      const handler = resolveBuffHandler(buff);
      if (typeof handler?.modifyIncomingDamage !== "function") continue;
      const result = handler.modifyIncomingDamage(actor, buff, { damage, attacker, source: "clash" });
      if (result && typeof result === "object") {
        if (typeof result.damage === "number") damage = result.damage;
        if (typeof result.hpLock === "number")  hpLockValue = result.hpLock;
      }
    }

    // ── 受到伤害时 BUFF ────────────────────────────────────────────────────

    let ruptureDmg = 0, sinkingIntensity = 0, tremorTriggered = false;
    let tremorMsgs = [];
    let shieldBefore = 0;
    if (hpLockValue == null) {
      // 【护盾】：每层抵挡 1 点伤害，先于其他伤害结算，剩余伤害再穿透
      const shieldBuff = ClashManager._getBuff(actor, "shield");
      shieldBefore = shieldBuff?.stacks ?? 0;   // 供承受卡显示「50+8」的那个 +8
      if (shieldBuff && (shieldBuff.stacks ?? 0) > 0 && damage > 0) {
        const absorbed   = Math.min(shieldBuff.stacks, damage);
        const remaining  = shieldBuff.stacks - absorbed;
        damage = damage - absorbed;
        const buffs = foundry.utils.deepClone(actor.system?.buffs ?? []);
        const si = buffs.findIndex(b => b.id === shieldBuff.id);
        if (si >= 0) {
          if (remaining <= 0) buffs.splice(si, 1);
          else buffs[si] = { ...buffs[si], stacks: remaining };
          await ClashManager._safeDocUpdate(actor, { "system.buffs": buffs });
        }
        if (hookMsgs) {
          hookMsgs.push(`【护盾】吸收 <strong>${absorbed}</strong> 点伤害（剩余 <strong>${remaining}</strong> 层）`);
        }
      }

      // 【破裂】：附加强度点固定伤害，层数-1
      const ruptureBuff = ClashManager._getBuff(actor, "rupture");
      if (ruptureBuff && ruptureBuff.stacks > 0) {
        ruptureDmg = ruptureBuff.intensity ?? 0;
        await ClashManager._reduceBuffStacks(actor, "rupture");
        await ClashManager._tickFieldResources("rupture", ruptureBuff.intensity ?? 0, 1);
      }

      // 先消耗一层，主伤害落地后再结算沉沦。
      const sinkingBuff = ClashManager._getBuff(actor, "sinking");
      if (sinkingBuff && sinkingBuff.stacks > 0) {
        sinkingIntensity = sinkingBuff.intensity ?? 0;
        await ClashManager._reduceBuffStacks(actor, "sinking");
        await ClashManager._tickFieldResources("sinking", sinkingIntensity, 1);
      }

      // 【震颤】：受到震颤引爆攻击时，混乱阈值前移强度值，层数-1
      if (isSeismic) {
        const { blasts, msgs: blastMsgs } = await ClashManager.seismicBlast(actor, 1, { attacker });
        tremorTriggered = blasts > 0;
        // 引爆的是哪条震颤、前移了多少、各【特殊震颤】又触发了什么，都由
        // seismicBlast 返回；原先只留一句固定文案，这些全丢了
        tremorMsgs = blastMsgs ?? [];
      }
    }

    // ── HP 结算（基础伤害 + 破裂附加；生命值锁定时直接钉死为 hpLockValue） ──
    const totalDmg = damage + ruptureDmg;
    const oldHp    = sys.hp?.value ?? 0;
    const newHp    = hpLockValue != null ? hpLockValue : Math.max(0, oldHp - totalDmg);

    // 更新 HP —— 承受方可能不属于当前玩家（如攻击方客户端结算反击伤害），
    // 必须走 _safeDocUpdate 由 GM 代理，否则会抛 lacks permission
    await ClashManager._safeDocUpdate(actor, damage > 0 ? damagePatch(actor, newHp, category, sinType) : { "system.hp.value": newHp });
    await ClashManager._dispatchAllyHpDamage(actor, oldHp - newHp, attacker);

    const { sanityDmg, sinkingGloomDmg } = sinkingIntensity > 0
      ? await ClashManager.applySinking(actor, sinkingIntensity, { hpAfterHit: newHp })
      : { sanityDmg: 0, sinkingGloomDmg: 0 };
    const finalHp = newHp - sinkingGloomDmg;

    // 提前判断混乱阈值（用于聊天框显示，含升级逻辑）
    const _CHAOS_TYPES  = CONFIG.LIMBUSCOMPANY?.CHAOS_TYPES ?? ["chaos", "chaos_plus", "chaos_double_plus"];
    const _CHAOS_NAMES  = CONFIG.LIMBUSCOMPANY?.CHAOS_NAMES ?? ["陷入混乱", "陷入混乱+", "陷入混乱++"];
    const thresholds    = sys.chaosThresholds ?? [];
    const chaosCount    = thresholds.filter(t => !t.triggered && finalHp <= maxHp * t.percent / 100).length;
    const chaosTriggered = chaosCount > 0;
    const existingChaosType  = (sys.buffs ?? []).find(b => _CHAOS_TYPES.includes(b.type))?.type;
    const currentChaosLevel  = existingChaosType ? (_CHAOS_TYPES.indexOf(existingChaosType) + 1) : 0;
    const newChaosLevel      = Math.min(3, currentChaosLevel + chaosCount);
    const chaosName          = _CHAOS_NAMES[newChaosLevel - 1] ?? "陷入混乱";

    // 触发混乱效果（silent=true：混乱信息已在取血消息中展示，无需额外聊天框，避免双次 ChatMessage.create 触发 Foundry 清理竞态）
    if (chaosTriggered && actor.checkAndTriggerChaos) {
      await actor.checkAndTriggerChaos(finalHp, oldHp, { silent: true });
    }

    // ── 自定义 BUFF onTakeDamage 钩子 ────────────────────────────────────
    const _hookLines = [];
    for (const buff of foundry.utils.deepClone(actor.system?.buffs ?? [])) {
      const handler = resolveBuffHandler(buff);
      if (typeof handler?.onTakeDamage === "function") {
        const result = await handler.onTakeDamage(actor, buff, { attacker });
        if (typeof result === "string" && result) _hookLines.push(result);
      }
    }
    // 将钩子消息合并到调用方提供的 hookMsgs 数组（供 _flushActMsgs 汇总）
    if (hookMsgs && _hookLines.length) {
      for (const line of _hookLines) hookMsgs.push(line);
    }

    // 结算过程中触发的 [陷入混乱时] 收进本次承受（环境桶在函数开头登记）
    const _chaosRows = (ClashManager._ambientActMsgs ?? [])
      .flatMap(e => (e.msgs ?? []).map(m => ({ k: e.trigger ?? "效果", v: m })));
    ClashManager._ambientActMsgs = _prevAmbient;

    const _res = { damage, oldHp, finalHp, maxHp, chaosTriggered, chaosName,
                   ruptureDmg, sanityDmg, sinkingGloomDmg, tremorTriggered, tremorMsgs };

    // silent：不发独立的承受卡，把结果交回调用方自己记账（容量扩散用）
    if (!silent) {
      if (ClashManager._takeAgg) {
        // 聚合中：只记账，最后合并成一张卡
        ClashManager._recordTake(actor, _res, { takeLabel, shieldBefore, hookMsgs,
          extraRows: _chaosRows });
      } else {
        await ClashManager._sendTakeMsg(actor, damage, oldHp, finalHp, maxHp, chaosTriggered,
          { ruptureDmg, sanityDmg, sinkingGloomDmg, tremorTriggered, tremorMsgs, chaosName, calcNotes, takeLabel,
            shieldBefore, hookMsgs, takeEffects: [...takeEffects, ..._chaosRows] });
      }
    }
    return _res;
  }

  /**
   * 承受结算卡。
   * 卡头（50px 圆头像 + 标题 + 角色名）与金色分割线沿用原有美术；
   * 主体换成「生命值一行 + 带混乱阈值刻度的血条 + 触发行」。
   *
   * 「伤害超过混乱阈值」不再写成文字——阈值刻度在血条上看得见，
   * 击穿的演出交给 VFX。
   */
  static async _sendTakeMsg(actor, damage, oldHp, newHp, maxHp, chaosTriggered,
      { ruptureDmg = 0, sanityDmg = 0, sinkingGloomDmg = 0, tremorTriggered = false, tremorMsgs = [],
        chaosName = "陷入混乱", calcNotes = [], takeLabel = "承受结算",
        shieldBefore = 0, hookMsgs = null, takeEffects = [] } = {}) {

    const triggers = [];
    if (ruptureDmg > 0) {
      triggers.push({ k: "破裂触发", v: `附加 <b>${ruptureDmg}</b> 点固定伤害` });
    }
    triggers.push(...ClashManager._sinkingRows({ sanityDmg, sinkingGloomDmg }));
    if (tremorTriggered) {
      const lines = tremorMsgs?.length ? tremorMsgs : ["消耗 1 层【震颤】，混乱阈值前移"];
      for (const l of lines) triggers.push({ k: "震颤引爆", v: l });
    }
    // 追加伤害走的是独立的一次承受结算，takeLabel 会带「追加伤害」——
    // 连来源一起（追加伤害·本国剑术），一屏几条时才分得清是哪一条
    if (takeLabel.includes("追加伤害")) {
      triggers.unshift({ k: takeLabel, v: `承受 <b>${damage}</b> 点` });
    }
    // BUFF 钩子（护盾吸收、onTakeDamage 等）。烧伤这类也可能由技能效果在此刻触发，
    // 所以不写死类型，来什么列什么。
    for (const m of (hookMsgs ?? [])) triggers.push({ k: "效果", v: m });
    // [受到伤害时] 的效果由结算卡的 flags 带过来
    for (const r of (takeEffects ?? [])) triggers.push(r);

    const content = `
      <div class="limbus-clash-card limbus-take-card"
           style="background:linear-gradient(180deg,#2D0509 0%,#1A0305 100%);"
           data-clash-type="take">
        ${ClashManager._chatHeader(actor, takeLabel)}
        ${ClashManager._goldDivider()}
        ${ClashManager._hpBlock({ actor, oldHp, newHp, maxHp, shield: shieldBefore, triggers })}
        ${calcNotes.length ? `
        <div style="margin:8px 0 0;padding:5px 7px;background:rgba(0,0,0,.25);border-radius:3px;">
          <div style="font-size:.65rem;font-weight:bold;color:#C9A84C;margin-bottom:3px;letter-spacing:.05em;">结算说明</div>
          ${calcNotes.map(n => `<div style="font-size:.72rem;color:#9A8462;line-height:1.55;">${n}</div>`).join("")}
        </div>` : ""}
      </div>`;

    await ClashManager._safeChatCreate({
      speaker: ChatMessage.getSpeaker({ actor }),
      content,
      flags: { limbusCompany_FVTT: { type: "clash-take" } },
    });
  }

  /* ─── 直接反击（counter）结算 ──────────────────────────────────────────── */

  /**
   * 反击：双方直接受伤，不进行拼点。含 BUFF 和攻防等级差值。
   * - 防守方（使用反击技能）受到攻击方有效骰数×抗性的伤害
   * - 攻击方受到防守方有效骰数×罪孽抗性的反击伤害
   */
  static async _resolveDirectCounter(atkActor, defActor, initFlags, defItem, defRoll, defFormula, actMsgs = [], totalFxId, noDamageBySide = {}) {
    const atkCategory = initFlags.category ?? "";
    const atkSinType  = initFlags.sinType  ?? "";
    const defSinType  = defItem.system?.sinType ?? "";
    const PHYS_CATS   = ["slash", "blunt", "pierce"];
    const SIN_TYPES   = ["wrath","lust","sloth","gluttony","gloom","pride","envy"];
    const gs = (actor, type) => ClashManager._getBuffVal(actor, type).stacks;
    const gi = (actor, type) => ClashManager._getBuffVal(actor, type).intensity;

    // ── 等级差（反击的防守方使用攻击等级） ───────────────────────────────
    const atkLv      = ClashManager._effAtkLv(atkActor);
    const defLv      = ClashManager._effAtkLv(defActor); // 反击属于攻击型，用攻击等级
    const atkLvBonus = Math.floor(Math.max(0, atkLv - defLv) / 3);
    const defLvBonus = Math.floor(Math.max(0, defLv - atkLv) / 3);

    // ── BUFF 修正 ─────────────────────────────────────────────────────────
    // 攻击方：强壮/虚弱 + 拼点威力 + 条件威力
    const atkDiceMod = gs(atkActor, "strong") - gs(atkActor, "weak")
                     + gs(atkActor, "clashPowerUp") - gs(atkActor, "clashPowerDown")
                     + ClashManager._condPowerMod(atkActor, {
                         category: initFlags.category ?? "", sinType: initFlags.sinType ?? "" });
    // 防守方（反击视为守备技能）：忍耐/破绽 + 拼点威力 + 条件威力（物理类型看 counterType）
    const defDiceMod = gs(defActor, "endure") - gs(defActor, "breach")
                     + gs(defActor, "clashPowerUp") - gs(defActor, "clashPowerDown")
                     + ClashManager._condPowerMod(defActor, {
                         category:    defItem.system?.category    ?? "",
                         counterType: defItem.system?.counterType ?? "",
                         sinType:     defItem.system?.sinType     ?? "" });

    const atkEffective = initFlags.rollTotal + atkDiceMod + atkLvBonus;
    const defEffective = defRoll.total       + defDiceMod + defLvBonus;

    // ── 抗性 ─────────────────────────────────────────────────────────────
    const defRes      = ClashManager._getEffectiveResistances(defActor);
    const atkPhysMult = PHYS_CATS.includes(atkCategory)
      ? ClashManager._parseResistance(defRes[atkCategory]) : 1.0;
    const atkSinMult  = SIN_TYPES.includes(atkSinType)
      ? ClashManager._parseResistance(defActor.system?.egoResistances?.[atkSinType] ?? "x1.0") : 1.0;
    const defSinMult  = SIN_TYPES.includes(defSinType)
      ? ClashManager._parseResistance(atkActor.system?.egoResistances?.[defSinType] ?? "x1.0") : 1.0;

    // ── 守护/易损（stacks 层数，在抗性前加减骰数）各自适用 ───────────────
    const defFragile    = gs(defActor, "fragile");
    const defGuard      = gs(defActor, "guard");
    const atkFragile    = gs(atkActor, "fragile");
    const atkGuard      = gs(atkActor, "guard");
    // 易损/守护先修正骰数，再乘抗性
    const adjAtkEff     = Math.max(0, atkEffective + defFragile - defGuard);
    const adjDefEff     = Math.max(0, defEffective + atkFragile - atkGuard);

    const damageToDefActor = noDamageBySide.atk ? 0 : Math.max(0, Math.round(adjAtkEff * atkPhysMult * atkSinMult));
    const damageToAtkActor = noDamageBySide.def ? 0 : Math.max(0, Math.round(adjDefEff * defSinMult));
    const totals = {};
    if (!noDamageBySide.atk) totals.atk = damageToDefActor;
    if (!noDamageBySide.def) totals.def = damageToAtkActor;
    const bothBlocked = noDamageBySide.atk && noDamageBySide.def;
    if (!bothBlocked) await ClashTotalFX.damage(totals, totalFxId);
    const settlement = await ClashManager._directSettlement(bothBlocked);

    // ── 说明文字 ─────────────────────────────────────────────────────────
    const atkModStr = (() => {
      const parts = [];
      if (atkDiceMod !== 0) parts.push(`BUFF${atkDiceMod >= 0 ? "+" : ""}${atkDiceMod}`);
      if (atkLvBonus  > 0)  parts.push(`等级差+${atkLvBonus}`);
      return parts.length ? ` +${parts.join("+")}→${atkEffective}` : "";
    })();
    const defModStr = (() => {
      const parts = [];
      if (defDiceMod !== 0) parts.push(`BUFF${defDiceMod >= 0 ? "+" : ""}${defDiceMod}`);
      if (defLvBonus  > 0)  parts.push(`等级差+${defLvBonus}`);
      return parts.length ? ` +${parts.join("+")}→${defEffective}` : "";
    })();
    const defResNote = atkPhysMult !== 1.0 || atkSinMult !== 1.0
      ? `（${[
          atkPhysMult !== 1.0 ? `${ClashManager._catLabel(atkCategory)}${atkPhysMult > 1 ? "弱性" : "抗性"}×${atkPhysMult}` : "",
          atkSinMult  !== 1.0 ? `${ClashManager._sinLabel(atkSinType)} 抗性×${atkSinMult}` : "",
        ].filter(Boolean).join(" + ")}）` : "";
    const atkResNote = defSinMult !== 1.0
      ? `（${ClashManager._sinLabel(defSinType)} 抗性×${defSinMult}）` : "";

    const defFGStr = (() => {
      const p = [];
      if (defFragile > 0) p.push(`易损+${defFragile}`);
      if (defGuard   > 0) p.push(`守护-${defGuard}`);
      return p.length ? `，${p.join("，")}→${adjAtkEff}（抗性前）` : "";
    })();
    const atkFGStr = (() => {
      const p = [];
      if (atkFragile > 0) p.push(`易损+${atkFragile}`);
      if (atkGuard   > 0) p.push(`守护-${atkGuard}`);
      return p.length ? `，${p.join("，")}→${adjDefEff}（抗性前）` : "";
    })();

    const noteLines = [
      `${atkActor?.name ?? "?"}（攻击）：${initFlags.formula?.toUpperCase() ?? ""}=${initFlags.rollTotal}${atkModStr}`,
      `${defActor?.name ?? "?"}（反击）：${defFormula?.toUpperCase() ?? ""}=${defRoll.total}${defModStr}`,
      noDamageBySide.atk ? "攻击方本骰不造成伤害" : `${defActor?.name ?? "?"} 受到 ${damageToDefActor} 点伤害${defFGStr}${defResNote}`,
      noDamageBySide.def ? "反击方本骰不造成伤害" : `${atkActor?.name ?? "?"} 受到反击 ${damageToAtkActor} 点伤害${atkFGStr}${atkResNote}`,
    ];
    if (atkLvBonus > 0) noteLines.push(`（攻击方等级 ${atkLv} vs 防守方等级 ${defLv}，等级差 ${atkLv - defLv}，+${atkLvBonus}）`);
    if (defLvBonus > 0) noteLines.push(`（防守方等级 ${defLv} vs 攻击方等级 ${atkLv}，等级差 ${defLv - atkLv}，反击+${defLvBonus}）`);

    const atkItemImg = initFlags.itemImg ?? "";

    const content = `
      <div class="limbus-clash-card" data-clash-type="counter">
        ${ClashManager._chatHeader(defActor, "反击")}
        ${ClashManager._goldDivider()}
        <div style="display:flex;align-items:flex-start;gap:12px;margin:8px 0;">
          <div style="flex:1;text-align:center;">
            <div style="font-size:12px;color:#9A8462;margin-bottom:4px;">${atkActor?.name ?? "?"}</div>
            <img src="${atkItemImg}" style="width:50px;height:50px;object-fit:cover;display:block;margin:0 auto;" alt="">
            <div style="font-size:12px;color:#EBBD68;">${initFlags.formula?.toUpperCase() ?? ""}=${atkEffective}</div>
          </div>
          <div style="align-self:center;font-size:1.6rem;font-weight:bold;color:#E84444;padding:0 4px;">⚔️</div>
          <div style="flex:1;text-align:center;">
            <div style="font-size:12px;color:#9A8462;margin-bottom:4px;">${defActor?.name ?? "?"}</div>
            <img src="${defItem.img ?? ""}" style="width:50px;height:50px;object-fit:cover;display:block;margin:0 auto;" alt="${defItem.name}">
            <div style="font-size:12px;color:#EBBD68;">${defFormula?.toUpperCase() ?? ""}=${defEffective}</div>
          </div>
        </div>
        ${ClashManager._goldDivider()}
        <div style="text-align:center;margin:8px 0;">
          <div style="font-size:14px;color:#C9A84C;margin-bottom:6px;">拼点结算</div>
          <div style="display:flex;align-items:center;justify-content:center;gap:14px;">
            <span style="font-size:2rem;font-weight:bold;color:${atkEffective >= defEffective ? "#E8C9A2" : "#B84444"};">${atkEffective}</span>
            <span style="font-size:1.5rem;color:#C9A84C;">${atkEffective === defEffective ? "=" : (atkEffective > defEffective ? ">" : "<")}</span>
            <span style="font-size:2rem;font-weight:bold;color:${defEffective > atkEffective ? "#E8C9A2" : "#B84444"};">${defEffective}</span>
          </div>
        </div>
        ${ClashManager._goldDivider()}
        ${ClashManager._buildScoreTable({
          atkLv, defLv,
          atkRoll: atkEffective - atkLvBonus, defRoll: defEffective - defLvBonus,
          atkLvBonus, defLvBonus, atkMod: 0, defMod: 0,
        })}
        ${ClashManager._buildDetailsFold(actMsgs)}
        <div style="height:30px;"></div>
        ${noteLines.length ? `
        <div style="font-size:.8rem;color:#9A8462;line-height:1.7;margin:0 0 4px;">
          ${noteLines.map(n => `<div>${ClashManager._hlDamage(n)}</div>`).join("")}
        </div>` : ""}
        ${ClashManager._goldDivider()}
        <div class="lc-btn-row" style="display:flex;gap:8px;align-items:stretch;">
          ${settlement.noTake ? '<span>本骰不造成伤害</span>' : `<button class="clash-btn-settle lc-btn primary"
                  style="flex:1;height:30px;padding:0 14px;background:#5F3E22;color:#E8C9A2;
                         border:1px solid #C9A84C;border-radius:2px;cursor:pointer;font-size:.85rem;">
            结算结果
          </button>`}
          ${(game.user?.isGM ?? false) ? `<button class="clash-btn-redo lc-btn dim"
                    style="height:30px;padding:0 14px;background:#241B12;color:#9A8462;
                           border:1px solid #5A3A1A;border-radius:2px;cursor:pointer;font-size:.85rem;">重新骰掷</button>` : ""}
        </div>
      </div>`;

    await ClashManager._safeChatCreate({
      speaker: ChatMessage.getSpeaker({ actor: defActor }),
      content,
      flags: {
        limbusCompany_FVTT: {
          type:           "clash-counter",
          defActorId:     defActor?.id ?? "",
          atkActorId:     atkActor?.id ?? "",
          damageToDefActor,
          damageToAtkActor,
          hitDef: { noDamage: !!noDamageBySide.atk, category: atkCategory, sinType: atkSinType },
          hitAtk: { noDamage: !!noDamageBySide.def, category: defItem.system?.counterType ?? "", sinType: defSinType },
          ...settlement.flags,
          // 整局重掷（仅 GM）：与拼点对抗卡同一套
          redoData: {
            defActorId: defActor?.id ?? "",
            defItemId:  defItem?.id  ?? "",
            defFormula: defFormula   ?? "",
            initFlags,
          },
        },
      },
    });
  }

  /* ─── 直接防御（block）结算 ────────────────────────────────────────────── */

  /**
   * 防御（格挡）：防守方直接受伤，格挡骰数减少伤害。
   * 含 BUFF（强壮/忍耐/破绽）和攻防等级差值。
   * 最终伤害 = max(0, round(atkEffective × 抗性) − defEffective + 易损 - 守护)
   */
  static async _resolveDirectBlock(atkActor, defActor, initFlags, defItem, defRoll, defFormula, actMsgs = [], totalFxId, noDamage = false) {
    const atkCategory = initFlags.category ?? "";
    const atkSinType  = initFlags.sinType  ?? "";
    const PHYS_CATS   = ["slash", "blunt", "pierce"];
    const SIN_TYPES   = ["wrath","lust","sloth","gluttony","gloom","pride","envy"];
    const gs = (actor, type) => ClashManager._getBuffVal(actor, type).stacks;
    const gi = (actor, type) => ClashManager._getBuffVal(actor, type).intensity;

    // ── 等级差（防御技能用 effDefLv 比较）────────────────────────────────
    const atkLv      = ClashManager._effAtkLv(atkActor);
    const defLv      = ClashManager._effDefLv(defActor);
    const atkLvBonus = Math.floor(Math.max(0, atkLv - defLv) / 3);
    const defLvBonus = Math.floor(Math.max(0, defLv - atkLv) / 3);

    // ── BUFF 修正 ─────────────────────────────────────────────────────────
    // 攻击方：强壮/虚弱 + 拼点威力 + 条件威力
    const atkDiceMod = gs(atkActor, "strong") - gs(atkActor, "weak")
                     + gs(atkActor, "clashPowerUp") - gs(atkActor, "clashPowerDown")
                     + ClashManager._condPowerMod(atkActor, {
                         category: initFlags.category ?? "", sinType: initFlags.sinType ?? "" });
    // 防守方：忍耐/破绽（格挡是守备技能）+ 拼点威力 + 条件威力
    // 格挡没有物理类型，所以这里只可能吃到罪孽那 7 条
    const defDiceMod = gs(defActor, "endure") - gs(defActor, "breach")
                     + gs(defActor, "clashPowerUp") - gs(defActor, "clashPowerDown")
                     + ClashManager._condPowerMod(defActor, {
                         category:    defItem.system?.category    ?? "",
                         counterType: defItem.system?.counterType ?? "",
                         sinType:     defItem.system?.sinType     ?? "" });

    const atkEffective = initFlags.rollTotal + atkDiceMod + atkLvBonus;
    const defEffective = defRoll.total       + defDiceMod + defLvBonus;

    // ── 抗性 ─────────────────────────────────────────────────────────────
    const defRes      = ClashManager._getEffectiveResistances(defActor);
    const atkPhysMult = PHYS_CATS.includes(atkCategory)
      ? ClashManager._parseResistance(defRes[atkCategory]) : 1.0;
    const atkSinMult  = SIN_TYPES.includes(atkSinType)
      ? ClashManager._parseResistance(defActor.system?.egoResistances?.[atkSinType] ?? "x1.0") : 1.0;

    // ── 守护/易损（stacks 层数，在抗性前加减骰数）───────────────────────
    const fragile      = gs(defActor, "fragile");
    const guard        = gs(defActor, "guard");
    // 易损/守护先修正攻击方骰数，再乘抗性
    const adjustedAtk  = Math.max(0, atkEffective + fragile - guard);
    const rawDamage    = Math.round(adjustedAtk * atkPhysMult * atkSinMult);
    // 格挡改为先给自己叠等同于格挡骰数的【护盾】，再由攻击方结算完整伤害：
    // 护盾在承受结算里逐点抵挡，用不完的部分会留到后面继续挡
    const finalDamage  = noDamage ? 0 : Math.max(0, rawDamage);
    if (!noDamage) await ClashTotalFX.damage({ atk: finalDamage }, totalFxId);
    if (defEffective > 0) await ClashManager._addBuff(defActor, "shield", 0, defEffective);

    // ── 说明文字 ─────────────────────────────────────────────────────────
    const resNote = atkPhysMult !== 1.0 || atkSinMult !== 1.0
      ? `（${[
          atkPhysMult !== 1.0 ? `${ClashManager._catLabel(atkCategory)}${atkPhysMult > 1 ? "弱性" : "抗性"}×${atkPhysMult}` : "",
          atkSinMult  !== 1.0 ? `${ClashManager._sinLabel(atkSinType)} 抗性×${atkSinMult}` : "",
        ].filter(Boolean).join(" + ")}）` : "";

    const atkModStr = (() => {
      const parts = [];
      if (atkDiceMod !== 0) parts.push(`BUFF${atkDiceMod >= 0 ? "+" : ""}${atkDiceMod}`);
      if (atkLvBonus  > 0)  parts.push(`等级差+${atkLvBonus}`);
      return parts.length ? ` +${parts.join("+")}→${atkEffective}` : "";
    })();
    const defModStr = (() => {
      const parts = [];
      if (defDiceMod !== 0) parts.push(`忍耐/破绽${defDiceMod >= 0 ? "+" : ""}${defDiceMod}`);
      if (defLvBonus  > 0)  parts.push(`等级差+${defLvBonus}`);
      return parts.length ? ` +${parts.join("+")}→${defEffective}` : "";
    })();

    const fragileGuardStr = (() => {
      const parts = [];
      if (fragile > 0) parts.push(`易损+${fragile}`);
      if (guard   > 0) parts.push(`守护-${guard}`);
      return parts.length ? ` ${parts.join("，")}→${adjustedAtk}（抗性前）` : "";
    })();

    const notes = [
      `${atkActor?.name ?? "?"}：${initFlags.formula?.toUpperCase() ?? ""}=${initFlags.rollTotal}${atkModStr}${fragileGuardStr}`,
      `${defActor?.name ?? "?"} 格挡：${defFormula?.toUpperCase() ?? ""}=${defRoll.total}${defModStr}`,
      `${defActor?.name ?? "?"} 获得 <strong>${defEffective}</strong> 层【护盾】`,
      noDamage ? "攻击方本骰不造成伤害" : `伤害 ${adjustedAtk}${resNote} → ${rawDamage} 点（由【护盾】逐点抵挡，未挡下的部分才会扣血）`,
    ];
    if (atkLvBonus > 0) notes.push(`（攻击方等级 ${atkLv} vs 防守方等级 ${defLv}，等级差 ${atkLv - defLv}，+${atkLvBonus}）`);
    if (defLvBonus > 0) notes.push(`（防守方等级 ${defLv} vs 攻击方等级 ${atkLv}，等级差 ${defLv - atkLv}，格挡+${defLvBonus}）`);

    const atkItemImg = initFlags.itemImg ?? "";

    const content = `
      <div class="limbus-clash-card" data-clash-type="block">
        ${ClashManager._chatHeader(defActor, "防御（格挡）")}
        ${ClashManager._goldDivider()}
        <div style="display:flex;align-items:flex-start;gap:12px;margin:8px 0;">
          <div style="flex:1;text-align:center;">
            <div style="font-size:12px;color:#9A8462;margin-bottom:4px;">${atkActor?.name ?? "?"}</div>
            <img src="${atkItemImg}" style="width:50px;height:50px;object-fit:cover;display:block;margin:0 auto;" alt="">
            <div style="font-size:12px;color:#EBBD68;">${initFlags.formula?.toUpperCase() ?? ""}=${atkEffective}</div>
          </div>
          <div style="align-self:center;font-size:1.6rem;font-weight:bold;color:#6699CC;padding:0 4px;">🛡️</div>
          <div style="flex:1;text-align:center;">
            <div style="font-size:12px;color:#9A8462;margin-bottom:4px;">${defActor?.name ?? "?"}</div>
            <img src="${defItem.img ?? ""}" style="width:50px;height:50px;object-fit:cover;display:block;margin:0 auto;" alt="${defItem.name}">
            <div style="font-size:12px;color:#EBBD68;">${defFormula?.toUpperCase() ?? ""}=${defEffective}</div>
          </div>
        </div>
        ${ClashManager._goldDivider()}
        <div style="text-align:center;margin:8px 0;">
          <div style="font-size:14px;color:#C9A84C;margin-bottom:6px;">拼点结算</div>
          <div style="display:flex;align-items:center;justify-content:center;gap:14px;">
            <span style="font-size:2rem;font-weight:bold;color:${atkEffective > defEffective ? "#E8C9A2" : "#B84444"};">${atkEffective}</span>
            <span style="font-size:1.5rem;color:#C9A84C;">${atkEffective === defEffective ? "=" : (atkEffective > defEffective ? ">" : "<")}</span>
            <span style="font-size:2rem;font-weight:bold;color:${defEffective >= atkEffective ? "#E8C9A2" : "#B84444"};">${defEffective}</span>
          </div>
        </div>
        ${ClashManager._goldDivider()}
        ${ClashManager._buildScoreTable({
          atkLv, defLv,
          atkRoll: initFlags.rollTotal ?? 0, defRoll: defRoll.total ?? 0,
          atkLvBonus, defLvBonus, atkMod: atkDiceMod, defMod: defDiceMod,
        })}
        ${ClashManager._buildDetailsFold(actMsgs)}
        <div style="height:30px;"></div>
        <div style="font-size:.8rem;color:#9A8462;line-height:1.7;margin:0 0 4px;">
          ${notes.map(n => `<div>${ClashManager._hlDamage(n)}</div>`).join("")}
          ${!noDamage && defEffective >= rawDamage ? `<div style="color:#6EE06E;font-weight:bold;">✓ 护盾足以挡下本次伤害！</div>` : ""}
        </div>
        ${ClashManager._goldDivider()}
        ${finalDamage > 0
          ? `<div class="lc-btn-row" style="display:flex;gap:8px;align-items:stretch;">
               <button class="clash-btn-apply-damage"
                       data-target-actor-id="${defActor?.id ?? ""}"
                       data-damage="${finalDamage}"
                       style="flex:1;height:30px;padding:0 14px;background:#5F3E22;color:#E8C9A2;
                              border:1px solid #C9A84C;border-radius:2px;cursor:pointer;font-size:.85rem;">
                 结算结果
               </button>
             </div>`
          : `<div style="padding:4px 0;">
               <span style="font-size:.85rem;color:#6EE06E;font-weight:bold;">${noDamage ? "护盾保留" : "✓ 格挡成功，无伤害"}</span>
             </div>`}
      </div>`;

    // 格挡成功（无伤害）时卡上没有【结算结果】按钮，攒下的流血没人来发，当场公示
    const _bleed = ClashManager._takeBleedBuf();
    await ClashManager._safeChatCreate({
      speaker: ChatMessage.getSpeaker({ actor: defActor }),
      content,
      flags: {
        limbusCompany_FVTT: {
          type:          "clash-block",
          category: atkCategory, sinType: atkSinType,
          targetActorId: defActor?.id ?? "",
          atkActorId:    atkActor?.id ?? "",
          damage:        finalDamage,
          bleedMsgs:     finalDamage > 0 ? _bleed : [],
          reactionCheck: finalDamage > 0 ? ClashManager._takeReactionCheck() : null,
          skillLaunches: finalDamage > 0 ? ClashManager._takeSkillLaunches() : null,
          extraDmg:      finalDamage > 0 ? ClashManager._takeExtraDmg() : null,
        },
      },
    });
    if (!(finalDamage > 0)) await ClashManager.settleBleedNow(_bleed);
  }

  /* ─── 反应系统 ─────────────────────────────────────────────────────────── */

  /**
   * 反应卡上的「前置条件」一行——把 precondition 对象翻译成人话。
   * 编辑器里能配的类型都覆盖到，认不出来的退回类型名，不至于空一格。
   */
  /**
   * 前置条件里涉及的 BUFF type 列表——多条求和用 `buffs`，单条用 `buff`。
   * 老数据只有 `buff`，走同一条路出来就是单元素数组。
   */
  static _preBuffKeys(pre) {
    const list = Array.isArray(pre?.buffs) && pre.buffs.length ? pre.buffs
               : (pre?.buff ? [pre.buff] : []);
    return list.map(k => (k === "custom" ? (pre.buffCustom || "custom") : k)).filter(Boolean);
  }

  static _preStr(pre) {
    if (!pre?.type) return "";
    const who  = (pre.target === "target" || pre.target === "allEnemy" || pre.target === "allEnemyOther")
      ? "目标" : "自己";
    const bn   = pre.buff === "custom" ? (pre.buffCustom || "自定义") : ClashManager._buffLabel(pre.buff ?? "");
    const CMP  = { lt: "<", lte: "≤", gt: ">", gte: "≥", eq: "=", ne: "≠" };
    const cmp  = CMP[pre.comparison] ?? "=";
    const t    = pre.type;
    if (t === "targetCompare") {
      const attr = { speed: "速度值", hp: "生命值", sanity: "理智值", ap: "行动值" }[pre.attrType] ?? "速度值";
      if (pre.perEach && ["gt", "lt"].includes(pre.comparison)) {
        const cap = pre.maxTimes > 0 ? `（最多 ${pre.maxTimes} 倍）` : "";
        return `你的${attr}每${pre.comparison === "gt" ? "高于" : "低于"}目标 ${pre.gapStep ?? 1} 点${cap}`;
      }
      return `你的${attr} ${cmp} 目标的${attr}`;
    }
    if (t === "hasBuff") {
      const q = [];
      if ((pre.intensity ?? 0) > 0) q.push(`${pre.intensity} 级`);
      if ((pre.stacks    ?? 0) > 0) q.push(`${pre.stacks} 层`);
      return `${who}拥有${q.length ? ` ${q.join("／")}` : ""}【${bn}】`;
    }
    if (t === "noBuff") {
      if (pre.intensity > 0 || pre.stacks > 1) {
        const thresholds = [];
        if (pre.intensity > 0) thresholds.push(`${pre.intensity} 级`);
        if (pre.stacks > 0) thresholds.push(`${pre.stacks} 层`);
        return `${who}的【${bn}】未达到 ${thresholds.join("／")}`;
      }
      return `${who}未拥有【${bn}】`;
    }
    if (t === "sinResource") return `${ClashManager._sinLabel(pre.sinType)}资源 ${cmp} ${pre.value ?? 0} 点`;
    if (t === "fieldResource") return `场地【${pre.fieldName}】 ${cmp} ${pre.stacks ?? 0} 层`;
    if (t === "perN") {
      const ns  = ClashManager._preBuffKeys(pre).map(k => ClashManager._buffLabel(k));
      const lbl = ns.length > 1 ? `${ns.map(n => `【${n}】`).join("与")}之和`
                                : `【${ns[0] ?? bn}】`;
      const cap = (pre.maxTimes ?? 0) > 0 ? `（最多 ${pre.maxTimes} 次）` : "";
      return `${who}每 ${pre.stacks ?? 1} ${pre.perNDim === "intensity" ? "级" : "层"}${lbl}${cap}`;
    }
    if (t === "buffCompare") {
      const names = ClashManager._preBuffKeys(pre).map(k => ClashManager._buffLabel(k));
      const label = names.length > 1 ? `${names.map(n => `【${n}】`).join("与")}之和`
                                     : `【${names[0] ?? bn}】`;
      return `${who}的${label}${pre.compareDim === "intensity" ? "强度" : "层数"} ${cmp} ${pre.stacks ?? 0}`;
    }
    if (t === "baseAttr") {
      const AL = { hp: "生命值", sanity: "理智", ap: "行动值", sm: "星尘",
                   str: "力量", agi: "敏捷", con: "体质", int: "智力", per: "感知", cha: "魅力" };
      const an = AL[pre.attrType] ?? pre.attrType ?? "属性";
      if (pre.perEach) {
        const cap = (pre.maxTimes ?? 0) > 0 ? `（最多 ${pre.maxTimes} 次）` : "";
        return `${who}每有 ${pre.attrValue ?? 1} 点${an}${cap}`;
      }
      return `${who}的${an} ${cmp} ${pre.attrValue ?? 0}`;
    }
    if (t === "equipped")    return `${who}装备了 ${Math.max(1, pre.count ?? 1)} 件指定物品`;
    if (t === "background")  return `${who}的背景为「${pre.bgName ?? ""}」`;
    if (t === "useSkill")    return `对方使用了指定技能`;
    if (t === "useSin")      return `对方使用了 ${(Array.isArray(pre.sinTypes) ? pre.sinTypes : [pre.sinType])
                                        .filter(Boolean).map(x => ClashManager._sinLabel(x)).join("／")} 属性的骰`;
    if (t === "category")    return `对方使用了 ${(pre.categories ?? []).map(c => ClashManager._catLabel(c)).join("／")} 类技能`;
    return t;
  }

  static _strikeVfx(attacker, target, item, { attack=0, defense } = {}) {
    const swings = this._vfxSwings(item);
    return ClashVFX.broadcastStrike(attacker, target, {
      attack, defense, burst: true, rangedA: ClashKnockback.weaponRangeOf(attacker).ranged,
      sin: item?.system?.sinType ?? "",
      category: this._vfxCategory(item),
      swings,
      fx: Array.from({ length: swings }, () => effectRef(item)),
    });
  }

  /**
   * 技能分类 → 特效类别。
   * 守备技能的 category 是 dodge/block/counter/…，物理类型在 counterType 上，
   * 所以要先走 _physCatOf 拿到真正的斩/打/突。取不到就当斩击。
   */
  static _vfxCategory(item) {
    const sys = item?.system ?? {};
    const phys = ClashManager._physCatOf({
      category: sys.category ?? "", counterType: sys.counterType ?? "",
    }) || sys.category;
    return { slash: "slash", blunt: "strike", pierce: "thrust" }[phys] ?? "slash";
  }

  /**
   * 挥舞次数 = 骰式里的**骰子数量**（不是点数）：3D6+2 → 3，1D12 → 1。
   * 负面骰写作 20-1D8，同样取那个 1。
   */
  static _vfxSwings(item) {
    const f = String(item?.system?.diceFormula ?? "").toUpperCase();
    const m = f.match(/(\d*)\s*D\s*\d+/);
    if (!m) return 1;
    return Math.max(1, Math.min(8, parseInt(m[1] || "1")));
  }

  /** 反应卡上的「触发效果说明」——列全部效果，不是只取第一条 */
  static _actAllStr(act) {
    const list = Array.isArray(act?.effects) ? act.effects : (act?.effect ? [act.effect] : []);
    const out  = [];
    for (const eff of list) {
      if (eff?.type === "useSkill") {
        const name = eff.skillRef === "name"
          ? (eff.skillName ?? "").trim()
          : `标签【${(eff.skillTag ?? "").trim()}】${(parseInt(eff.skillLevel) || 0) > 0 ? ` Lv.${parseInt(eff.skillLevel)}` : ""}`;
        out.push(`使用技能「${name || "?"}」`);
        continue;
      }
      const line = ClashManager._actStr({ effect: eff });
      if (line) out.push(line);
    }
    return out;
  }

  /**
   * 【装备激活】卡（[使用时]）。与【反应触发】同一套排版：
   *   头  装备激活
   *   像  角色名字
   *   ——————————
   *   「装备名字」：前置条件（有才写）
   *   触发效果说明
   *   ——————————
   * @param {Actor}  actor
   * @param {Item}   item
   * @param {{act:object, lines:string[]}[]} firedActs  实际触发了的 activity
   */
  static async _sendActivateCard(actor, item, firedActs = []) {
    if (!firedActs.length) return;
    const blocks = firedActs.map(({ act, lines }) => {
      const pres = Array.isArray(act.preconditions) ? act.preconditions
        : (act.precondition ? [act.precondition] : []);
      const preStr = pres.map(p => ClashManager._preStr(p)).filter(Boolean).join(" 且 ");
      return `
        <div style="font-size:.82rem;color:#E8C9A2;margin:6px 0 2px;">
          <strong>「${item?.name ?? ""}」</strong>${preStr ? `：<span style="color:#9A8462;">${preStr}</span>` : ""}
        </div>
        <div style="font-size:.78rem;color:#9A8462;line-height:1.7;margin:0 0 6px;">
          ${lines.map(l => `<div>${l}</div>`).join("")}
        </div>`;
    }).join("");

    await ClashManager._safeChatCreate({
      speaker: actor ? ChatMessage.getSpeaker({ actor }) : undefined,
      content: `
        <div class="limbus-clash-card" data-clash-type="activate">
          ${ClashManager._chatHeader(actor ?? { img: "", name: "?" }, "装备激活")}
          ${ClashManager._goldDivider()}
          ${blocks}
          ${ClashManager._goldDivider()}
        </div>`,
    });
  }

  /**
   * 【反应触发】卡。
   *   头  反应触发
   *   像  角色名字
   *   ——————————
   *   「装备名字」：前置条件
   *   触发效果说明（含 useSkill 的技能名）
   *   ——————————
   */
  static async _sendReactionCard(actor, item, act) {
    const pres = Array.isArray(act.preconditions) ? act.preconditions
      : (act.precondition ? [act.precondition] : []);
    const preStr = pres.map(p => ClashManager._preStr(p)).filter(Boolean).join(" 且 ");
    const effLines = ClashManager._actAllStr(act);

    await ClashManager._safeChatCreate({
      speaker: ChatMessage.getSpeaker({ actor }),
      content: `
        <div class="limbus-clash-card" data-clash-type="reaction">
          ${ClashManager._chatHeader(actor, "反应触发")}
          ${ClashManager._goldDivider()}
          <div style="font-size:.82rem;color:#E8C9A2;margin:6px 0 2px;">
            <strong>「${item.name}」</strong>${preStr ? `：<span style="color:#9A8462;">${preStr}</span>` : ""}
          </div>
          ${effLines.length ? `
          <div style="font-size:.78rem;color:#9A8462;line-height:1.7;margin:0 0 6px;">
            ${effLines.map(l => `<div>${l}</div>`).join("")}
          </div>` : ""}
          ${ClashManager._goldDivider()}
        </div>`,
    });
  }

  /* ─── 恐慌卡替换 ───────────────────────────────────────────────────────
   * ④效果【替换恐慌卡】：BOSS 的特殊能力给目标换一张【陷入恐慌】（或士气低落）。
   * 恐慌卡不像技能那样"角色本来就带着"，所以检索范围是世界物品 + 全部合集包，
   * 按名字精确匹配（合集包 UUID 提取后会变，名字不会）。
   * ──────────────────────────────────────────────────────────────────── */

  /**
   * 按名字检索一张恐慌卡：先世界物品，再逐个合集包。
   * @param {string} name
   * @returns {Promise<Item|null>}
   */
  static async _findPanicCardByName(name) {
    const want = (name ?? "").trim();
    if (!want) return null;

    const world = game.items?.find(it => it.type === "panic" && it.name === want);
    if (world) return world;

    for (const pack of (game.packs ?? [])) {
      if (pack.documentName !== "Item") continue;
      const index = await pack.getIndex({ fields: ["type"] });
      const entry = index.find(e => e.type === "panic" && e.name === want);
      if (!entry) continue;
      const doc = await pack.getDocument(entry._id).catch(() => null);
      if (doc) return doc;
    }
    return null;
  }

  /**
   * 把 src 这张恐慌卡嵌入 actor 并占住 slot，旧卡若没有别的槽还在用就删掉。
   * 与角色卡上手动拖放同一套流程。写权限不足时委托 GM 代执行。
   * @param {Actor}  actor
   * @param {"lowMorale"|"panic"} slot
   * @param {Item}   src
   * @returns {Promise<boolean>}
   */
  static async swapPanicCard(actor, slot, src) {
    if (!actor || !src) return false;

    if (!actor.canUserModify?.(game.user, "update")) {
      // 嵌入物品要在目标角色上建文档，玩家端多半没权限——整件事交给 GM
      game.socket.emit("system.limbusCompany_FVTT", {
        type: "gmPanicSwap", actorId: actor.id, slot, srcUuid: src.uuid,
      });
      return true;
    }

    const data = src.toObject();
    delete data._id;
    const [newItem] = await actor.createEmbeddedDocuments("Item", [data]);
    if (!newItem) return false;

    const oldId = actor.system?.panicSlots?.[slot] ?? "";
    await ClashManager._safeDocUpdate(actor, { [`system.panicSlots.${slot}`]: newItem.id });
    if (oldId && oldId !== newItem.id) {
      const stillUsed = Object.entries(actor.system?.panicSlots ?? {})
        .some(([k, v]) => k !== slot && v === oldId);
      if (!stillUsed) await actor.items.get(oldId)?.delete();
    }
    return true;
  }

  /* ─── [追加伤害] 的延后 ─────────────────────────────────────────────────
   * extraDamage 原先当场走 _applyAndSendTake，于是伤害在【结算结果】之前就
   * 落地了，还各自冒一张【承受结算】。与拼点伤害、流血一致：对抗结算中先排队，
   * 按下【结算结果】时和主伤害一起落进同一张承受结算卡。
   * ──────────────────────────────────────────────────────────────────── */

  /** @type {object[]|null} */
  static _pendingExtraDmg = null;

  static _beginExtraDmgQueue() { ClashManager._pendingExtraDmg = []; }

  /** 效果侧调用：排得进队列返回 true（已延后），否则调用方当场结算 */
  static queueExtraDamage(target, dmg, { attacker = null, category = "", sinType = "", item = null, source = "" } = {}) {
    if (!ClashManager._pendingExtraDmg || !target || !(dmg > 0)) return false;
    ClashManager._pendingExtraDmg.push({
      targetId:   target.id,
      attackerId: attacker?.id ?? "",
      itemId:     item?.id ?? "",
      itemOwnerId: item?.parent?.id ?? "",
      dmg, category, sinType, source,
    });
    return true;
  }

  /** 承受结算里那一行的名字：来源写进去，好分辨是哪一条追加伤害 */
  static extraDmgLabel(source = "") {
    return source ? `追加伤害·${source}` : "追加伤害";
  }

  static _takeExtraDmg() {
    const q = ClashManager._pendingExtraDmg;
    ClashManager._pendingExtraDmg = null;
    return q?.length ? q : null;
  }

  /** 建卡之后：没被卡片接走（无结算按钮）就当场结算 */
  static async _flushExtraDmg() {
    const q = ClashManager._takeExtraDmg();
    if (q) await ClashManager.runExtraDamage(q);
  }

  /**
   * 结算排队的 [追加伤害]。外层聚合开着就并进同一张承受结算卡，
   * 没开就自己开一次（无【结算结果】按钮的分支）。
   */
  static async runExtraDamage(list) {
    if (!list?.length) return;
    const own = !ClashManager._takeAgg;
    if (own) ClashManager._beginTakeAgg();
    for (const e of list) {
      const target   = game.actors.get(e?.targetId ?? "");
      if (!target || !(e.dmg > 0)) continue;
      const attacker = e.attackerId ? game.actors.get(e.attackerId) : null;
      const owner    = e.itemOwnerId ? game.actors.get(e.itemOwnerId) : null;
      const item     = e.itemId ? (owner?.items?.get(e.itemId) ?? null) : null;
      await ClashManager._applyAndSendTake(target, e.dmg, {
        attacker, takeLabel: ClashManager.extraDmgLabel(e.source),
        category: e.category ?? "", sinType: e.sinType ?? "", item,
      });
    }
    if (own) await ClashManager._flushTakeAgg();
  }

  /* ─── 由效果发起的新对抗的延后 ─────────────────────────────────────────
   * ④效果 useSkill（非守备技能）会直接弹【发起对抗】。挂在 [拼点失败] 之类的
   * 时机上时，这一击会在本场伤害都还没落地（【结算结果】没点）的时候就打出去，
   * 等于下一轮抢在结算前开始。与反应检查同样处理：有【结算结果】就排队等按钮，
   * 没有按钮才当场发起。
   * ──────────────────────────────────────────────────────────────────── */

  /** @type {{actorId:string,itemId:string,tgtId:string}[]|null} */
  static _pendingLaunches = null;

  static _beginSkillLaunchQueue() { ClashManager._pendingLaunches = []; }

  /** 效果侧调用：排得进队列返回 true（表示已延后），否则调用方当场发起 */
  static queueSkillLaunch(actor, item, tgtId = "") {
    if (!ClashManager._pendingLaunches || !actor || !item) return false;
    ClashManager._pendingLaunches.push({ actorId: actor.id, itemId: item.id, tgtId: tgtId ?? "" });
    return true;
  }

  static _takeSkillLaunches() {
    const q = ClashManager._pendingLaunches;
    ClashManager._pendingLaunches = null;
    return q?.length ? q : null;
  }

  /** 建卡之后：没被卡片接走（无结算按钮）就当场发起 */
  static async _flushSkillLaunches() {
    const q = ClashManager._takeSkillLaunches();
    if (q) await ClashManager.runSkillLaunches(q);
  }

  /** 由 flags 还原并依次弹出【发起对抗】——【结算结果】按钮走这条 */
  static async runSkillLaunches(list) {
    for (const e of (list ?? [])) {
      const actor = game.actors.get(e?.actorId ?? "");
      const item  = actor?.items?.get(e?.itemId ?? "");
      if (!actor || !item) continue;
      const curAP = actor.system?.ap?.value ?? 0;
      if (curAP <= 0) await ClashManager._safeDocUpdate(actor, { "system.ap.value": 1 });
      await ClashManager.showInitiateDialog(actor, item, -2, e.tgtId ?? "");
    }
  }

  /* ─── 反应检查的延后：等【结算结果】按下去再扫 ─────────────────────────
   * 反应原先在结算卡建好的那一刻就扫一遍，于是伤害还没落地（【结算结果】都
   * 没点）下一轮对抗就已经弹出来了，前置条件读到的还是旧血量/旧 BUFF。
   * 现在改成：卡上有【结算结果】就把检查交给按钮，扣完血再扫；卡上没有按钮
   * （闪避成功、完全格挡这类）才当场扫。
   * ──────────────────────────────────────────────────────────────────── */

  // 非链接 Token 可能共用 actorId，延迟结算时需要保留具体 Token 的属性和先攻。
  static _reactionActors(data) {
    const resolve = (id, tokenId) => {
      if (!tokenId) return id ? game.actors.get(id) : null;
      const actor = canvas.tokens?.get?.(tokenId)?.actor;
      return actor?.id === id ? actor : null;
    };
    return {
      lastSkillUuid: data.lastSkillUuid,
      attacker: resolve(data.attackerId, data.attackerTokenId),
      defender: resolve(data.defenderId, data.defenderTokenId),
    };
  }

  static _pendingReaction = null;

  /** 建卡之前登记一次待做的反应检查 */
  static _armReactionCheck({ lastSkillUuid = null, attacker = null, defender = null } = {}) {
    ClashManager._pendingReaction = {
      lastSkillUuid,
      attackerTokenId: attacker?.token?.id ?? null,
      defenderTokenId: defender?.token?.id ?? null,
      attackerId: attacker?.id ?? null,
      defenderId: defender?.id ?? null,
    };
  }

  /** 卡片把它接走（写进 flags，交给【结算结果】）；接走后就不会再当场跑 */
  static _takeReactionCheck() {
    const p = ClashManager._pendingReaction;
    ClashManager._pendingReaction = null;
    return p;
  }

  /** 建卡之后调用：没被卡片接走（无结算按钮）就当场扫一遍 */
  static async _flushReactionCheck() {
    const p = ClashManager._takeReactionCheck();
    if (p) await ClashManager.runReactionCheck(p);
  }

  /** 由 flags 里的记录还原成 actor 再扫——【结算结果】按钮走这条 */
  static async runReactionCheck(data = {}) {
    await ClashManager._broadcastAndCheckReactions(ClashManager._reactionActors(data));
  }

  /**
   * 广播反应检查到所有客户端，同时在本客户端运行。
   * 由 GM 结算完成后调用。
   */
  static async _broadcastAndCheckReactions({ lastSkillUuid = null, attacker = null, defender = null } = {}) {
    const data = {
      lastSkillUuid,
      attackerTokenId: attacker?.token?.id ?? null,
      defenderTokenId: defender?.token?.id ?? null,
      attackerId: attacker?.id ?? null,
      defenderId: defender?.id ?? null,
    };
    // 广播给其他所有客户端
    game.socket.emit("system.limbusCompany_FVTT", { type: "reactionCheck", data });
    // 本客户端（GM）也运行一次，仅处理 GM 自己拥有的 actor
    await ClashManager._checkAndOfferReactions({ lastSkillUuid, attacker, defender });
  }

  /**
   * 检查场上所有 Token 是否有"反应"类 Activity 可触发。
   * 只对当前用户拥有控制权的 actor 弹出确认框（防止多个客户端重复弹框）。
   * @param {{ lastSkillUuid?: string, attacker?: Actor|null, defender?: Actor|null }} ctx
   */
  static async _checkAndOfferReactions({ lastSkillUuid = null, attacker = null, defender = null } = {}) {
    if (!canvas?.tokens?.placeables) return;
    for (const token of canvas.tokens.placeables) {
      const actor = token.actor;
      // 仅玩家角色和 NPC 参与反应（camp/loot/merchant 等容器型 Actor 的
      // 嵌入物品——如营地仓库存放的装备——不应触发反应）
      if (!isUnit(actor)) continue;
      // 只处理当前用户拥有控制权的 actor，避免多端重复弹框
      if (!actor.isOwner) continue;
      for (const item of actor.items) {
        // 反应只认"正在场上生效"的物品：装备必须真的装上了。
        // 否则背包里躺着的任何一件装备都会跟着弹框（连没装备的人也会被问）
        if (!ClashManager._isItemInPlay(actor, item)) continue;
        const activities = item.system?.activities ?? [];
        for (const act of activities) {
          if (act.trigger !== "反应") continue;
          const preconditions = Array.isArray(act.preconditions) ? act.preconditions
            : (act.precondition ? [act.precondition] : []);
          if (!preconditions.length || preconditions.some(pre => !pre)) continue;
          // AND 逻辑：所有前置条件均需满足
          let triggered = true;
          for (const pre of preconditions) {
            if (!await ClashManager._evalReactionPrecond(pre, actor, attacker, defender, lastSkillUuid)) {
              triggered = false;
              break;
            }
          }
          if (!triggered) continue;
          // 检查次数限制
          const limitOk = ClashManager._checkLimit(act, item, actor);
          if (!limitOk) continue;
          // 弹出询问框
          const confirmed = await Dialog.confirm({
            title: "反应触发",
            content: `<p><strong>${actor.name}</strong> 的 <strong>「${item.name}」</strong> 中的反应 <em>「${act.name}」</em> 可以触发。</p><p>是否使用？</p>`,
            defaultYes: false,
          });
          if (!confirmed) continue;
          await ClashManager._applyActivities(item, "反应", {
            owner: actor, other: ClashManager._reactionTarget(actor, attacker, defender),
            atkActor: attacker, defActor: defender, _reaction: { act, attacker, defender },
          });
        }
      }
    }
  }

  /**
   * 判断单个前置条件是否满足。
   * @param {object} pre
   * @param {Actor} actor     装备物品的角色
   * @param {Actor|null} attacker
   * @param {Actor|null} defender
   * @param {string|null} lastSkillUuid  本次对抗使用的技能 UUID
   * @returns {boolean}
   */
  static async _evalReactionPrecond(pre, actor, attacker, defender, lastSkillUuid) {
    const type = pre?.type ?? "hasBuff";
    const other = ClashManager._reactionTarget(actor, attacker, defender);
    if (type === "targetCompare") return ClashManager._targetCompareTimes(pre, actor, other) > 0;
    // 确定被检查的目标角色（群体目标取攻/守方）
    const targetActor = (pre?.target === "target" || pre?.target === "allEnemy" || pre?.target === "allEnemyOther")
      ? other
      : actor;

    if (type === "hasBuff") {
      if (!targetActor || !pre.buff) return false;
      const buffs  = targetActor.system?.buffs ?? [];
      const found  = buffs.find(b => b.type === pre.buff || b.name === pre.buff);
      if (!found) return false;
      if ((pre.intensity ?? 0) > 0 && (found.intensity ?? 0) < pre.intensity) return false;
      if ((pre.stacks   ?? 0) > 0 && (found.stacks   ?? 0) < pre.stacks)   return false;
      return true;
    }

    if (type === "useSin") {
      // 反应链路：lastSkillUuid 指向触发者刚打出的那张骰
      const sins = Array.isArray(pre.sinTypes) ? pre.sinTypes : (pre.sinType ? [pre.sinType] : []);
      if (!sins.length) return false;
      const skill = lastSkillUuid ? await fromUuid(lastSkillUuid).catch(() => null) : null;
      return sins.includes(skill?.system?.sinType);
    }

    if (type === "noBuff") {
      // 【未拥有】：【拥有】的反面
      if (!targetActor || !pre.buff) return false;
      const buffs = targetActor.system?.buffs ?? [];
      const found = buffs.find(b => b.type === pre.buff || b.name === pre.buff);
      if (!found) return true;
      if ((pre.intensity ?? 0) > 0 && (found.intensity ?? 0) < pre.intensity) return true;
      if ((pre.stacks    ?? 0) > 0 && (found.stacks    ?? 0) < pre.stacks)    return true;
      return false;
    }

    if (type === "perN") {
      // 多条 BUFF 求和：与 _applyActivities 同一口径（见那里的注释）
      const keys = ClashManager._preBuffKeys(pre);
      if (!targetActor || !keys.length) return false;
      const buffs = targetActor.system?.buffs ?? [];
      const found = keys.map(k => buffs.find(b => b.type === k || b.name === k) ?? null);
      if (!found.some(Boolean)) return false;
      const dim = pre.perNDim === "intensity" ? "intensity" : "stacks";
      const haveVal = found.reduce((s, f) => s + (f?.[dim] ?? 0), 0);
      const n = pre.stacks ?? 1;
      return n > 0 && (haveVal % n === 0);
    }

    if (type === "buffCompare") {
      // 多条 BUFF 求和：与 _applyActivities 同一口径（见那里的注释）
      const keys = ClashManager._preBuffKeys(pre);
      if (!targetActor || !keys.length) return false;
      const buffs = targetActor.system?.buffs ?? [];
      const found = keys.map(k => buffs.find(b => b.type === k || b.name === k) ?? null);
      // 一条都没有 ≠ 和为 0（与 _applyActivities 里的判定保持一致）：
      // 身上根本没有时本条不成立，否则「拥有 0 层【光札】」对谁都恒真，[反应] 会一直触发
      if (!found.some(Boolean)) return false;
      const dim   = (pre.compareDim ?? "stacks") === "intensity" ? "intensity" : "stacks";
      const have  = found.reduce((s, f) => s + (f?.[dim] ?? 0), 0);
      return ClashManager._cmp(have, pre.comparison ?? "eq", pre.stacks ?? 0);
    }

    if (type === "baseAttr") {
      if (!targetActor) return false;
      const curVal = ClashManager._getAttrVal(targetActor, pre.attrType ?? "hp");
      // [反应] 不吃倍数，但勾了「每」时比较符是没意义的，按「≥N」判
      if (pre.perEach) {
        const n = Math.max(1, ClashManager._parseThreshold(
          pre.attrValue ?? "0", targetActor, pre.attrType ?? "hp") || 1);
        return curVal >= n;
      }
      const threshold = ClashManager._parseThreshold(pre.attrValue ?? "0", targetActor, pre.attrType ?? "hp");
      return ClashManager._cmp(curVal, pre.comparison ?? "lt", threshold);
    }

    if (type === "equipped") {
      if (!targetActor) return false;
      const have = ClashManager._countEquipped(targetActor, pre);
      return have >= Math.max(1, pre.count ?? 1);
    }

    if (type === "background") {
      // 背景：检查所选一方的"背景名称"或"背景标签"是否匹配
      const want = String(pre.bgName ?? "").trim();
      if (!want || !targetActor) return false;
      const bgUuid = targetActor.system?.background?.uuid;
      const bg = bgUuid ? await fromUuid(bgUuid).catch(() => null) : null;
      if (!bg) return false;
      if (bg.name === want) return true;
      const tags = await ClashManager._getBackgroundTags(targetActor);
      return tags.includes(want);
    }

    if (type === "useSkill") {
      // lastSkillUuid 恒来自攻击方技能（广播时固定传 atkItem.uuid），故施放者视为 attacker
      if (!lastSkillUuid || !attacker) return false;
      const scope = await ClashManager._resolveTargets(pre.target ?? "self", actor, attacker, pre);
      if (!scope.some(a => a.id === attacker.id)) return false;
      const skillItem = await fromUuid(lastSkillUuid).catch(() => null);
      return ClashManager._matchSkillIdentity(skillItem, pre);
    }

    if (type === "category") {
      // 使用分类：检查本次对抗使用的技能（lastSkillUuid）分类是否命中所选项之一
      if (!lastSkillUuid) return false;
      const cats = Array.isArray(pre.categories) ? pre.categories : [];
      if (cats.length === 0) return false;
      const skillItem = await fromUuid(lastSkillUuid).catch(() => null);
      if (!skillItem) return false;
      return cats.includes(skillItem.system?.category);
    }

    if (type === "level") {
      // 旧数据：使用等级已并入 useSkill 的"等级"字段，此分支仅作兼容
      if (!lastSkillUuid) return false;
      const skillItem = await fromUuid(lastSkillUuid).catch(() => null);
      if (!skillItem) return false;
      return ClashManager._cmp(skillItem.system?.level ?? 0, pre.comparison ?? "eq", pre.level ?? 1);
    }

    return false;
  }

  /**
   * 判断某个技能/物品是否与"使用技能"前置条件描述的对象一致。
   * UUID 精确匹配优先；否则按 [技能名称] 或 [标签]（任一满足）匹配。
   * @param {Item} skillItem
   * @param {{skillUuid?:string, skillNameOrTag?:string}} pre
   */
  /**
   * 【使用技能】前置的匹配：名称/标签 与 技能等级 都是可选的，
   * 填了的才检查，两个都填则需同时满足（如"标签「黑兽」的 Lv.3 技能"）。
   * 两个都没填视为不成立，避免"任何技能都触发"的误配置。
   * skillUuid 是旧数据字段，仍然兼容读取。
   */
  static _matchSkillIdentity(skillItem, pre) {
    if (!skillItem) return false;

    const val = String(pre.skillNameOrTag ?? "").trim();
    const lvl = parseInt(pre.skillLevel) || 0;
    const uuid = String(pre.skillUuid ?? "").trim();
    if (!val && !lvl && !uuid) return false;

    if (uuid && skillItem.uuid !== uuid) return false;
    if (lvl && (skillItem.system?.level ?? 0) !== lvl) return false;
    if (val) {
      if (skillItem.name !== val && !ClashManager._itemTags(skillItem).includes(val)) return false;
    }
    return true;
  }

  /** 读取技能物品的标签数组（system.tags 兼容数组与"标签1/标签2"字符串两种存法） */
  static _itemTags(item) {
    const raw = item?.system?.tags;
    const arr = Array.isArray(raw) ? raw : String(raw ?? "").split("/");
    return arr.map(t => String(t).trim()).filter(Boolean);
  }

  /**
   * 在角色的技能列表中按 [标签] + [等级] 检索技能。
   * @param {Actor}  actor
   * @param {string} tag   技能标签（skill-tags，system.tags）
   * @param {number} level 技能等级（skill-level-badge，system.level）；0 = 不限
   * @returns {Item|null}  命中的第一个技能
   */
  static _findSkillByTagLevel(actor, tag, level = 0) {
    const key = String(tag ?? "").trim();
    if (!actor || !key) return null;
    return (actor.items ?? []).find(it =>
      it.type === "skill" &&
      ClashManager._itemTags(it).includes(key) &&
      (!(level > 0) || (it.system?.level ?? 0) === level)
    ) ?? null;
  }

  /** 获取角色属性当前值（hp/sanity/ap） */
  static _getAttrVal(actor, attrType) {
    if (attrType === "hp")     return actor.system?.hp?.value     ?? 0;
    if (attrType === "sanity") return actor.system?.sanity?.value ?? 0;
    if (attrType === "ap")     return actor.system?.ap?.value     ?? 0;
    return 0;
  }

  /** 将 "50" 或 "5%" 解析为绝对值 */
  static _parseThreshold(val, actor, attrType) {
    const str = String(val ?? "0").trim();
    if (str.endsWith("%")) {
      const pct = parseFloat(str) / 100;
      let max = 0;
      if (attrType === "hp")     max = actor.system?.hp?.max     ?? 100;
      if (attrType === "sanity") max = SANITY.max;
      if (attrType === "ap")     max = actor.system?.ap?.max     ?? 3;
      return Math.round(pct * max);
    }
    return parseFloat(str) || 0;
  }

  static _reactionTarget(actor, attacker, defender) {
    return defender && defender !== actor ? defender : attacker === actor ? null : attacker;
  }

  /** 速度使用本轮已掷出的先攻。未投、缺少对手、同一角色均不能按零参与比较。 */
  static _comparisonValue(actor, attr) {
    if (!actor || (attr === "sanity" && isCreature(actor))) return null;
    if (["ap", "hp", "sanity"].includes(attr)) return actor.system?.[attr]?.value ?? null;
    if (attr !== "speed") return null;
    const combatants = globalThis.game?.combat?.combatants;
    const tokenId = actor.token?.id;
    const combatant = (tokenId && combatants?.find(c => c.tokenId === tokenId))
      || combatants?.find(c => c.actor === actor)
      || (!tokenId && actor.id && combatants?.find(c => c.actorId === actor.id))
      || actor.combatant;
    return combatant?.initiative ?? null;
  }

  static _targetCompareTimes(pre, owner, other) {
    if (!owner || !other || owner === other) return 0;
    const a = ClashManager._comparisonValue(owner, pre.attrType);
    const b = ClashManager._comparisonValue(other, pre.attrType);
    if (!Number.isFinite(a) || !Number.isFinite(b) || !ClashManager._cmp(a, pre.comparison, b)) return 0;
    if (!pre.perEach || !["gt", "lt"].includes(pre.comparison)) return 1;
    const step = Math.max(1, Math.trunc(pre.gapStep) || 1);
    const times = Math.floor(Math.abs(a - b) / step);
    return pre.maxTimes > 0 ? Math.min(times, Math.trunc(pre.maxTimes)) : times;
  }

  /** 比较两个数值 */
  static _cmp(a, op, b) {
    switch (op) {
      case "gt":  return a > b;
      case "gte": return a >= b;
      case "lt":  return a < b;
      case "lte": return a <= b;
      case "eq":  return a === b;
    }
    return false;
  }

  /**
   * 活动的计数键——所有读写计数的地方都走这里，保证共用同一份计数。
   *
   * 按**物品名**而非 item.id 计数：同名的两张牌 / 两件装备共用一份次数，
   * 「一回合 1 次」才是名副其实的"这个技能一回合 1 次"，而不是"每张牌各 1 次"。
   * 代价是不同物品若起了同名效果会互相抢次数——起名时注意区分即可。
   */
  static _actCountKey(item, act, trigger = "反应") {
    return `${item?.name ?? ""}_${act?.name ?? trigger}`;
  }

  /**
   * 次数限制检查（perTurn / perEncounter）。
   * 反应弹窗前先检查限次，通过消耗预检后再由 _bumpLimit 记账。
   */
  static _checkLimit(act, item, actor) {
    const limitType  = act?.limit?.type;
    const limitCount = act?.limit?.count ?? 0;
    if (!limitType || limitType === "unlimited" || limitCount <= 0) return true;
    const flagKey = limitType === "perTurn" ? "turnFireCounts"
                  : limitType === "perEncounter" ? "encounterFireCounts" : null;
    if (!flagKey) return true;
    const counts = actor?.getFlag?.("limbusCompany_FVTT", flagKey) ?? {};
    return (counts[ClashManager._actCountKey(item, act)] ?? 0) < limitCount;
  }

  /** 记录一次触发（与 _applyActivities 写的是同一份 flag） */
  static async _bumpLimit(act, item, actor) {
    const limitType  = act?.limit?.type;
    const limitCount = act?.limit?.count ?? 0;
    if (!limitType || limitType === "unlimited" || limitCount <= 0 || !actor) return;
    const flagKey = limitType === "perTurn" ? "turnFireCounts"
                  : limitType === "perEncounter" ? "encounterFireCounts" : null;
    if (!flagKey) return;
    const counts = foundry.utils.deepClone(actor.getFlag?.("limbusCompany_FVTT", flagKey) ?? {});
    const key    = ClashManager._actCountKey(item, act);
    counts[key]  = (counts[key] ?? 0) + 1;
    await ClashManager._safeDocUpdate(actor, { [`flags.limbusCompany_FVTT.${flagKey}`]: counts });
  }

  /**
   * 检查某物品的指定触发时机是否全部被次数限制锁定。
   * 返回 { blocked: boolean, reasons: string[] }
   * blocked=true 意味着该 trigger 下所有 activity 均已达到限制，本次使用无任何效果。
   */
  static _checkAllActivitiesBlocked(item, trigger, actor) {
    trigger = normalizeActivityTrigger(trigger);
    const acts = (item?.system?.activities ?? []).filter(a => normalizeActivityTrigger(a?.trigger) === trigger);
    if (acts.length === 0) return { blocked: false, reasons: [] };

    const reasons = [];
    let blockedCount = 0;

    for (const act of acts) {
      const limitType  = act.limit?.type;
      const limitCount = act.limit?.count ?? 0;
      if (!limitType || limitType === "unlimited" || limitCount <= 0) continue;

      const actKey = ClashManager._actCountKey(item, act, trigger);
      if (limitType === "perTurn") {
        const counts = actor?.getFlag?.("limbusCompany_FVTT", "turnFireCounts") ?? {};
        if ((counts[actKey] ?? 0) >= limitCount) {
          blockedCount++;
          reasons.push(`【${act.name || trigger}】本回合已使用 ${limitCount} 次`);
        }
      } else if (limitType === "perEncounter") {
        const counts = actor?.getFlag?.("limbusCompany_FVTT", "encounterFireCounts") ?? {};
        if ((counts[actKey] ?? 0) >= limitCount) {
          blockedCount++;
          reasons.push(`【${act.name || trigger}】本场对局已使用 ${limitCount} 次`);
        }
      }
    }

    // 所有有限制的 activity 都被锁定，且没有无限制的 activity
    const hasUnlimited = acts.some(a => !a.limit?.type || a.limit.type === "unlimited" || !(a.limit?.count > 0));
    const blocked = !hasUnlimited && blockedCount === acts.length;
    return { blocked, reasons };
  }

  /** 反应使用技能保留原来的攻守双方，便于指定追击对象。 */
  static async _useReactionSkill(eff, actor, attacker, defender) {
    let skillItem = null;
    if (eff?.skillRef === "name") {
      // 按名字在角色背包/技能列表中检索：比 UUID 更稳定（合集包提取后 UUID 会变，名字不变）
      const name = (eff.skillName ?? "").trim();
      if (!name) return;
      skillItem = (actor.items ?? []).find(it => it.type === "skill" && it.name === name) ?? null;
      if (!skillItem) {
        ui.notifications.warn(`反应：背包中找不到技能【${name}】`);
        return;
      }
    } else {
      // 标签+等级
      const tag = (eff?.skillTag ?? "").trim();
      const lv  = parseInt(eff?.skillLevel) || 0;
      if (!tag) return;
      skillItem = ClashManager._findSkillByTagLevel(actor, tag, lv);
      if (!skillItem) {
        ui.notifications.warn(`反应：背包中找不到标签为【${tag}】${lv > 0 ? ` Lv.${lv}` : ""}的技能`);
        return;
      }
    }
    // 守备技能：触发其"使用时" Activities，不发起对抗
    if (skillItem.system?.type === "defense") {
      // 不传 _actMsgs：这里没有卡可挂，让它自己单独发一条
      //（传空数组等于把消息收进去再扔掉）
      await ClashManager._applyActivities(skillItem, "使用时", {
        owner: actor, atkActor: actor, defActor: defender ?? attacker,
        _fireCounts: {},
      });
      return;
    }
    // 非守备技能：发起对抗（反应触发，不消耗行动值：临时置 AP 为足够大再还原）
    // reactTarget 决定这一击打谁：
    //   defender（默认）＝触发者攻击的那个目标（例如友方打谁我就补刀谁）
    //   attacker        ＝触发这次反应的人本身
    //   none            ＝不指定，谁都能响应
    const curAP = actor.system?.ap?.value ?? 0;
    if (curAP <= 0) await ClashManager._safeDocUpdate(actor, { "system.ap.value": 1 });
    const reactTarget = eff?.reactTarget ?? "defender";
    let tgtId = "";
    if (reactTarget === "defender") tgtId = defender?.id ?? "";
    else if (reactTarget === "attacker") tgtId = attacker?.id ?? "";
    // 指定目标不能是自己，否则发出的对抗卡没人能响应
    if (tgtId === actor.id) tgtId = "";
    await ClashManager.showInitiateDialog(actor, skillItem, -2, tgtId);
    return;
  }

  /* ─── Socket 消息处理：由主入口统一注册单一监听器后调用 ─────────────── */

  /** 处理 socket 消息（clashResolve / activityActivate / reactionCheck） */
  static async handleSocketMsg(msg) {
    // 反应检查广播：所有客户端均处理，各自只弹出自己拥有控制权的 actor 的对话框
    if (msg.type === "coverOffer") {
      await ClashManager._checkCoverDefense(msg.msgId, msg.initFlags);
      return;
    }

    if (msg.type === "reactionCheck") {
      await ClashManager._checkAndOfferReactions(ClashManager._reactionActors(msg.data ?? {}));
      return;
    }

    // 玩家无权限时委托 GM 替目标角色更换恐慌卡（要在别人身上建嵌入文档）
    if (msg.type === "gmPanicSwap") {
      if (!game.user.isGM) return;
      try {
        const actor = msg.actorId ? game.actors.get(msg.actorId) : null;
        const src   = msg.srcUuid ? await fromUuid(msg.srcUuid) : null;
        if (actor && src) await ClashManager.swapPanicCard(actor, msg.slot, src);
      } catch (err) {
        console.error("[ClashManager] gmPanicSwap 失败:", err);
      }
      return;
    }

    // 玩家无权限时委托 GM 执行文档删除（与 gmDocUpdate 成对）
    if (msg.type === "gmDocDelete") {
      if (!game.user.isGM) return;
      try {
        const doc = msg.uuid ? await fromUuid(msg.uuid) : null;
        if (doc) await doc.delete();
      } catch (err) {
        console.error("[ClashManager] gmDocDelete 失败:", err);
      }
      return;
    }

    // 玩家无权限时委托 GM 删除文档（例：营地仓库里的配方表用完即焚）
    if (msg.type === "gmDocDelete") {
      if (!game.user.isGM) return;
      try {
        const doc = msg.uuid ? await fromUuid(msg.uuid) : null;
        if (doc) await doc.delete();
      } catch (err) {
        console.error("[ClashManager] gmDocDelete 失败:", err);
      }
      return;
    }

    // 玩家无权限时委托 GM 执行任意文档更新（跨所有权 Actor/Item 写入）
    if (msg.type === "gmDocUpdate") {
      if (!game.user.isGM) return;
      try {
        const doc = msg.uuid ? await fromUuid(msg.uuid) : null;
        if (doc) await doc.update(msg.data, msg.options ?? {});
      } catch (err) {
        console.error("[ClashManager] gmDocUpdate 失败:", err);
      }
      return;
    }

    // 玩家委托 GM 推进战斗轮次（Combat 文档玩家无写权限）
    // 由快捷 HUD 的"下个回合"按钮发起；GM 侧再次校验确实轮到该玩家控制的角色，
    // 防止其他客户端伪造消息抢跳回合。
    if (msg.type === "gmNextTurn") {
      if (!game.user.isGM) return;
      const combat = msg.combatId ? game.combats.get(msg.combatId) : game.combat;
      if (!combat?.started) return;
      const sender = msg.userId ? game.users.get(msg.userId) : null;
      const cur    = combat.combatant?.actor;
      if (!sender || !cur?.testUserPermission?.(sender, "OWNER")) {
        console.warn("[ClashManager] gmNextTurn: 发起者并非当前行动角色的拥有者，已忽略");
        return;
      }
      try {
        await combat.nextTurn();
      } catch (err) {
        console.error("[ClashManager] gmNextTurn 失败:", err);
      }
      return;
    }

    // 玩家委托GM执行物品 [使用时] Activity（群体目标需GM权限更新其他Actor）
    if (msg.type === "activityActivate") {
      if (!game.user.isGM) return;
      const actor = game.actors.get(msg.actorId);
      const item  = actor?.items.get(msg.itemId);
      if (!actor || !item) return;
      await ClashManager._applyActivities(item, msg.trigger ?? "使用时", {
        owner: actor, atkActor: actor, defActor: null, _fireCounts: {},
      });
      return;
    }

    if (msg.type !== "clashResolve") return;
    console.log("[ClashManager] 收到 clashResolve socket 消息 | isGM:", game.user.isGM, "| data:", msg.data);
    if (!game.user.isGM) return;
    try {
      const { defActorId, defItemId, defRollTotal, defRollData, defFormula, initMsgId, initFlags, slotIdx } = msg.data;
      const defActor = game.actors.get(defActorId);
      const defItem  = defActor?.items.get(defItemId);
      if (!defActor || !defItem) {
        console.error("[ClashManager] clashResolve: 找不到 defActor/defItem", { defActorId, defItemId });
        ui.notifications?.error("对抗结算出错：找不到角色或技能，请检查控制台");
        return;
      }
      console.log("[ClashManager] GM 开始执行对抗结算 | defActor:", defActor.name, "| defItem:", defItem.name);
      // 重建只含 total 的 roll 代理对象（结算流程仅使用 .total）
      // 有完整骰子数据就重建真 Roll（DiceSoNice 需要），否则退回只含 total 的替身
      let defRoll = { total: defRollTotal };
      if (defRollData) {
        try { defRoll = Roll.fromJSON(JSON.stringify(defRollData)); }
        catch (err) { console.warn("[ClashManager] 防守骰重建失败，退回替身对象:", err); }
      }
      await ClashManager._sendResponseAndResolve(
        defActor, defItem, defRoll, defFormula, initMsgId, initFlags, slotIdx ?? -1
      );
    } catch (err) {
      console.error("[ClashManager] clashResolve 结算出错:", err);
      ui.notifications?.error("对抗结算出错，请检查控制台日志");
    }
  }
}
