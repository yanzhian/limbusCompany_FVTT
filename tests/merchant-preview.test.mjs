import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { randomUUID } from 'node:crypto';
import { canPlace, autoPlace } from '../module/helpers/grid-layout.mjs';

const load = name => readFileSync(new URL('../tools/' + name, import.meta.url), 'utf8');
const { sampleMarket, listItem, prepareTrade, settle, equip, unequip, arrange } = runInNewContext(
  [load('camp-preview/catalog.js'), load('merchant-preview/market.js'),
    '({sampleMarket, listItem, prepareTrade, settle, equip, unequip, arrange})'].join('\n'),
  { crypto: { randomUUID }, structuredClone, canPlace, autoPlace }
);
function valid(items, cols, rows) {
  for (const [i,p] of items.entries()) {
    assert.ok(canPlace(items,p.x,p.y,p.w,p.h,cols,rows,{excludeIdx:i}),p.key);
  }
}
const line = (actor,side,key,qty=1) => ({id:actor.items.find(i=>i.key===key).id,side,qty});

test('单个商人横向 12×5，货架扩容和整理不影响玩家背包', () => {
  const {vendor:v, players}=sampleMarket();
  assert.deepEqual([v.cols,v.rows],[12,5]);
  valid(v.items,12,5);
  valid(arrange(v.items,12,9),12,9);
  for (const p of players) valid(p.items,5,8);
  assert.equal(new Set(players.map(p=>p.items)).size,players.length);
});

test('打开购买报价不修改状态，确认后才扣款、入包、记账，同一件商品不能重复购买', () => {
  const m=sampleMarket(), {vendor:v,players:[p,other]}=m;
  const before=JSON.stringify(m), otherBefore=JSON.stringify(other);
  const buy=line(v,'shop','fire');
  assert.equal(prepareTrade(v,p,buy).amount,1344);
  assert.equal(JSON.stringify(m),before);
  const item=settle(m,p,buy);
  assert.ok(p.items.includes(item));
  assert.equal(item.key,'fire');
  assert.equal(p.funds,26405-1344);
  assert.equal(v.funds,16405+1344);
  assert.equal(JSON.stringify(other),otherBefore);
  assert.throws(()=>settle(m,p,buy),/库存不足/);
  assert.equal(m.ledger.length,1);
  valid(v.items,12,5);
  valid(p.items,5,200);
});

test('拖入背包的物品停在指定空格，分堆卖回第十二列按基础价回收', () => {
  const m=sampleMarket(), {vendor:v,players:[p]}=m;
  const spot={x:4,y:7,w:1,h:1,rotated:false};
  const item=settle(m,p,{...line(v,'shop','round',3),spot});
  assert.deepEqual([item.x,item.y,item.q],[4,7,3]);
  assert.equal(v.items.find(i=>i.key==='round').q,13);
  const sold=settle(m,p,{...line(p,'bag','round'),spot:{...spot,x:11,y:4}});
  assert.deepEqual([sold.x,sold.y,sold.q],[11,4,1]);
  assert.equal(item.q,2);
  assert.equal(p.funds,26405-3*14+18);
  valid(v.items,12,5);
  valid(p.items,5,8);
});

test('装备换位与卸下共用物品，出售已装备物品会同步清空装备位', () => {
  const m=sampleMarket(), {vendor:v,players:[p]}=m;
  const coat=p.items.find(i=>i.key==='dawn'), blade=p.items.find(i=>i.key==='blade');
  const size=p.items.length;
  equip(p.items,blade,0);
  assert.equal(coat.slot,1);
  unequip(blade);
  assert.equal(blade.worn,false);
  assert.equal(blade.slot,undefined);
  equip(p.items,blade,1);
  assert.equal(coat.worn,false);
  assert.equal(p.items.length,size);
  const sold=settle(m,p,line(p,'bag','blade'));
  assert.equal(p.items.length,size-1);
  assert.ok(p.items.every(o=>o.slot!==1));
  assert.equal(sold.worn,false);
  assert.equal(sold.slot,undefined);
  valid(v.items,12,5);
});

test('打烊、格位不足、资金不足与错误数量都不能改变交易双方的库存或余额', () => {
  const m=sampleMarket(), {vendor:v,players:[p]}=m;
  const sell=line(p,'bag','water'), before=JSON.stringify(m);
  assert.throws(()=>settle({...m,vendor:{...v,funds:0}},p,sell),/商人资金不足/);
  assert.throws(()=>settle({...m,vendor:{...v,closed:true}},p,sell),/已打烊/);
  for (const qty of [0,1.2,4])assert.throws(()=>settle(m,p,{...sell,qty}),/库存不足/);
  assert.throws(()=>settle(m,{...p,funds:0},line(v,'shop','fire')),/持有的眼不足/);
  const full={...v,items:[{x:0,y:0,w:12,h:5}]};
  assert.throws(()=>settle({...m,vendor:full},p,sell),/空格/);
  assert.equal(JSON.stringify(m),before);
});

test('GM 补货按落点独立上架，重叠和越界自动排位，玩家的背包、余额和成交记录不变', () => {
  const m=sampleMarket(), v=m.vendor;
  const before=JSON.stringify(m.players);
  const spot={x:11,y:4};
  const one=listItem(v,'band',spot), two=listItem(v,'band',spot);
  assert.deepEqual([one.x,one.y,one.q,one.price],[11,4,1,35]);
  assert.notEqual(one.id,two.id);
  assert.notDeepEqual([two.x,two.y],[one.x,one.y]);
  listItem(v,'wood',{x:12,y:5});
  valid(v.items,12,5);
  assert.equal(JSON.stringify(m.players),before);
  assert.equal(v.funds,16405);
  assert.equal(m.ledger.length,0);
});

test('未知商品或货架已满时补货不会改变库存', () => {
  const {vendor:v}=sampleMarket();
  v.items=[{x:0,y:0,w:12,h:5}];
  const before=JSON.stringify(v);
  assert.throws(()=>listItem(v,'unknown'),/目录/);
  assert.throws(()=>listItem(v,'band',{x:11,y:4}),/空间不足/);
  assert.equal(JSON.stringify(v),before);
});
