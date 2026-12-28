function badge(g, slot, row, t, plan, win) {
  const state = score(row, t, plan);
  if (t < lead - 90) state.value = Math.floor((t / 40) * 3) % 10;
  state.coins = actionCoins(row, slot.dir < 0 ? 0 : 1, t, plan, breakMs);
  state.wonAt = win ? plan.final : Infinity;
  paintBadge(g, slot, row, t, state, { sins, categories, coinImages });
}
