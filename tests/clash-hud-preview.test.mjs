import test from 'node:test';
import assert from 'node:assert/strict';
import { ClashTotalFX } from '../module/helpers/clash-total-fx.mjs';
import {
  actionCoins,
  defaults,
  timings,
  score,
  layout,
  wingWidth,
  total,
} from '../tools/clash-hud-preview/timeline.mjs';

test('拼点面板按每骰落定时间加值，回拖不改变骰子结果', () => {
  const plan = timings(defaults);
  const read = (t) => defaults.map((row) => score(row, t, plan).value);
  assert.deepEqual(read(plan.hit), [22, 17]);
  assert.deepEqual(read(plan.marks[0] - 1), [12, 8]);
  assert.deepEqual(read(plan.marks[0]), [16, 11]);
  assert.deepEqual(read(plan.marks[1]), [22, 13]);
  assert.deepEqual(read(plan.marks[2]), defaults.map(total));
  const remaining = (t) => defaults.map((row) => score(row, t, plan).remaining);
  assert.deepEqual(remaining(plan.marks[0] - 1), [2, 3]);
  assert.deepEqual(remaining(plan.marks[1]), [0, 1]);
  assert.deepEqual(remaining(plan.marks[2]), [0, 0]);
});

test('行动值独立于骰数，败方普通币按 TOTAL 时长闪动并消失，回拖时还原', () => {
  const plan = timings(defaults);
  const read = (t) => actionCoins(defaults[1], 1, t, plan, ClashTotalFX.BREAK_MS);
  const before = { count: 3, dim: false, shatter: null };
  assert.deepEqual(read(plan.final - 1), before);
  assert.deepEqual(read(plan.final + ClashTotalFX.BREAK_MS / 2), { ...before, shatter: 0.5 });
  assert.deepEqual(read(plan.final + ClashTotalFX.BREAK_MS), { ...before, count: 2 });
  assert.deepEqual(read(plan.marks[0]), before);
  assert.deepEqual(actionCoins(defaults[0], 0, plan.hit, plan, ClashTotalFX.BREAK_MS), {
    ...before,
    count: 1,
  });
});

test('不可摧毁的末枚行动币变暗留场，行动值为零时无碎币动画', () => {
  const pair = [defaults[0], { ...defaults[1], base: 30 }];
  const plan = timings(pair);
  const read = (ap, t) => actionCoins({ ...pair[0], ap }, 0, t, plan, ClashTotalFX.BREAK_MS);
  assert.deepEqual(read(12, plan.hit), { count: 12, dim: true, shatter: null });
  assert.deepEqual(read(0, plan.final), { count: 0, dim: false, shatter: null });
  assert.deepEqual(read(0, plan.hit), { count: 0, dim: false, shatter: null });
});

test('平局和一次定输赢的防守不碎币', () => {
  assert.equal(timings([defaults[0], { ...defaults[1], base: 13 }]).loser, -1);
  for (const category of ['block', 'counter', 'dodge']) {
    assert.equal(timings([defaults[0], { ...defaults[1], category }]).loser, -1);
  }
});

test('横向各在正上方，竖向上左下右，长名六骰和十二枚行动币不会被画布裁切', () => {
  const pair = defaults.map((row) => ({
    ...row,
    name: '用于测试显示范围的长技能名称',
    ap: 12,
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

test('所有骰数在默认档均间隔 168 毫秒，首骰和判胜动画不变', () => {
  const light = defaults.map((row) => ({ ...row, rolls: [1, 2] }));
  const standard = timings(light);
  const fast = timings(defaults);
  assert.deepEqual(standard.marks, [1000, 1168]);
  assert.deepEqual(fast.marks, [1000, 1168, 1336]);
  assert.deepEqual(timings([...defaults].reverse()).marks, fast.marks);
  assert.equal(score(light[0], 1167, standard).pop, 0);
  assert.equal(score(light[0], 1060, standard).pop, score(defaults[0], 1060, fast).pop);
  assert.equal(
    score(light[0], standard.final + 90, standard).flash,
    score(defaults[0], fast.final + 90, fast).flash,
  );
});
