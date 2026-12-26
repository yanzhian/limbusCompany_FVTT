import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sequence, scenes, sample } from '../tools/knockback-preview/motion.mjs';
import { ClashKnockback as K } from '../module/helpers/knockback.mjs';

test('示例取正式的击退档位，交换胜负后方向相反', () => {
  for (const score of [1, 9, 10, 19, 20, 29, 30, 60]) {
    for (const dir of [-1, 1]) {
      const count = K.cellsFor(score);
      const plan = sequence({ start: [-0.5, 0.5], rounds: [dir === 1 ? [score, 0] : [0, score]] });
      const r = plan.list[0];
      assert.equal(r.moved, count);
      assert.deepEqual(r.end, [-0.5 + count * dir, 0.5 + count * dir]);
      assert.deepEqual(
        sample(plan, plan.duration).actors.map((a) => a.x),
        r.end,
      );
    }
  }
});

test('双方先迎击，兵器交接后停顿，再击退和追击。决胜破币，伤害阶段不追击', () => {
  const plan = sequence(scenes.chain, { hold: 110 });
  assert.deepEqual(
    plan.list.map((r) => r.moved),
    [1, 2, 3, 2],
  );
  assert.deepEqual(
    plan.list.map((r) => r.broken),
    [false, false, true, false],
  );
  for (const [i, r] of plan.list.entries()) {
    assert.equal(r.release - r.hit, r.solo ? 149 : 110);
    assert.ok(r.release < r.land);
    if (i) assert.deepEqual(r.start, plan.list[i - 1].end);
    if (r.solo) {
      assert.equal(r.end[r.win], r.start[r.win]);
      assert.equal(r.contact, r.start[r.lose]);
      assert.equal(r.follow, false);
      continue;
    }
    const distance = (t) => {
      const [a, b] = sample(plan, t).actors;
      return b.x - a.x;
    };
    assert.ok(distance(r.hit - 140) > 1);
    assert.ok(distance(r.hit) < 1);
    assert.ok(distance(r.release - 1) < 1);
    assert.ok(distance(r.land) > 1.5);
    assert.equal(r.contact, (r.start[0] + r.start[1]) / 2);
    assert.ok(r.dash > r.release && r.arrive > r.land);
    assert.equal(r.end[1] - r.end[0], 1);
  }
});
test('任意进度重放不漂移，碰墙时没有一帧把中心推过最后一格', () => {
  for (const wall of [1, 2, 3]) {
    const plan = sequence({ ...scenes.wall, wall });
    const r = plan.list[0];
    assert.ok(r.wall);
    assert.equal(r.moved, wall - 1);
    assert.equal(sample(plan, r.land).label, '震颤引爆');
    for (let t = 0; t < plan.duration; t += 7) {
      const f = sample(plan, t);
      assert.ok(f.actors[1].x <= wall - 0.5);
      assert.ok(f.actors[0].x < f.actors[1].x);
    }
    const b = sample(plan, r.land + 24);
    sample(plan, Math.floor(r.hit / 2));
    assert.deepEqual(sample(plan, r.land + 24), b);
  }
});
test('平局与低点数有动作但不换格，远程不追击，原版对照与新版最终落点一致', () => {
  const [tie, low] = sequence(scenes.tie).list;
  for (const r of [tie, low]) assert.deepEqual(r.end, r.start);
  const ranged = sequence(scenes.shot).list[0];
  assert.equal(ranged.follow, false);
  assert.equal(ranged.end[0], ranged.start[0]);
  for (const scene of Object.values(scenes)) {
    const base = sequence(scene, { original: true });
    const custom = sequence(scene, { hold: 0, flight: 120, chase: 80, lunge: 140, wind: 70, shock: 0 });
    assert.deepEqual(
      custom.list.map((r) => r.end),
      base.list.map((r) => r.end),
    );
    for (let t = 0; t <= custom.duration; t += 11) {
      const f = sample(custom, t);
      assert.ok(f.actors.every((a) => Object.values(a).every(Number.isFinite)));
      assert.equal(f.shake, 0);
    }
  }
});
