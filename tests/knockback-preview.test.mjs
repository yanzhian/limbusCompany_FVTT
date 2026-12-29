import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sequence, scenes, sample, framing } from '../tools/knockback-preview/motion.mjs';
import { actionKey, baseSlot, sampleSet, selectSlot, readSet } from '../tools/knockback-preview/actions.mjs';
import { serializeSet } from '../tools/knockback-preview/library.mjs';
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
    assert.ok(Math.abs(r.release - r.hit - (r.solo ? 149 : 110)) < 1e-8);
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

test('双方按各自出手次数切换立绘，闪避无碰撞，防御不击退，追击切回移动', () => {
  const seq = sequence(scenes.drill);
  const [miss, block, reverse, guard, cross, final] = seq.list;
  const pair = (t) => [0, 1].map((i) => selectSlot(sampleSet(), actionKey(sample(seq, t), i)));
  assert.deepEqual(pair(0), [0, 0]);
  assert.deepEqual(pair(260), [1, 0]);
  assert.deepEqual(pair(miss.hit), [6, 2]);
  assert.deepEqual(pair(block.hit), [4, 6]);
  assert.deepEqual(pair(reverse.hit), [2, 7]);
  assert.deepEqual(pair(guard.hit), [7, 4]);
  assert.equal(miss.release, miss.hit);
  assert.equal(sample(seq, miss.hit).shake, 0);
  assert.ok(block.release > block.hit);
  for (const step of [miss, block, reverse, guard]) assert.deepEqual(step.start, step.end);
  assert.deepEqual(pair(cross.hit), [6, 6]);
  assert.deepEqual(pair(cross.release + 30), [6, 3]);
  assert.deepEqual(pair(cross.dash + 10), [1, 3]);
  assert.deepEqual(pair(final.hit), [7, 3]);
  assert.deepEqual(pair(final.release + 1), [7, 3]);
  assert.deepEqual(pair(seq.duration), [0, 0]);
  assert.deepEqual(pair(reverse.hit), [2, 7]);
});

test('配置可独立往返，基础动作留空沿用闲置，攻击按顺序跳过空图', () => {
  const set = sampleSet();
  set[1] = baseSlot();
  set.splice(7, 0, baseSlot());
  set.push({ ...baseSlot(), source: 'data:image/png;base64,QUJD', flip: true, x: 23, scale: 83 });
  const decoded = readSet(
    JSON.parse(JSON.stringify(serializeSet(set.map((slot) => ({ ...slot, image: {} }))))),
  );
  assert.deepEqual(decoded, set);
  assert.equal(selectSlot(decoded, 1), 0);
  const legacy = serializeSet(set);
  legacy.version = 1;
  legacy.actions.splice(5, 1);
  assert.deepEqual(readSet(legacy), set);
  assert.deepEqual(
    [6, 7, 8, 9, 10, 11].map((k) => selectSlot(decoded, k)),
    [6, 8, 9, 6, 8, 9],
  );
  assert.equal(selectSlot(decoded.slice(0, 6), 23), 0);
  for (const source of [null, 'sample:7', 'https://example.com/test.png', 'data:image/svg+xml;base64,QUJD']) {
    assert.throws(() => readSet(serializeSet([{ ...set[0], source }, ...set.slice(1)])));
  }
  assert.throws(() => readSet({ version: 1, actions: [] }));
});

test('镜头取景不随出手缩放，固定全景不跟随或震动，两者不改变结算', () => {
  for (const scene of Object.values(scenes)) {
    const held = sequence(scene, { fixed: true, shock: 100 });
    const free = sequence(scene);
    assert.deepEqual(held.list, free.list);
    const initial = framing(held, sample(held, 0), 6.45);
    const width = framing(free, sample(free, 0), 6.45).width;
    for (let t = 0; t < free.duration; t += 17) {
      const f = sample(held, t);
      const moving = sample(free, t);
      assert.equal(f.shake, 0);
      assert.ok(moving.shake <= 0.2);
      assert.deepEqual(f.actors, moving.actors);
      assert.deepEqual(framing(held, f, 6.45), initial);
      assert.equal(framing(free, moving, 6.45).width, width);
      for (const actor of f.actors) assert.ok(Math.abs(actor.x - initial.pan) < initial.width / 2);
    }
  }
});

test('连续拼点不改变动作时长，也不在追击与下次攻击之间闪回闲置', () => {
  const plan = sequence({ start: [-0.5, 0.5], rounds: Array.from({ length: 12 }, () => [15, 12]) });
  for (const step of plan.list) {
    assert.ok(Math.abs(step.finish - step.hit - (plan.list[0].finish - plan.list[0].hit)) < 1e-8);
    if (step.index) assert.equal(actionKey(sample(plan, step.begin), 0), 1);
    if (step.continues) assert.equal(actionKey(sample(plan, step.finish - 0.01), step.win), 1);
  }
});

test('所有场景的立绘均沿基线平移，高速击退不越过落点，碰撞停顿不漂移', () => {
  for (const scene of Object.values(scenes)) {
    const seq = sequence(scene);
    for (let t = 0; t <= seq.duration; t += 5) {
      const frame = sample(seq, t);
      for (const actor of frame.actors) assert.equal(actor.y, 0);
      const { step, actors } = frame;
      if (step.follow && t >= step.release && t <= step.land)
        assert.ok((step.end[step.lose] - actors[step.lose].x) * step.dir >= -1e-8);
    }
    for (const step of seq.list) {
      if (step.reaction) continue;
      const frame = sample(seq, step.hit);
      const mid = sample(seq, (step.hit + step.release) / 2);
      assert.deepEqual(
        frame.actors.map((a) => a.x),
        mid.actors.map((a) => a.x),
      );
    }
  }
});

test('命中随结算特效起手，目标接触时受伤，短 GIF 结束后不补播攻击', () => {
  const plan = sequence(scenes.chain);
  const final = plan.list.at(-1);
  const set = sampleSet();
  set[5] = { ...baseSlot(), source: 'hit.gif', image: { gif: { duration: 200 } } };
  const at = (offset, i = final.win) =>
    actionKey({ ...sample(plan, final.hit + offset), hitLead: 120 }, i, set);
  assert.equal(at(-121), 0);
  assert.equal(at(-120), 5);
  assert.equal(at(0), 5);
  assert.equal(at(0, final.lose), 3);
  assert.equal(at(80), 0);
});

test('WebM 配置仅接受命中和攻击，支持内嵌素材、服务器路径及旧版攻击索引', () => {
  const set = sampleSet();
  const video = { ...baseSlot(), source: 'data:video/webm;base64,QUJD', speed: 1.5 };
  set[5] = video;
  set[6] = video;
  const payload = serializeSet(set);
  assert.deepEqual(readSet(payload), set);
  const legacy = { version: 1, actions: [...payload.actions] };
  legacy.actions.splice(5, 1);
  assert.deepEqual(readSet(legacy)[6], video);
  set[5] = { ...video, source: 'worlds/test/命中.webm?t=4' };
  assert.throws(() => readSet(serializeSet(set)));
  assert.deepEqual(readSet(serializeSet(set), true)[5], set[5]);
  for (const i of [0, 1, 2, 3, 4]) {
    const invalid = set.slice();
    invalid[i] = video;
    assert.throws(() => readSet(serializeSet(invalid), true));
  }
  set[6] = { ...video, source: 'javascript:alert(0).webm' };
  assert.throws(() => readSet(serializeSet(set), true));
});
