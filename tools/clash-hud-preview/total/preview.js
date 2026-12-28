let mode = 'all';
const modes = document.querySelectorAll('[data-mode]');
const hits = [...form.querySelectorAll('input[type=number]')];
function makePlan() {
  return totalPlan(mode, mode === 'clash' ? '' : damageLabel, damageLabel);
}
function selectMode(next) {
  mode = next;
  for (const button of modes) button.setAttribute('aria-pressed', button.dataset.mode === mode);
  replay();
}
function render() {
  if (!w || !h) return;
  const winner = +by('winner').value;
  const amounts = hits.map((field) => Math.max(0, Math.min(99, Math.floor(+field.value))));
  const frame = totalFrame(plan, time, amounts);
  const showDamage = frame.inDamage || frame.band === 'damage';
  const damageReveal = showDamage ? frame.reveal : 0;
  const second = time >= 3160 || frame.inDamage;
  const rounds = defaults.map((row, i) => ({
    ...row,
    ap: i === winner ? 3 : second ? 0 : 1,
    diceType: i === winner ? row.diceType : 'default',
    base: i === winner ? 12 : 8,
    rolls:
      i === winner
        ? i === 0
          ? [4, 6]
          : [3, 4, 3]
        : i === 0
          ? second
            ? [4, 3]
            : [4, 5]
          : second
            ? [1, 3, 3]
            : [3, 2, 4],
  }));
  const turn = second ? 1 : 0;
  const since = frame.inDamage ? 2510 + time - plan.start : time - (second ? 3160 : 0);
  const clash = {
    marks: second ? [540, 750, 960] : [780, 1260, 1740],
    final: frame.inDamage ? 1180 : plan.clashes[turn] - (second ? 3160 : 0),
    loser: 1 - winner,
  };
  const strike = frame.inDamage
    ? (plan.hits.find((at) => time < at + 610) ?? plan.hits.at(-1))
    : plan.clashes[turn];
  const u = time - strike;
  const slots = layout(w, h, false, 1, -10, rounds);
  const unit = slots[0].unit;
  g.clearRect(0, 0, w, h);
  embers(g, w, h, time);
  rect(g, 0, 0, w, h, 'rgba(5,2,5,' + 0.24 * damageReveal + ')');
  slots.forEach((slot, i) => {
    const wins = i === winner;
    // Bring the attacker's blade up to the target without moving the camera.
    const dash = ease((u + 310) / 250) - ease((u - 85) / 390);
    slot.x -= slot.dir * unit * dash * (frame.inDamage ? (wins ? 185 : 0) : 42);
    slot.damage = wins ? 0 : frame.amount;
    slot.receiving = frame.inDamage && !wins;
    token(g, slot, i, u, time, wins, false);
  });
  g.save();
  g.translate(w / 2 + (frame.inDamage ? (winner === 0 ? 1 : -1) * 127 * unit : 0), h / 2 + 55 * unit);
  g.scale(unit, unit);
  impact(g, 0, 0, u);
  g.restore();
  if (by('hud').checked)
    slots.forEach((slot, i) => {
      if (showDamage && i !== winner) return;
      slot.badgeX -= slot.dir * damageReveal * 88 * unit;
      slot.badgeY += damageReveal * 23 * unit;
      badge(g, slot, rounds[i], since, clash, i === winner);
    });
  drawBands(frame, winner);
  updateProgress();
  by('phase').textContent = showDamage
    ? frame.count
      ? '伤害结算 · 第 ' + frame.count + ' 击'
      : '伤害结算 · 切入'
    : '普通拼点 · 第 ' + (turn + 1) + ' 次交锋';
}
function settings() {
  for (const [id, suffix] of [
    ['angle', '°'],
    ['size', '%'],
    ['weight', ''],
  ]) {
    by(id).nextElementSibling.textContent = by(id).value + suffix;
  }
  render();
}
for (const button of modes) button.onclick = () => selectMode(button.dataset.mode);
form.oninput = settings;
form.onsubmit = (e) => {
  e.preventDefault();
  toggleDrawer(false);
  selectMode('damage');
};
form.onreset = () => queueMicrotask(settings);
settings();
start();
