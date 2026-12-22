import { checkPrompt, bindCheckPrompt } from "./check-prompt.mjs";
import { clampSanity } from "./sanity.mjs";
/**
 * dice.mjs — 鉴定（属性检定）系统
 *
 * 提供交互式鉴定弹窗和聊天框结果卡片。
 * 由 actor-sheet.mjs 的 _onAttributeCheck 动态导入。
 *
 * 规则（规则书 §2.1）：
 *   - 硬币数 = 属性值 + 加值修正（最少 2 枚）
 *   - 每枚硬币投 1d100，结果 < 50 + 当前理智值 = 正面
 *   - 正面数 > 难度等级 = 成功（相等算失败）
 */

const COIN_FACE = "systems/limbusCompany_FVTT/assets/icons/Base_icon/硬币_正面.webp";
const COIN_TAIL = "systems/limbusCompany_FVTT/assets/icons/Base_icon/硬币_反面.webp";



export class AttributeCheckDialog {

  /**
   * 显示鉴定弹窗
   * @param {LimbusActor} actor     - 执行鉴定的角色
   * @param {string}      attr      - 属性键名（str/agi/con/int/per/cha）
   * @param {number}      attrVal   - 当前属性值（决定投掷硬币数；正面判定看理智值）
   * @param {string}      label     - 属性中文名（显示用）
   */
  static async show(actor, attr, attrVal, label, observation = null) {
    return new Promise((resolve, reject) => {
      let readSettings;
      let submitted = false;
      new Dialog({
        title: `${label}鉴定`,
        content: checkPrompt(COIN_FACE, COIN_TAIL),
        render: html => {
          readSettings = bindCheckPrompt(html[0], COIN_FACE, COIN_TAIL);
        },
        buttons: {
          cancel: { label: "取消" },
          roll: {
            label: "鉴定",
            callback: () => {
              if (submitted) return;
              const { difficulty, bonus } = readSettings();
              submitted = true;
              AttributeCheckDialog._executeRoll(actor, label, attrVal, difficulty, bonus, attr === "per" ? observation : null)
                .then(resolve, reject);
            },
          },
        },
        default: "roll",
        close: () => { if (!submitted) resolve(); },
      }, {
        classes: ["dialog", "limbus-check-dialog-window"],
        width: 416,
      }).render(true);
    });
  }

  /* ─── 执行投掷并生成聊天消息 ─────────────────────────────── */

  static async _executeRoll(actor, label, attrVal, difficulty, bonus, observation = null) {
    const totalCoins = Math.max(2, attrVal + bonus);
    // 投掷时的当前理智值（不是上限）
    const sanity = clampSanity(actor.system?.sanity?.value);
    const threshold = 50 + sanity;

    // 每枚硬币：Roll 1d100，结果 < 50 + 当前理智值 = 正面
    const formula = Array.from({ length: totalCoins }, () => "1d100").join("+");
    const roll    = new Roll(formula);
    await roll.evaluate();

    // 统计每枚硬币结果
    let headCount   = 0;
    const coinResults = [];
    for (const term of roll.terms) {
      if (!term.results) continue;
      for (const r of term.results) {
        const isHeads = r.result < threshold;
        if (isHeads) headCount++;
        coinResults.push({ isHeads, value: r.result });
      }
    }

    // 仅同步已确定落面的 d2。与 diceSoNiceReady 注册的贴图顺序一致。
    if (game.dice3d) {
      try {
        const results = coinResults.map(({ isHeads }) => ({
          result: isHeads ? 2 : 1, active: true,
        }));
        const coins = new CONFIG.Dice.terms.d({ number: results.length, faces: 2, results });
        const displayRoll = Roll.fromTerms([coins]);
        await game.dice3d.showForRoll(displayRoll, game.user, true, null, false);
      } catch (error) {
        console.warn("鉴定硬币动画播放失败", error);
      }
    }

    // 判断结果（正面数 > 难度即成功，相等算失败）
    const success     = headCount > difficulty;
    const resultText  = success ? "成功" : "失败";
    const resultClass = success ? "result-success" : "result-fail";

    // 构建结果硬币行 HTML
    const coinRowHtml = coinResults
      .map(({ isHeads, value }) => {
        const src = isHeads ? COIN_FACE : COIN_TAIL;
        const tip = `${value} ${isHeads ? "<" : "≥"} ${threshold}（理智 ${sanity}）`;
        return `<img src="${src}" width="28" height="28" alt="${isHeads ? "正面" : "反面"}" title="${tip}" class="${isHeads ? "coin-heads" : "coin-tails"}">`;
      })
      .join("");

    // 查找关联玩家姓名
    const ownerUser  = game.users?.find(u => !u.isGM && u.character?.id === actor.id);
    const playerName = ownerUser?.name ?? actor.name ?? game.user?.name ?? "未知玩家";
    const actorImg   = actor.img || "icons/svg/mystery-man.svg";

    const chatContent = `
      <div class="limbus-check-card ${resultClass}">
        <div class="check-card-header">
          <img class="check-actor-avatar" src="${actorImg}" alt="${actor.name}">
          <div class="check-actor-info">
            <div class="check-title">${label}鉴定结果</div>
            <div class="check-player">${playerName}</div>
          </div>
        </div>
        <div class="check-gold-divider"></div>
        <div class="check-difficulty-text">
          难度等级 <span class="check-difficulty-num">${difficulty}</span>
        </div>
        <div class="check-result-text">${resultText}</div>
        <div class="check-coins-label">骰掷结果</div>
        <div class="check-coin-row">${coinRowHtml}</div>
        <div class="check-gold-divider"></div>
      </div>`;

    await ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor }),
      content: chatContent,
      ...(observation && success ? { flags: { limbusCompany_FVTT: {
        npcCheck: { actorId: observation.actorId, target: observation.target, heads: headCount, difficulty },
      } } } : {}),
      // 兼容 v13 (CHAT_MESSAGE_STYLES) 和旧版 (CHAT_MESSAGE_TYPES)
      type: CONST.CHAT_MESSAGE_STYLES?.OTHER
         ?? CONST.CHAT_MESSAGE_TYPES?.OTHER
         ?? 0,
    });
  }
}
