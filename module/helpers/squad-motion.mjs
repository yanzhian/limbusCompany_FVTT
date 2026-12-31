// 队伍 1 的第一行位于底部。只对进出场的行做平移，原地更新数值不影响当前动画。
export function slideSquad(rows, opening, reduced = false) {
  const ordered = opening ? [...rows] : [...rows].reverse();
  const duration = reduced ? 95 : 230;
  const gap = reduced ? 24 : 78;
  return ordered.map((row, index) => {
    const home = { transform: "translateX(0)", opacity: 1 };
    const away = { transform: reduced ? "translateX(-10px)" : "translateX(calc(-100% - 145px))", opacity: 0 };
    return row.animate(opening ? [away, home] : [home, away], {
      delay: gap * index,
      duration,
      fill: "both",
      easing: opening ? "cubic-bezier(.16,.8,.24,1)" : "cubic-bezier(.57,.02,.9,.47)",
    });
  });
}

export class SquadTransition {
  animations = new Set();

  cancel() {
    for (const animation of this.animations) animation.cancel();
    this.animations.clear();
  }

  async play(rows, opening, complete, reduced = false) {
    const batch = slideSquad(rows, opening, reduced);
    for (const animation of batch) this.animations.add(animation);
    try {
      await Promise.all(batch.map((animation) => animation.finished));
      if (batch.every((animation) => this.animations.has(animation))) complete?.();
    } catch (error) {
      if (error.name !== "AbortError") throw error;
    } finally {
      for (const animation of batch) {
        this.animations.delete(animation);
        animation.cancel();
      }
    }
  }
}
