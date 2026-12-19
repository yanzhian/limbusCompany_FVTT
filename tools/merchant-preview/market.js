// 示例商人独立持有资金、折扣和货架。货架坐标从零开始，最后一列是数量。
const DEALERS = [
  { name:'薇拉', shop:'灰炉工坊', job:'武器商', cols:5, rows:12, funds:36800, rate:8, focus:'fire',
    greeting:'刀刃刚磨过。要试试手感吗？', response:'成交。下次来，记得带上你的旧刀。',
    stock:[['bow',0,0],['glove',4,0],['fire',0,2],['watch',4,2],
      ['robe',0,3],['gun',2,3],['ammo',4,3,24],['round',4,4,16],['knife',2,5],['heal',4,5,3],
      ['hat',0,6],['powder',2,6,6],['cell',3,6,4],['med',4,6,5],
      ['sword',0,7],['wire',4,7,6],['coat',0,8],['bag',2,8],['pills',4,8,8],['gear',4,9,3],
      ['glasses',2,10],['ear',4,10]] },
  { name:'伊莱', shop:'白鸦诊所', job:'药剂师', cols:5, rows:8, funds:18240, rate:10, focus:'heal',
    greeting:'有些伤，今天处理比明天便宜。', response:'收好，瓶子别摔碎了。',
    stock:[['kit',0,0],['pack',2,0],['elixir',4,0,4],['herb',4,1,12],
      ['heal',0,2,6],['stim',1,2,8],['potion',2,2,6],['pills',3,2,8],['med',4,2,12],
      ['band',0,3,16],['alcohol',1,3,7],['water',2,3,6],['cloth',3,3,9],['thread',4,3,7],
      ['record',0,4],['fireleaf',1,4,3],['empty',2,4,9],['soup',3,4,4],['berry',4,4,8]] },
  { name:'老钟', shop:'铆钉旧铺', job:'旧货商', cols:5, rows:10, funds:9250, rate:9, focus:'treasure',
    greeting:'别光看锈迹，里面的齿轮还转着呢。', response:'这笔生意划算，咱俩都是。',
    stock:[['treasure',0,0],['bag',2,0],['art',4,0],['key',4,1],
      ['crate',0,2],['axe',3,2],['rope',3,3,4],['hide',4,3,6],
      ['tool',0,4],['wood',2,4,9],['bars',4,4,4],['gear',0,5,11],['wire',1,5,8],
      ['spring',2,5,6],['copper',3,5,9],['tape',4,5,3],['hammer',0,6],['brick',1,6,12]] }
];
const BASE = {
  bow:4800, fire:1680, glove:560, robe:1260, gun:920, knife:640, watch:260, hat:320,
  dawn:1520, blade:1400, pistol:1320, ear:720, book:750, record:230, satchel:520,
  kit:420, med:90, band:35, stim:210, pills:65, heal:180, potion:165, herb:22, elixir:95,
  gear:43, wire:30, ammo:12, round:18, powder:48, cell:50, water:20, jerky:36, treasure:2240
};
const COLS = 5, ROWS = 8;
const totalCells = list => list.reduce((n,p) => n + p.w*p.h, 0);
const rowsFor = list => Math.max(ROWS, ...list.map(p => p.y + p.h));
function info(key) {
  const [file, type, w, h, tier, title] = CATALOG[key];
  return { key, type, w, h, tier, name:title || file.split('/').pop(), stack:type === 4 || type === 5,
    image:(file.includes('/') ? file : 'equipment/'+file)+'.webp',
    cost:BASE[key] ?? [0,35,90,280,720,1700][tier]*w*h };
}
const makeId = () => crypto.randomUUID?.() ?? 'id'+Date.now()+Math.random();
function pieces(spec, worn=[]) {
  return spec.map(([key,x,y,q=1,inside=[]]) => {
    const {w,h,cost} = info(key);
    return {key, x, y, w, h, q, inside, id:makeId(), price:cost, rotated:false, worn:worn.includes(key)};
  });
}
function sampleMarket() {
  return { vendors:DEALERS.map(({stock, ...npc}) => ({ ...npc, items:pieces(stock), closed:false })),
    players:PLAYERS.map(({name,items,worn},i) => ({name, items:pieces(items,worn), funds:[12480,3260,860][i]})),
    ledger:[], who:0, at:0, layout:'shelf' };
}
// 沿用 LimbusMerchantSheet 的定价方式。上架价乘折扣，回收用物品基础价。
function unitPrice(vendor,p,buy) {
  if (!buy) return info(p.key).cost;
  return vendor.rate === 10 ? p.price : Math.max(1, Math.round(p.price*vendor.rate/10));
}

function arrange(items,cols=COLS,rows=200) {
  const placed=[];
  for (const piece of [...items].sort((a,b) => b.w*b.h-a.w*a.h)) {
    const {w,h}=info(piece.key);
    const spot=autoPlace(placed,w,h,cols,rows);
    if (!spot) throw Error('没有足够的连续空格');
    placed.push({...piece,...spot});
  }
  return placed;
}

// 结算先在副本上试排。任一价格、库存或格位检查失败时不改动双方库存和钱包。
function prepareTrade(vendor, player, lines) {
  if (vendor.closed) throw Error('商店已打烊');
  if (!lines.length) throw Error('请先选择物品');
  const next={shop:structuredClone(vendor.items),bag:structuredClone(player.items)};
  const outgoing=[];
  let cost=0, income=0;
  for (const {side,id,qty,spot} of lines) {
    const list=next[side], p=list.find(i=>i.id===id);
    if (!p || !Number.isInteger(qty) || qty<1 || qty>p.q) throw Error('库存不足');
    const buy=side==='shop', unit=unitPrice(vendor,p,buy);
    if (buy) cost+=unit*qty;
    else {
      if (!unit) throw Error('商人不收购这件物品');
      income+=unit*qty;
    }
    outgoing.push({p:{...p,id:makeId(),q:qty,price:info(p.key).cost,worn:false},buy,spot});
    p.q-=qty;
    if (!p.q) list.splice(list.indexOf(p),1);
  }
  if (income>vendor.funds) throw Error('商人资金不足');
  if (cost>player.funds+income) throw Error('持有的眼不足');
  for (const {p,buy,spot} of outgoing) {
    const dest=buy?next.bag:next.shop, limit=buy?200:vendor.rows, cols=buy?COLS:vendor.cols;
    const {w,h}=info(p.key);
    const fit=spot && canPlace(dest,spot.x,spot.y,spot.w,spot.h,cols,limit)
      ? spot : autoPlace(dest,w,h,cols,limit);
    if (!fit) throw Error(buy?'背包已满':'货架缺少连续空格');
    dest.push({...p,...fit});
  }
  return {...next, cost, income};
}
