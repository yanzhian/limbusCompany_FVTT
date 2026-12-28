import test from 'node:test';
import assert from 'node:assert/strict';
import { defaults, timings, score, layout, wingWidth, total } from '../tools/clash-hud-preview/timeline.mjs';

test('拼点面板按每骰落定时间加值，回拖不改变骰子结果', () => {
  const plan = timings(defaults);
  const read = (t) => defaults.map((row) => score(row, t, plan).value);
  assert.deepEqual(read(plan.hit), [22, 17]);
  assert.deepEqual(read(plan.marks[0] - 1), [12, 8]);
  assert.deepEqual(read(plan.marks[0]), [16, 11]);
  assert.deepEqual(read(plan.marks[1]), [22, 13]);
  assert.deepEqual(read(plan.marks[2]), defaults.map(total));
  assert.deepEqual(
    score(defaults[1], plan.final, plan).dice.map((d) => d.number),
    [3, 2, 4],
  );
});

test('横向各在正上方，竖向上左下右，长名六骰面板不会被画布裁切', () => {
  const pair = defaults.map((row) => ({
    ...row,
    name: '用于测试显示范围的长技能名称',
    rolls: [1, 2, 3, 4, 5, 6],
  }));
  for (const [w, h] of [
    [1366, 644],
    [570, 658],
    [390, 683],
    [1000, 288],
  ]) {
    for (const vertical of [true, false])
      for (const zoom of [0.75, 1.25])
        for (const offset of [-30, 45]) {
          const slots = layout(w, h, vertical, zoom, offset, pair);
          if (vertical) assert.ok(slots[0].y < slots[1].y);
          for (const [i, s] of slots.entries()) {
            assert.ok(s.badgeY < s.y);
            if (vertical) assert.equal(Math.sign(s.badgeX - s.x), i === 0 ? -1 : 1);
            else assert.equal(s.badgeX, s.x);
            const end = s.badgeX + s.dir * (wingWidth(pair[i]) + 65) * s.scale;
            assert.ok(end > 0 && end < w);
            assert.ok(s.badgeY - 90 * s.scale >= 0);
          }
        }
  }
});
