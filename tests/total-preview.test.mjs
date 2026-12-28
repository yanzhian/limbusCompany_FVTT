import test from 'node:test';
import assert from 'node:assert/strict';
import { ClashTotalFX } from '../module/helpers/clash-total-fx.mjs';
import { totalPlan, totalFrame, bandGeometry } from '../tools/clash-hud-preview/total/timing.mjs';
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
      assert.equal(frame.tilt, 0);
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
    assert.equal(sample(plan.start).tilt, 0);
    assert.ok(sample(plan.start + 200).tilt > 0 && sample(plan.start + 200).tilt < 1);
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
    assert.equal(sample(plan.end).tilt, 0);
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
      const flat = bandGeometry(w, h, 0, angle);
      const cut = bandGeometry(w, h, 1, angle);
      assert.equal(flat.rad, 0);
      assert.ok(flat.inset > 0 && flat.inset < cut.inset);
      assert.ok(cut.inset < h / 2);
      assert.equal(cut.rad, (angle * Math.PI) / 180);
    }
  }
});
