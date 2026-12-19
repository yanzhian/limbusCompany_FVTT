import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { randomUUID } from 'node:crypto';
import { canPlace, autoPlace } from '../module/helpers/grid-layout.mjs';

const load = name => readFileSync(new URL('../tools/' + name, import.meta.url), 'utf8');
const { sampleMarket, prepareTrade, arrange } = runInNewContext(
  [load('camp-preview/catalog.js'), load('merchant-preview/market.js'),
    '({sampleMarket, prepareTrade, arrange})'].join('\n'),
  { crypto: { randomUUID }, structuredClone, canPlace, autoPlace }
);
function valid(items, cols, rows) {
  for (const [i,p] of items.entries()) {
    assert.ok(canPlace(items,p.x,p.y,p.w,p.h,cols,rows,{excludeIdx:i}),p.key);
  }
}
const line = (actor,side,key,qty=1) => ({id:actor.items.find(i=>i.key===key).id,side,qty});

test('离线商人的多行货架按实际尺寸占格，背包与不同商人的库存独立', () => {
  const { vendors,players } = sampleMarket();
  for (const vendor of vendors) {
    valid(vendor.items,vendor.cols,vendor.rows);
    valid(arrange(vendor.items,7,14),7,14);
  }
  for (const player of players) valid(player.items,5,8);
  assert.ok(vendors[0].items.some(p=>p.y>=8));
  assert.equal(new Set(vendors.map(v=>v.items)).size,vendors.length);
});

test('买卖混合清单只折扣买入价，分堆后保留来源，报价时不写入库存', () => {
  const { vendors:[v], players:[p] }=sampleMarket();
  const before=JSON.stringify([v,p]);
  const plan=prepareTrade(v,p,[line(v,'shop','fire'),line(p,'bag','wire')]);
  assert.equal(plan.cost,1344);
  assert.equal(plan.income,30);
  assert.equal(plan.bag.find(i=>i.key==='wire').q,1);
  assert.equal(plan.shop.filter(i=>i.key==='wire').length,2);
  assert.ok(plan.bag.some(i=>i.key==='fire'));
  assert.ok(!plan.shop.some(i=>i.key==='fire'));
  assert.equal(JSON.stringify([v,p]),before);
  valid(plan.shop,5,v.rows);
  valid(plan.bag,5,200);
});

test('允许把物品卖到第十二行，商人空间、资金、库存不足或打烊时不扣款', () => {
  const { vendors:[v], players:[p] }=sampleMarket();
  const sell={...line(p,'bag','water'),spot:{x:0,y:11,w:1,h:1,rotated:false}};
  const result=prepareTrade(v,p,[sell]);
  assert.equal(result.shop.find(i=>i.key==='water').y,11);
  assert.throws(()=>prepareTrade({...v,funds:0},p,[sell]),/商人资金不足/);
  assert.throws(()=>prepareTrade({...v,closed:true},p,[sell]),/已打烊/);
  assert.throws(()=>prepareTrade(v,p,[{...sell,qty:4}]),/库存不足/);
  assert.throws(()=>prepareTrade(v,{...p,funds:0},[line(v,'shop','fire')]),/持有的眼不足/);
  const full={...v,items:[{x:0,y:0,w:5,h:12}]};
  assert.throws(()=>prepareTrade(full,p,[sell]),/空格/);
  assert.equal(p.funds,12480);
  assert.equal(v.funds,36800);
  assert.equal(p.items.find(i=>i.key==='water').q,3);
});
