import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { randomUUID } from 'node:crypto';
import { canPlace, autoPlace } from '../module/helpers/grid-layout.mjs';
import { openRemains, panelOnOpen } from '../tools/npc-preview/session.mjs';

import { newObservation, observe, disclosed, revealDamage } from '../tools/npc-preview/observation.mjs';

const load = (file) => readFileSync(new URL('../tools/' + file, import.meta.url), 'utf8');
const { sampleNPC, arrange } = runInNewContext(
  [
    load('camp-preview/catalog.js'),
    load('merchant-preview/market.js'),
    load('npc-preview/data.js'),
    '({sampleNPC,arrange})',
  ].join('\n'),
  {
    newObservation,
    crypto: { randomUUID },
    autoPlace,
    canPlace,
    art: {},
    ART: {},
    Handlebars: { registerHelper() {} },
  },
);

test('NPC 扣血时不转移库存，重新打开时才按最终体力选择面板', () => {
  const npc = sampleNPC();
  const old = npc.items;
  npc.system.hp.value = 0;
  assert.equal(npc.loot, undefined);
  npc.system.hp.value = 1;
  assert.equal(panelOnOpen(npc), 'character');
  assert.throws(() => openRemains(npc, {}, arrange));
  assert.equal(npc.items, old);
});

test('死亡 NPC 的装备、堆叠、容器、眼只转移一次，已拾取物品不会重生', () => {
  const npc = sampleNPC();
  npc.system.hp.value = 0;
  assert.equal(panelOnOpen(npc), 'loot');
  const count = (items) => Object.fromEntries(items.map((p) => [p.id, [p.key, p.q, count(p.inside)]]));
  const before = count(npc.items);
  const loot = openRemains(npc, { items: [{}], coins: 123 }, arrange);
  assert.deepEqual(count(loot.items), before);
  assert.equal(loot.coins, 3311);
  assert.ok(loot.items.every((p) => !p.worn && p.slot == null && p.known === false));
  assert.equal(npc.items.length, 0);
  assert.equal(npc.system.currency, 0);
  const taken = loot.items.shift();
  loot.items[0].known = true;
  loot.coins -= 100;
  const again = openRemains(JSON.parse(JSON.stringify(npc)), {}, arrange);
  assert.ok(!again.items.some((p) => p.id === taken.id));
  assert.ok(again.items[0].known);
  assert.equal(again.coins, 3211);
});

test('空背包与溢出背包均无示例箱物品混入或截断', () => {
  for (const copies of [0, 6]) {
    const npc = sampleNPC();
    npc.items = Array.from({ length: copies }, () => sampleNPC().items).flat();
    npc.system.hp.value = 0;
    const loot = openRemains(npc, { items: [{}] }, arrange);
    assert.equal(loot.items.length, copies * 8);
    for (const [i, p] of loot.items.entries()) {
      assert.ok(canPlace(loot.items, p.x, p.y, p.w, p.h, loot.cols, loot.rows, { excludeIdx: i }));
    }
  }
});

test('非理智生物只在实际受伤时揭露对应的物理和罪孽抗性，重复伤害不升级', () => {
  const npc = sampleNPC();
  const allowed = ['slash', 'blunt', 'wrath'];
  assert.equal(npc.nonRational, true);
  assert.deepEqual(npc.observation, { level: 1, known: [] });
  assert.ok(allowed.every((key) => !disclosed(npc, key)));
  assert.deepEqual(revealDamage(npc, 0, ['slash'], allowed), []);
  assert.deepEqual(revealDamage(npc, 5, ['slash', 'wrath', 'slash', null, 's0'], allowed), ['slash', 'wrath']);
  assert.deepEqual(revealDamage(npc, 3, ['wrath'], allowed), []);
  assert.deepEqual(npc.observation, { level: 1, known: ['slash', 'wrath'] });
  assert.equal(disclosed(npc, 'blunt'), false);
  assert.equal(disclosed(npc, 's0'), false);
});

test('感知失败不变，成功只揭露一项未公开信息，Ⅳ 级公开全部抗性、装备与技能', () => {
  const npc = sampleNPC();
  const weapon = npc.items[1].id;
  const ids = ['slash', 'wrath', weapon, weapon, 's0', 's0', 'blunt', npc.items[0].id, 's1'];
  revealDamage(npc, 2, ['slash'], ['slash']);
  assert.deepEqual(observe(npc, false, ids, weapon), []);
  assert.deepEqual(npc.observation, { level: 1, known: ['slash'] });
  assert.deepEqual(observe(npc, true, ids, weapon), [weapon]);
  assert.equal(npc.observation.level, 2);
  assert.equal(disclosed(npc, weapon), true);
  assert.equal(disclosed(npc, 's0'), false);
  assert.deepEqual(
    observe(npc, true, ids, null, () => 0.25),
    ['s0'],
  );
  assert.deepEqual(npc.observation, { level: 3, known: ['slash', weapon, 's0'] });
  assert.deepEqual(observe(npc, true, ids), ['wrath', 'blunt', npc.items[0].id, 's1']);
  assert.equal(npc.observation.level, 4);
  assert.ok(ids.every((id) => disclosed(npc, id)));
  assert.equal(disclosed(npc, 'new-equipment'), true);
  assert.deepEqual(observe(npc, true, ids), []);
  assert.equal(npc.observation.level, 4);
});

test('切换普通 NPC 不受观察限制，保留非理智模式下已揭露的条目', () => {
  const npc = sampleNPC();
  const ids = ['wrath', 's0', 's1'];
  observe(npc, true, ids, 's1');
  npc.nonRational = false;
  assert.ok(ids.every((id) => disclosed(npc, id)));
  assert.deepEqual(revealDamage(npc, 10, ['wrath'], ['wrath']), []);
  assert.deepEqual(observe(npc, true, ids), []);
  npc.nonRational = true;
  assert.deepEqual(npc.observation, { level: 2, known: ['s1'] });
  assert.equal(disclosed(npc, 'wrath'), false);
  assert.equal(disclosed(npc, 's0'), false);
  assert.equal(disclosed(npc, 's1'), true);
});
