// 每个基础技能槽只有一张来源卡。当前手牌和下一包都引用它；
// 即使同一技能跨两包同时出现，转换或还原也只需要改一次。
export class CombatBag {
  constructor(basic) {
    this.cards = basic.map((id, idx) => ({idx, id})).filter(card => card.id);
    this.hand = this.shuffle().slice(0, 6);
    this.drawPile = this.shuffle();
  }

  shuffle() {
    return [...this.cards].sort(() => Math.random() - 0.5);
  }

  // HUD、战斗栏和对抗消耗预检查都按原来的 ID 顺序读取。
  get equipped() { return this.cards.map(card => card.id); }
  get slots() { return this.hand.map(card => card.id); }
  get pool() { return this.drawPile.map(card => card.id); }

  advance(index) {
    if (!this.hand[index]) return;
    if (!this.drawPile.length) this.drawPile = this.shuffle();
    this.hand.splice(index, 1);
    this.hand.push(this.drawPile.shift());
  }

  // 初次点击时，HUD 还显示装备顺序，把点击的那一格放回它原来的位置。
  align(index, id) {
    const from = this.hand.findIndex(card => card.idx === index && card.id === id);
    if (from < 0) return -1;
    // 例如仅装备第 2 格，抽牌时会跳过空格，实际可消耗的位置是第 1 格。
    const target = Math.min(index, this.hand.length - 1);
    [this.hand[from], this.hand[target]] = [this.hand[target], this.hand[from]];
    return target;
  }

  syncSlots(basic, indices) {
    let changed = false;
    for (const card of this.cards) {
      const id = basic[card.idx];
      if (indices.includes(card.idx) && id && card.id !== id) {
        card.id = id;
        changed = true;
      }
    }
    return changed;
  }
}
