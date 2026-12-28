// TOTAL、Token 动作与离线预览共用相对时长。重复交锋不会改变节奏。
export function clashTempo(mode) {
  return mode === "slow" ? 3 : mode === "fast" ? 1 / 3 : 1;
}

export function currentTempo() {
  return clashTempo(globalThis.game?.settings?.get?.("limbusCompany_FVTT", "clashTotalFxSpeed"));
}

// 按本轮初始骰数统一定速。只影响逐骰显示，剩余骰数和连击次数不改变倍率。
export function dicePlaybackRate(...counts) {
  return counts.some((count) => count >= 3) ? 1.5 : 1;
}
