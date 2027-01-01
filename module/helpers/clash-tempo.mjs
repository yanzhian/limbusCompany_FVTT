// TOTAL、Token 动作与离线预览共用相对时长。重复交锋不会改变节奏。
export function clashTempo(mode) {
  return mode === "slow" ? 3 : mode === "fast" ? 1 / 3 : 1;
}

export function currentTempo() {
  return clashTempo(globalThis.game?.settings?.get?.("limbusCompany_FVTT", "clashTotalFxSpeed"));
}

// 所有骰数共用这一倍率，仅缩短逐骰间隔和数字弹跳。
export const DICE_RATE = 1.5;
