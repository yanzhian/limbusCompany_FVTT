// TOTAL、Token 动作与离线预览共用相对时长。重复交锋不会改变节奏。
export function clashTempo(mode) {
  return mode === "slow" ? 3 : mode === "fast" ? 1 / 3 : 1;
}

export function currentTempo() {
  return clashTempo(globalThis.game?.settings?.get?.("limbusCompany_FVTT", "clashTotalFxSpeed"));
}
