import test from 'node:test';
import assert from 'node:assert/strict';
import { ClashTotalFX } from '../module/helpers/clash-total-fx.mjs';
import {
  totalPlan,
  totalFrame,
  bandGeometry,
  rollPlan,
  withPower,
} from '../tools/clash-hud-preview/total/timing.mjs';
const label = ClashTotalFX.LABEL_DAMAGE;
const hits = [17, 15, 23];
test('普通拼点、单条重投与容量扩散保持水平，不显示 TOTAL 数字', () => {
  for (const [mode, event] of [
    ['clash', label],
    ['all', ''],
    ['all', '公式重投'],
    ['all', '容量扩散'],
  ]) {
    const plan = totalPlan(mode, event, label);
    for (const t of [0, ...plan.cues, plan.end]) {
      const frame = totalFrame(plan, t, hits);
      assert.equal(frame.band, t === plan.end ? null : 'clash');
      assert.equal(frame.opacity, 0);
      assert.equal(frame.inDamage, false);
    }
  }
});
test('只有伤害计算切斜，首次命中才显示 TOTAL，并可回拖重算', () => {
  for (const mode of ['all', 'damage']) {
    const plan = totalPlan(mode, label, label);
    const sample = (t) => totalFrame(plan, t, hits);
    assert.equal(plan.clashes.length, mode === 'all' ? 2 : 0);
    assert.equal(sample(plan.cutAt).band, null);
    assert.equal(sample(plan.cutAt + 160).band, 'damage');
    assert.equal(sample(plan.cutAt + 160).reveal, 0.5);
    assert.equal(sample(plan.hits[0] - 1).opacity, 0);
    assert.deepEqual(
      plan.hits.map((t) => sample(t).amount),
      [17, 32, 55],
    );
    assert.deepEqual(
      plan.hits.map((t) => sample(t).opacity),
      [1, 1, 1],
    );
    assert.equal(sample(plan.end - 200).opacity, 0);
    assert.equal(sample(plan.end).band, null);
    assert.equal(sample(plan.hits[1] - 1).amount, 17);
    assert.equal(totalFrame(plan, plan.hits[2], [0, 99, 99]).amount, 198);
  }
});
test('横向和窄屏的顶底金线对称，角落黑底不越过画面中心', () => {
  for (const [w, h] of [
    [1280, 604],
    [390, 685],
    [1920, 550],
  ]) {
    for (const angle of [13, 25, 32]) {
      const flat = bandGeometry(w, h, { band: 'clash', reveal: 1 }, angle);
      const cut = bandGeometry(w, h, { band: 'damage', reveal: 1 }, angle);
      assert.equal(flat.rad, 0);
      assert.ok(flat.inset > 0 && flat.inset < cut.inset);
      assert.ok(cut.inset < h / 2);
      assert.equal(cut.rad, (angle * Math.PI) / 180);
    }
  }
});

test('最后一次交锋立刻收回横线，留出空帧后斜线以固定角度独立进出', () => {
  const plan = totalPlan('all', label, label);
  const final = plan.clashes.at(-1);
  const sample = (t) => totalFrame(plan, t, hits);
  assert.equal(sample(plan.clashes[0] + 75).reveal, 1);
  assert.equal(sample(final).reveal, 1);
  assert.equal(sample(final + 75).reveal, 0.5);
  assert.equal(plan.flatOut, final + 150);
  assert.equal(plan.cutAt - plan.flatOut, 90);
  for (let t = plan.flatOut; t <= plan.cutAt; t++) {
    assert.equal(sample(t).band, null);
    assert.equal(sample(t).reveal, 0);
  }
  for (const angle of [13, 25, 32]) {
    for (let t = final; t < plan.end; t += 1000 / 60) {
      const frame = sample(t);
      const { rad } = bandGeometry(1280, 604, frame, angle);
      assert.equal(rad, t <= plan.cutAt ? 0 : (angle * Math.PI) / 180);
    }
  }
  assert.equal(sample(plan.end - 160).reveal, 0.5);
  assert.equal(sample(plan.cutAt + 320).reveal, 1);
  assert.equal(sample(final + 75).band, 'clash');
});

test('斜条与胜方同帧揭骰，回拖还原，命中后改为实际伤害', () => {
  const row = { base: 20, rolls: [3, 1, 4, 2, 3] };
  const plan = totalPlan('all', label, label);
  const clash = rollPlan([row], true, true);
  const sample = (t) => withPower(totalFrame(plan, t, hits), row, t - plan.start, clash);
  assert.equal(clash.marks[0], ClashTotalFX.DICE_WAIT_MS);
  assert.equal(
    clash.marks[1] - clash.marks[0],
    Math.round((ClashTotalFX.DIE_STEP_MS * ClashTotalFX.SPEED_BASE) / 1.5),
  );
  assert.equal(sample(plan.start + 999).amount, 20);
  assert.deepEqual(
    clash.marks.map((t) => sample(t + plan.start).amount),
    [23, 24, 28, 30, 33],
  );
  for (const t of clash.marks) {
    const frame = sample(t + plan.start + 45);
    assert.equal(frame.power, true);
    assert.equal(frame.rollRate, 1.5);
    assert.equal(frame.age, 45);
    assert.equal(frame.opacity, 1);
  }
  assert.equal(sample(plan.hits[0]).amount, 17);
  assert.equal(sample(plan.hits[0]).power, undefined);
  assert.equal(sample(plan.start + clash.marks[2]).amount, 28);
});
