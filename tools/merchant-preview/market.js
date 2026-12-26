// 离线示例。货架坐标从零开始，顺序为物品、列、行、数量。
const STORE = { name:'薇拉', shop:'商店', cols:12, rows:5, funds:16405, rate:8,
  stock:[['bow',0,0],['fire',0,2],['sword',0,3],['robe',4,0],['gun',6,0],
    ['knife',6,2],['glove',8,0],['watch',8,2],['bag',9,0],['hat',9,2],
    ['ear',11,0],['heal',11,1,3],['pills',11,2,8],['wire',4,3,6],['cell',5,3,4],
    ['ammo',6,3,24],['round',7,3,16]] };
const PROFILES = [
  {origin:'收尾人 · 六协会南部三科',level:5,xp:10,next:794,hp:214,max:214,sanity:25,funds:26405},
  {origin:'收尾人 · 黎明事务所',level:7,xp:436,next:940,hp:128,max:196,sanity:32,funds:3260},
  {origin:'工坊技师',level:3,xp:198,next:480,hp:93,max:151,sanity:15,funds:860}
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
  const {stock,...npc}=STORE;
  return { vendor:{...npc, items:pieces(stock), closed:false},
    players:PLAYERS.map(({name,items,worn},i) => {
      const bag=pieces(items,worn);
      for (const p of bag) if (p.worn) p.slot=worn.indexOf(p.key);
      return {name,items:bag,...PROFILES[i]};
    }),
    ledger:[] };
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

// 与原版商人的 _listItem 一致，每次上架创建独立物品，落点不可用时自动排位。
function listItem(vendor,key,at){
  if(!Object.hasOwn(CATALOG,key))throw Error('物品不在离线目录中');
  const {items,cols,rows}=vendor;
  const [item]=pieces([[key,0,0]]);
  const {w,h}=item;
  const exact=at&&Number.isInteger(at.x)&&Number.isInteger(at.y)&&canPlace(items,at.x,at.y,w,h,cols,rows);
  const spot=exact?{x:at.x,y:at.y}:autoPlace(items,w,h,cols,rows);
  if(!spot)throw Error('货架空间不足，可在商人设置中增加行数');
  Object.assign(item,spot);
  items.push(item);
  return item;
}

// 装备栏引用同一件背包物品。换位、卸下与售出都不产生副本。
function equip(items,p,slot) {
  if (![1,2,3].includes(info(p.key).type)) throw Error('该物品无法装备');
  if (slot===undefined) slot=Array.from({length:9},(_,i)=>i).find(i=>!items.some(o=>o.slot===i));
  if (!Number.isInteger(slot)||slot<0||slot>=9) throw Error('装备栏已满');
  const other=items.find(o=>o.slot===slot);
  if (other && other!==p) {
    if (p.worn) other.slot=p.slot;
    else unequip(other);
  }
  p.slot=slot;
  p.worn=true;
}
function unequip(p){
  delete p.slot;
  p.worn=false;
}

// 报价与确认使用相同的校验。优先使用拖入位置，目标格被占用时自动寻找空位。
function prepareTrade(vendor,player,{side,id,qty,spot}) {
  if (vendor.closed) throw Error('商店已打烊');
  const buy=side==='shop', src=buy?vendor:player, dest=buy?player:vendor;
  const p=src.items.find(i=>i.id===id);
  if (!p||!Number.isInteger(qty)||qty<1||qty>p.q) throw Error('库存不足');
  const amount=unitPrice(vendor,p,buy)*qty;
  if (amount>dest.funds) throw Error(buy?'持有的眼不足':'商人资金不足');
  const {w,h}=info(p.key), cols=buy?COLS:vendor.cols, rows=buy?200:vendor.rows;
  const exact=spot&&spot.w===(spot.rotated?h:w)&&spot.h===(spot.rotated?w:h)&&
    canPlace(dest.items,spot.x,spot.y,spot.w,spot.h,cols,rows);
  const fit=exact?spot:autoPlace(dest.items,w,h,cols,rows);
  if (!fit) throw Error(buy?'背包已满':'货架缺少连续空格');
  return {buy,p,amount,fit,src,dest};
}
function settle(market,player,line) {
  const v=market.vendor;
  const {src,dest,p,amount,fit,buy}=prepareTrade(v,player,line);
  const item={...p,...fit,id:makeId(),q:line.qty,price:info(p.key).cost};
  unequip(item);
  p.q-=line.qty;
  if(!p.q) src.items.splice(src.items.indexOf(p),1);
  dest.items.push(item);
  src.funds+=amount;
  dest.funds-=amount;
  market.ledger.unshift({by:player.name,shop:v.shop,buy,amount,key:p.key,qty:line.qty});
  return item;
}
