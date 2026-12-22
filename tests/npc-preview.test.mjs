import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { randomUUID } from 'node:crypto';
import { canPlace, autoPlace } from '../module/helpers/grid-layout.mjs';
import { openRemains, panelOnOpen } from '../tools/npc-preview/session.mjs';

const load = (file) => readFileSync(new URL('../tools/' + file, import.meta.url), 'utf8');
const { sampleNPC, arrange } = runInNewContext(
  [
    load('camp-preview/catalog.js'),
    load('merchant-preview/market.js'),
    load('npc-preview/data.js'),
    '({sampleNPC,arrange})',
  ].join('\n'),
  { crypto: { randomUUID }, autoPlace, canPlace, art: {}, ART: {}, Handlebars: { registerHelper() {} } },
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
