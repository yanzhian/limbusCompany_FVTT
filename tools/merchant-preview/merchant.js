'use strict';
Object.assign(paths,{
  shop:'M3 10v11h18V10M2 10l2-7h16l2 7q-2 4-5 0-2 4-5 0-2 4-5 0-3 4-5 0M9 21v-6h6v6M8 3l-1 7m5-7v7m4-7 1 7',
  filter:'M2 4h20l-8 9v7l-4-2v-5z', list:'M3 5h1m4 0h13M3 12h1m4 0h13M3 19h1m4 0h13',
  buy:'M4 13v7h16v-7M12 3v12m-5-5 5 5 5-5',
  sell:'M4 13v7h16v-7M12 15V3m-5 5 5-5 5 5',
  history:'M4 7a9.5 9.5 0 1 1-1 8M2 3v6h6m4-3v6l4 2',
  multi:'M8 3h13v13h-3M3 8h13v13H3zM6 14l3 3 4-5',
  trash:'M3 6h18M6 6l1 15h10l1-15M9 6V3h6v3m-5 4v7m4-7v7',
  move:'M12 2v20M2 12h20M9 5l3-3 3 3M9 19l3 3 3-3M5 9l-3 3 3 3M19 9l3 3-3 3'
});
// 此素材的长边向右上方倾斜，竖放时要逆时针转正。
artwork['equipment/烙印-义体.webp']=[1,2,-39,1.78];
const $=id=>document.getElementById(id);
const stage=$('stage'), storage='lc.merchant.demo.v1';
const rarity=['','common','fine','epic','artistic','mythic'];
const fmt=n=>n.toLocaleString('en-US');
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const money=n=>`<span class="money" aria-label="${n} 眼">${fmt(n)}</span>`;
const thumb=key=>`<span class="thumb"><img src="${ART[key]}" draggable="false" alt=""></span>`;
const selected=b=>`aria-pressed="${!!b}"`;
const options=(entries,val)=>entries.map((s,i)=>`<option value="${i}" ${i===val?'selected':''}>${esc(s)}</option>`).join('');
// 用户试放的立绘只保留在当前页面，不写入世界、浏览器存储或交易记录。
const portraits=new Map();
function applyPortraits(){
  for(const node of document.querySelectorAll('.portrait[data-face]')){
    const url=portraits.get(Number(node.dataset.face));
    if(url){
      node.classList.add('local');
      node.style.backgroundImage='url("'+url+'")';
    }
  }
}
let market;
try { market=JSON.parse(localStorage.getItem(storage)); } catch {}
market ||= sampleMarket();
const vendor=()=>market.vendors[market.at], player=()=>market.players[market.who];
const inventory=side=>side==='shop'?vendor().items:player().items;
const locate=(side,id)=>inventory(side).find(p=>p.id===id);
const unit=(side,p)=>unitPrice(vendor(),p,side==='shop');
let scale=1, mode='shop', multi=false, lines=[], gm=false, listing=market.layout==='counter';
let gesture, tipTimer, toastTimer, submitDialog;
function persist(){
  try {localStorage.setItem(storage,JSON.stringify(market))} catch {notice('浏览器限制本地存储，本次改动仅在当前页面保留。')}
}
function fit(){
  scale=Math.min(innerWidth/1440,innerHeight/900);
  const w=innerWidth/scale,h=innerHeight/scale;
  const panel=Math.min(860,h-172,(w-612)*.8+106);
  const grid=(panel-106)*5/8;
  const gap=Math.max(29,Math.min(68,(w-2*grid-560)/5));
  const content=2*grid+gap*2+Math.min(548,w-2*grid-2*gap-110);
  stage.style.cssText=`width:${w}px;height:${h}px;transform:translate(-50%,-50%) scale(${scale});--grid:${grid}px;--panel:${panel}px;--content:${content}px;--gap:${gap}px;--gutter:${(w-content)/2}px`;
}
function notice(msg){
  clearTimeout(toastTimer);
  $('toast').textContent=msg;$('toast').hidden=false;
  toastTimer=setTimeout(()=>$('toast').hidden=true,2250);
}
function initialSelection(){
  const v=vendor();
  const p=v.items.find(p=>p.key===v.focus)??v.items[0];
  lines=p&&!v.closed?[{side:'shop',id:p.id,qty:1}]:[];
  mode='shop';multi=false;
}
function coords({x,y,w,h},rows,cols){
  return `--x:${100*x/cols}%;--y:${100*y/rows}%;--w:${100*w/cols}%;--h:${100*h/rows}%`;
}
function tile(side,p,rows,cols){
  const d=info(p.key), buy=side==='shop', price=unit(side,p), big=p.w>1&&p.h>1;
  const tag=`data-id="${p.id}" aria-label="${d.name} ×${p.q} · ${price} 眼"`;
  if (buy&&listing) {
    return `<button class="offer" ${tag}>${thumb(p.key)}<span><strong>${d.name}</strong>
      <small class="rarity-${rarity[d.tier]}">${marks(d.tier)} ${TYPES[d.type]}　× ${p.q}</small></span>${money(price)}</button>`;
  }
  const {iw,ih,angle}=tileArt(d.image,p.w,p.h,p.rotated);
  const style=`${coords(p,rows,cols)};--grade:${[0,1,2,4,3,2][d.tier]};--iw:${iw}%;--ih:${ih}%;--angle:${angle}deg;--cy:${big?'55%':'50%'}`;
  const flags=`${big?'large':'small-item'} ${p.w*p.h===1?'single':''} ${p.worn?'worn':''}`;
  return `<button class="tile cg-item-tile rarity-${rarity[d.tier]} ${flags}" ${tag} style="${style}">
    ${tileFrame(p.w,p.h)}<img src="${ART[p.key]}" alt="" draggable="false">${marks(d.tier)}<strong>${d.name}</strong>
    ${p.q>1?`<b>${p.q}</b>`:d.type===6?icon('box'):''}
    ${buy?`<span class="price ${price>player().funds?'poor':''}">${money(price)}</span>`:''}</button>`;
}
function paint(side){
  const node=$(side+'Grid'), shop=side==='shop', list=inventory(side);
  if(shop&&vendor().closed&&!gm){
    node.className='list';node.innerHTML='<p class="empty">已打烊</p>';return;
  }
  const rows=shop?vendor().rows:rowsFor(list), cols=shop?vendor().cols:COLS, asList=shop&&listing;
  node.className=asList?'list':'grid';
  node.classList.toggle('compact',cols>6);
  node.style.cssText=`--cols:${cols};--rows:${rows}`;
  node.innerHTML=(asList?'':'<i class="cg-cell"></i>'.repeat(cols*rows))+
    list.map(p=>tile(side,p,rows,cols)).join('')+'<p class="empty" hidden>没有符合条件的商品</p>';
}
function filterShelf(scroll=false){
  const q=$('search').value.trim().toLowerCase(), type=Number($('filter').value);
  let n=0, first;
  for(const el of $('shopGrid').querySelectorAll('[data-id]')){
    const d=info(locate('shop',el.dataset.id).key);
    const hit=(!type||type===d.type)&&(d.name+TYPES[d.type]+TIERS[d.tier]).toLowerCase().includes(q);
    el.hidden=listing&&!hit;
    el.classList.toggle('muted',!hit);
    el.disabled=!hit;
    if(hit){ n++; first??=el; }
  }
  const empty=$('shopGrid').querySelector('.empty');
  if(empty && (!vendor().closed||gm))empty.hidden=!!n||!listing;
  if(scroll)$('shopView').scrollTop=first?.offsetTop??0;
  $('shopGrid').classList.toggle('no-results',!n&&!!(type||q)&&!listing);
  syncTrack();
}
function paintDesk(){
  document.querySelectorAll('[data-id]').forEach(el=>el.setAttribute('aria-pressed',lines.some(l=>l.id===el.dataset.id)));
  document.querySelectorAll('[data-mode]').forEach(el=>el.setAttribute('aria-pressed',mode===el.dataset.mode));
  $('multi').setAttribute('aria-pressed',multi);
  $('clear').disabled=!lines.length;
  let net=0;
  $('lines').classList.toggle('many',multi);
  $('lines').innerHTML=lines.map(({id,side,qty},i)=>{
    const p=locate(side,id), d=info(p.key), price=unit(side,p), buy=side==='shop';
    net+=price*qty*(buy?1:-1);
    const step=p.q>1?`<div class="step"><button data-change="-1" aria-label="减少" ${qty===1?'disabled':''}>${icon('minus')}</button><input type="number" min="1" max="${p.q}" value="${qty}" aria-label="交易数量"><button data-change="1" aria-label="增加" ${qty===p.q?'disabled':''}>${icon('plus')}</button></div>`:'<span class="fixed">× 1</span>';
    if(multi)return `<div class="line" data-row="${i}"><em class="${buy?'':'sell'}">${buy?'买':'卖'}</em>${thumb(p.key)}<strong>${d.name}</strong>${step}${money(price*qty)}<button class="remove" data-change="0" aria-label="移除">${icon('close')}</button></div>`;
    const sale=buy&&price!==p.price?`<s>${fmt(p.price)}</s> <b class="rate">${vendor().rate} 折</b>`:'';
    return `<div class="summary" data-row="${i}">${thumb(p.key)}<div><strong>${d.name}</strong><small class="rarity-${rarity[d.tier]}">${marks(d.tier)} ${TIERS[d.tier]} · ${TYPES[d.type]}${p.worn?' · 已装备':''}</small>
      <small>${money(price)} ${sale}</small></div>${step}</div>`;
  }).join('')||`<p class="empty">${vendor().closed?'暂不接受交易':multi?'点击两侧物品加入交易':mode==='shop'?'从商人库存中挑选商品':'从背包选择物品，或拖到这里出售'}</p>`;
  let error='';
  if(lines.length||vendor().closed){
    try {prepareTrade(vendor(),player(),lines)} catch(e){error=e.message}
  }
  const after=player().funds-net;
  $('totals').innerHTML=`${net<0?'可得':'应付'} ${money(Math.abs(net))}<small class="${after<0?'warn':''}">交易后持有 ${money(after)}</small>`;
  $('deal').disabled=!!error||!lines.length;
  $('deal').innerHTML=error||icon('transfer')+(multi?'确认交易':mode==='shop'?'确认买入':'确认卖出');
}
function draw(message){
  hideTip();
  const v=vendor(), owner=player();
  $('shopSize').textContent=v.cols+' × '+v.rows;
  const counter=market.layout==='counter';
  stage.classList.toggle('counter',counter);
  const host=counter?$('stock'):$('desk');
  if($('receipt').parentElement!==host)host.append($('receipt'));
  document.querySelectorAll('[data-view]').forEach(el=>el.setAttribute('aria-pressed',el.dataset.view===market.layout));
  $('vendors').innerHTML=market.vendors.map((m,i)=>`<button data-vendor="${i}" ${selected(i===market.at)} title="${esc(m.name)} · ${m.job}"><i class="portrait" data-face="${i}"></i><span>${esc(m.shop)}</span></button>`).join('');
  $('scene').innerHTML=`<div class="portrait" data-face="${market.at}"></div>`;
  applyPortraits();
  $('npc').textContent=v.name;
  $('job').textContent=v.job;
  $('dialogue').textContent=v.closed?'今天就到这里，改天再来吧。':message||v.greeting;
  $('status').classList.toggle('warn',v.closed);
  $('status').textContent=v.closed?'已打烊':'营业中';
  $('myCash').textContent=fmt(owner.funds);
  $('vendorCash').textContent=fmt(v.funds);
  $('capacity').innerHTML=`<b>${totalCells(owner.items)}</b> / 40 格`;
  $('player').innerHTML=options(market.players.map(p=>p.name),market.who);
  $('format').innerHTML=icon(listing?'all':'list');
  $('manage').hidden=!gm;
  paint('shop');paint('bag');filterShelf();paintDesk();
}
function selectPiece(side,p,add=false,spot=null){
  if(vendor().closed)return notice('商店已打烊');
  if(add&&!multi){multi=true;lines=[]}
  mode=side;
  const i=lines.findIndex(l=>l.id===p.id);
  if(!multi)lines=[];
  if(multi&&i>=0)lines.splice(i,1);
  else lines.push({side,id:p.id,qty:multi?p.q:1,spot});
  paintDesk();
  if(multi)$('lines').scrollTop=$('lines').scrollHeight;
}
function trade(){
  const v=vendor(), owner=player();
  try {
    const plan=prepareTrade(v,owner,lines);
    const detail=lines.map(({side,id,qty})=>(side==='shop'?'买入':'卖出')+info(locate(side,id).key).name+' ×'+qty).join('、');
    const net=plan.income-plan.cost;
    v.items=plan.shop; owner.items=plan.bag;
    owner.funds+=net; v.funds-=net;
    market.ledger.unshift({shop:v.shop,name:owner.name,detail,net});
    market.ledger.length=Math.min(60,market.ledger.length);
    lines=[];multi=false;persist();draw(v.response);
    $('lines').innerHTML='<p class="empty done">'+icon('tick')+' 交易成功　'+(net>=0?'+':'−')+fmt(Math.abs(net))+' 眼</p>';
  }catch(e){notice(e.message)}
}
function hideTip(){clearTimeout(tipTimer);$('tip').hidden=true}
function boot(){
  document.querySelectorAll('[data-icon]').forEach(el=>el.innerHTML=icon(el.dataset.icon));
  $('filter').innerHTML=options(['全部分类',...TYPES.slice(1)],0);
  initialSelection();fit();draw();
  window.addEventListener('resize',fit);
}

function modal(title,content,save){
  hideTip();
  $('dialogTitle').textContent=title;
  $('form').innerHTML=content;
  $('veil').hidden=false;
  submitDialog=save;
  $('form').scrollTop=0;
  $('veil').querySelector('button').focus();
}
function dismiss(){$('veil').hidden=true;submitDialog=null}
$('form').onsubmit=e=>{
  e.preventDefault();
  try {
    const values=new FormData($('form'));
    submitDialog?.(values);
    dismiss();
  }catch(err){notice(err.message)}
};
const field=(label,name,value,min=0,max=9999999)=>`<label>${label}<input class="field" type="number" name="${name}" min="${min}" max="${max}" required value="${value}"></label>`;
const confirmBtn=label=>`<button class="action" type="submit">${label}</button>`;
function config(){
  const v=vendor();
  modal('商人设置',`
    <label>商店名称<input class="field" name="shop" required maxlength="5" value="${esc(v.shop)}"></label>
    <label>商人姓名<input class="field" name="npc" required maxlength="7" value="${esc(v.name)}"></label>
    <label>招呼语<input class="field" name="greeting" required maxlength="30" value="${esc(v.greeting)}"></label>
    <label>试换立绘<input class="field" name="picture" type="file" accept="image/webp,image/png,image/jpeg"></label>
    ${portraits.has(market.at)?'<label>恢复原立绘<input type="checkbox" name="restore"></label>':''}
    ${field('商人资金（眼）','cash',v.funds)}
    ${field('售价折扣（折）','rate',v.rate,1,10)}
    ${field('货架列数','cols',v.cols,4,8)}
    ${field('货架行数','rows',v.rows,8,120)}
    <label>打烊<input type="checkbox" name="closed" ${v.closed?'checked':''}></label>
    <label>GM 管理货架<input type="checkbox" name="gm" ${gm?'checked':''}></label>
    <small>立绘仅在本页预览。更改列数会重新排列货架。开启 GM 管理后，可拖动、右键改价或下架。</small>
    <div class="actions"><button type="button" data-do="reset" class="danger">${icon('reset')}恢复示例</button>${confirmBtn('应用设置')}</div>`, data=>{
      const cols=+data.get('cols'),rows=+data.get('rows');
      const items=cols!==v.cols||rows<rowsFor(v.items)?arrange(v.items,cols,rows):v.items;
      const [shop,name,greeting]=['shop','npc','greeting'].map(k=>data.get(k).trim());
      if(!shop||!name||!greeting)throw Error('名称和招呼语不能为空');
      const file=data.get('picture');
      if(file?.size || data.has('restore')){
        if(file?.size&&!['image/webp','image/png','image/jpeg'].includes(file.type))throw Error('请选择 PNG、WebP 或 JPEG 立绘');
        if(portraits.has(market.at))URL.revokeObjectURL(portraits.get(market.at));
        if(file?.size)portraits.set(market.at,URL.createObjectURL(file));
        else portraits.delete(market.at);
      }
      Object.assign(v,{shop,name,greeting,funds:+data.get('cash'),rate:+data.get('rate'),closed:data.has('closed'),cols,rows,items});
      gm=data.has('gm');initialSelection();persist();draw();
    });
}
function historyPanel(){
  modal('交易记录',market.ledger.map(l=>`<div class="ledger"><div><small>${esc(l.shop)}　/　${esc(l.name)}</small><p>${esc(l.detail)}</p></div>
    <b>${l.net>=0?'+':'−'} ${money(Math.abs(l.net))}</b></div>`).join('')||'<p class="empty">还没有成交的订单</p>');
}
function offerEdit(p){
  const v=vendor();
  modal(p?'编辑商品':'上架商品',`
    ${p?`<div class="detail">${thumb(p.key)}<h3>${info(p.key).name}</h3></div>`:
     '<label>选择商品<select class="field" name="key">'+Object.keys(CATALOG).map(k=>`<option value="${k}">${info(k).name}</option>`).join('')+'</select></label>'}
    ${field('上架原价','price',p?.price??info(Object.keys(CATALOG)[0]).cost,1)}
    ${field('库存','qty',p?.q??1,1,999)}
    <div class="actions">${p?'<button type="button" class="danger" data-do="unlist">下架商品</button>':''}${confirmBtn(p?'保存':'确认上架')}</div>`, data=>{
      const key=p?.key??data.get('key'), d=info(key);
      const target=p??pieces([[key,0,0]])[0];
      if(!p){
        const spot=autoPlace(v.items,d.w,d.h,v.cols,v.rows);
        if(!spot) throw Error('货架空间不足，可在设置中增加行数');
        Object.assign(target,spot);
        v.items.push(target);
      }
      Object.assign(target,{q:d.stack?+data.get('qty'):1,price:+data.get('price')});
      lines=[];persist();draw();
      if(!listing)$('shopView').scrollTop=$('shopGrid').querySelector(`[data-id="${target.id}"]`)?.offsetTop??0;
    });
  const form=$('form').elements;
  form.qty.disabled=!info(p?.key??form.key.value).stack;
  if(p)$('form').querySelector('[data-do=unlist]').onclick=()=>{
    v.items=v.items.filter(i=>i.id!==p.id);
    lines=lines.filter(i=>i.id!==p.id);
    dismiss();persist();draw();
  };
  else form.key.onchange=()=>{
    const d=info(form.key.value);
    form.price.value=d.cost;form.qty.disabled=!d.stack;form.qty.value=1;
  };
}
function details(side,p){
  const d=info(p.key);
  return `<h3>${d.name}</h3>
    <p class="rarity-${rarity[d.tier]}"><i class="grade">${numerals[d.tier]}</i> ${TIERS[d.tier]} · ${TYPES[d.type]}${p.worn?' · 已装备':''}</p>
    <p>占格 ${p.w} × ${p.h}　${side==='shop'?'库存':'持有'} ${p.q}</p>
    ${p.inside.length?'<p>内含 '+p.inside.map(([key,,,n=1])=>info(key).name+' ×'+n).join('、')+'</p>':''}
    <p>${side==='shop'?'买入单价':'回收单价'} ${money(unit(side,p))}</p>`;
}
function inspect(side,p){
  if(side==='shop'&&gm)return offerEdit(p);
  modal('物品详情',`<div class="detail">${thumb(p.key)}<div>${details(side,p)}</div></div>
    ${vendor().closed?'':confirmBtn(side==='shop'?'选择买入':'选择卖出')}`,()=>selectPiece(side,p));
}
function changeVendor(idx){
  $('toast').hidden=true;
  market.at=idx;
  $('search').value='';$('filter').value='0';$('shopView').scrollTop=0;
  initialSelection();persist();draw();
}
function changeLayout(layout){
  if(layout===market.layout)return;
  market.layout=layout;listing=layout==='counter';
  persist();draw();showSelected();
}
function showSelected(){
  const id=lines.find(l=>l.side==='shop')?.id;
  if(!id)return;
  const el=$('shopGrid').querySelector(`[data-id="${id}"]`);
  if(el&&!el.hidden)el.scrollIntoView({block:'nearest',inline:'nearest'});
}
function promptTrade(){
  if($('deal').disabled)return;
  if(lines.some(l=>l.side==='bag'&&locate('bag',l.id).worn)){
    modal('出售已装备物品','<p>本次交易包括已装备的物品。成交后将自动卸下。</p>'+confirmBtn('确认交易'),trade);
  }else trade();
}
function leave(){
  dismiss();hideTip();$('closed').hidden=false;
  if(document.fullscreenElement)document.exitFullscreen().catch(()=>{});
}
const actions={
  history:historyPanel,config,trade:promptTrade,leave,dismiss,manage:()=>offerEdit(),
  enter:()=>{$('closed').hidden=true},
  multi:()=>{multi=!multi;lines=[];paintDesk()},
  clear:()=>{lines=[];paintDesk()},
  sort:()=>{player().items=arrange(player().items);persist();draw();notice('已整理背包')},
  format:()=>{listing=!listing;draw();filterShelf(true);showSelected()},
  reset:()=>modal('恢复示例','<p>将重置三位商人的货架、玩家背包、资金和交易记录。</p>'+confirmBtn('确认重置'),()=>{
    for(const url of portraits.values())URL.revokeObjectURL(url);
    portraits.clear();market=sampleMarket();listing=gm=false;changeVendor(0);
  }),
  screen:async()=>{
    try{
      if(document.fullscreenElement)await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    }catch{notice('浏览器限制全屏，请按 F11')}
  }
};
function updateQty(row,value){
  const l=lines[Number(row.dataset.row)];
  l.qty=Math.min(locate(l.side,l.id).q,Math.max(1,Math.floor(+value||1)));
  paintDesk();
}
$('lines').addEventListener('change',e=>{
  if(e.target.matches('input'))updateQty(e.target.closest('[data-row]'),e.target.value);
});
$('lines').addEventListener('keydown',e=>{
  if(e.key==='Enter'&&e.target.matches('input')){e.preventDefault();e.target.blur()}
});
$('search').oninput=$('filter').onchange=()=>{filterShelf(true);hideTip()};
$('player').onchange=e=>{
  market.who=Number(e.target.value);$('bagView').scrollTop=0;
  initialSelection();persist();draw();
};
stage.addEventListener('click',e=>{
  if(e.target===$('veil'))return dismiss();
  const el=e.target.closest('button');
  if(!el||el.disabled)return;
  const d=el.dataset;
  if(d.do)return actions[d.do]?.();
  if(d.vendor!=null)return changeVendor(Number(d.vendor));
  if(d.view)return changeLayout(d.view);
  if(d.mode){mode=d.mode;lines=[];multi=false;paintDesk();return}
  if(d.change!=null){
    const row=el.closest('[data-row]'), i=Number(row.dataset.row);
    if(d.change==='0'){lines.splice(i,1);paintDesk()}
    else updateQty(row,lines[i].qty+Number(d.change));
  }
  if(d.id && !suppressClick){
    const side=el.closest('[data-side]').dataset.side;
    const p=locate(side,d.id);
    if(gm&&side==='shop'&&e.detail===2)return offerEdit(p);
    if(e.detail>1)return;
    selectPiece(side,p,e.ctrlKey||e.metaKey);
  }
});

function refAt(el){
  const tile=el.closest('[data-id]:not(:disabled)');
  if(!tile)return;
  const side=tile.closest('[data-side]').dataset.side;
  return {tile,side,p:locate(side,tile.dataset.id)};
}
function point(e){
  const rect=stage.getBoundingClientRect();
  return {x:(e.clientX-rect.left)/scale,y:(e.clientY-rect.top)/scale};
}
stage.addEventListener('contextmenu',e=>{
  if(e.target.closest('input'))return;
  e.preventDefault();
  if(gesture)return cancel();
  const ref=refAt(e.target);
  if(ref)inspect(ref.side,ref.p);
});
stage.addEventListener('pointerover',e=>{
  if(gesture||e.pointerType==='touch')return;
  const ref=refAt(e.target);
  if(!ref||ref.tile.contains(e.relatedTarget))return;
  hideTip();
  tipTimer=setTimeout(()=>{
    if(!ref.tile.isConnected||!ref.tile.matches(':hover'))return;
    const tip=$('tip'),r=ref.tile.getBoundingClientRect();
    tip.innerHTML=details(ref.side,ref.p);tip.hidden=false;
    const x=r.left/scale;
    tip.style.left=(x<stage.offsetWidth/2?r.right/scale+12:x-12-tip.offsetWidth)+'px';
    tip.style.top=Math.max(5,Math.min(r.top/scale,stage.offsetHeight-tip.offsetHeight-10))+'px';
  },400);
});
stage.addEventListener('pointerout',e=>{
  if(!e.target.closest('[data-id]')?.contains(e.relatedTarget))hideTip();
});
stage.addEventListener('scroll',hideTip,true);

// 同栏拖动只调整位置。跨栏先生成报价，确认成交才修改物品和余额。
let suppressClick=false, scrollFrame;
stage.addEventListener('pointerdown',e=>{
  suppressClick=false;
  if(gesture||e.button!==0)return;
  const ref=refAt(e.target);
  if(!ref)return;
  hideTip();
  const box=ref.tile.getBoundingClientRect();
  gesture={...ref,pointer:e.pointerId,startX:e.clientX,startY:e.clientY,
    rx:(e.clientX-box.left)/box.width,ry:(e.clientY-box.top)/box.height,turn:false};
});
function cancel(){
  if(!gesture)return;
  cancelAnimationFrame(scrollFrame);
  gesture.ghost?.remove();gesture.drop?.remove();
  gesture.tile.classList.remove('origin');
  document.querySelectorAll('.target').forEach(el=>el.classList.remove('target'));
  stage.classList.remove('dragging');
  gesture=null;
}
function drag(e){
  const g=gesture;
  if(!g||g.pointer!==e.pointerId)return;
  if(!g.ghost){
    if(Math.hypot(e.clientX-g.startX,e.clientY-g.startY)<5)return;
    g.ghost=document.createElement('div');g.ghost.className='ghost';
    g.ghost.innerHTML=`<img src="${ART[g.p.key]}" alt="">`;
    g.drop=document.createElement('div');
    stage.append(g.ghost);stage.classList.add('dragging');
    suppressClick=true;
  }
  cancelAnimationFrame(scrollFrame);
  const {x,y}=point(e);
  g.last=e;
  const el=document.elementFromPoint(e.clientX,e.clientY);
  const desk=!!el?.closest('#desk,#receipt');
  const node=el?.closest('[data-side]');
  const to=node?.dataset.side, same=to===g.side;
  const grid=node?.classList.contains('grid');
  const shift=same&&grid&&(to==='bag'||gm);
  const {p}=g,w=g.turn?p.h:p.w,h=g.turn?p.w:p.h;
  const cols=to==='shop'?vendor().cols:COLS;
  const cell=parseFloat(stage.style.getPropertyValue('--grid'))/cols;
  Object.assign(g.ghost.style,{left:x+'px',top:y+'px',width:cell*w+'px',height:cell*h+'px'});
  const art=tileArt(info(p.key).image,w,h,g.turn!==p.rotated);
  Object.assign(g.ghost.firstChild.style,{width:art.iw+'%',height:art.ih+'%',left:'50%',top:'50%',transform:`translate(-50%,-50%) rotate(${art.angle}deg)`});
  g.tile.classList.toggle('origin',shift);
  $('desk').classList.toggle('target',desk);
  $('receipt').classList.toggle('target',desk);
  $('dropZone').textContent=g.side==='bag'?'松开加入卖出清单':'松开加入买入清单';
  g.drop.remove();g.destination=null;
  if(desk||(!same&&node&&!grid)){g.destination={trade:true};return}
  if(!grid||(same&&!shift))return;
  const rect=node.getBoundingClientRect(),port=node.parentElement;
  const rows=to==='shop'?vendor().rows:rowsFor(player().items);
  const mx=(e.clientX-rect.left)*cols/rect.width, my=(e.clientY-rect.top)*rows/rect.height;
  const offX=g.turn?1-g.ry:g.rx,offY=g.turn?g.rx:g.ry;
  const spot={x:Math.floor(mx)-Math.min(w-1,Math.floor(offX*w)),y:Math.floor(my)-Math.min(h-1,Math.floor(offY*h)),
    w,h,rotated:g.turn!==p.rotated};
  const ok=canPlace(inventory(to),spot.x,spot.y,w,h,cols,rows,{excludeIdx:same?inventory(to).indexOf(p):-1});
  const inside=spot.x>=0&&spot.x+w<=cols&&spot.y>=0&&spot.y+h<=rows;
  if(inside){
    g.drop.className='drop'+(ok?'':' bad');
    g.drop.style.cssText=coords(spot,rows,cols);node.append(g.drop);
  }
  if(ok)g.destination={trade:!same,spot};
  else if(!same)g.destination={trade:true};
  const bounds=port.getBoundingClientRect();
  const scroll=e.clientY<bounds.top+23?-1:e.clientY>bounds.bottom-23?1:0;
  if(scroll&&port.scrollHeight>port.clientHeight)scrollFrame=requestAnimationFrame(()=>{
    const prev=port.scrollTop;
    port.scrollTop+=scroll*9;
    if(prev!==port.scrollTop)drag(e);
  });
}
window.addEventListener('pointermove',drag);
window.addEventListener('pointerup',e=>{
  const g=gesture;
  if(!g||g.pointer!==e.pointerId)return;
  if(g.ghost)drag(e);
  cancel();
  if(!g.destination)return;
  if(g.destination.trade)return selectPiece(g.side,g.p,e.ctrlKey||e.metaKey,g.destination.spot);
  Object.assign(g.p,g.destination.spot);persist();draw();
});
window.addEventListener('pointercancel',cancel);
window.addEventListener('blur',cancel);
window.addEventListener('keydown',e=>{
  if(e.key==='Escape'){
    if(gesture)cancel();
    else if(!$('veil').hidden)dismiss();
    else if(document.activeElement.matches('input'))document.activeElement.blur();
    else if(lines.length){lines=[];paintDesk()}
    return;
  }
  if(e.ctrlKey||e.metaKey||e.altKey||!$('veil').hidden||!$('closed').hidden||e.target.matches('input,select'))return;
  if(gesture){
    if(gesture.ghost&&e.code==='KeyR'&&!e.repeat){gesture.turn=!gesture.turn;drag(gesture.last)}
    return;
  }
  if(e.code==='KeyV'&&!e.repeat)changeLayout(market.layout==='shelf'?'counter':'shelf');
  if(e.key==='/'){e.preventDefault();$('search').focus()}
});

// 始终标明还有多少货架可看，包括会隐藏原生滚动条的浏览器。
const viewport=$('shopView'), track=$('track'), thumbBar=track.firstElementChild;
function syncTrack(){
  const height=viewport.clientHeight, max=viewport.scrollHeight-height;
  track.hidden=max<2;
  if(track.hidden)return;
  const length=Math.max(25,height*height/viewport.scrollHeight);
  thumbBar.style.height=length+'px';
  thumbBar.style.top=(height-length)*viewport.scrollTop/max+'px';
  track.setAttribute('aria-valuemax',max);
  track.setAttribute('aria-valuenow',Math.round(viewport.scrollTop));
}
let grip=0;
function slide(e){
  const length=thumbBar.offsetHeight;
  const y=(e.clientY-track.getBoundingClientRect().top)/scale-grip;
  viewport.scrollTop=y/(viewport.clientHeight-length)*(viewport.scrollHeight-viewport.clientHeight);
}
track.onpointerdown=e=>{
  if(e.button!==0)return;
  e.preventDefault();
  track.setPointerCapture(e.pointerId);
  grip=e.target===thumbBar?(e.clientY-thumbBar.getBoundingClientRect().top)/scale:thumbBar.offsetHeight/2;
  slide(e);
};
track.onpointermove=e=>{if(track.hasPointerCapture(e.pointerId))slide(e)};
track.onwheel=e=>{e.preventDefault();viewport.scrollTop+=e.deltaY};
track.onkeydown=e=>{
  const h=viewport.clientHeight;
  const dir={ArrowUp:-60,ArrowDown:60,PageUp:-h,PageDown:h,Home:-viewport.scrollHeight,End:viewport.scrollHeight}[e.key];
  if(dir!=null){e.preventDefault();viewport.scrollTop+=dir}
};
viewport.addEventListener('scroll',syncTrack);
const observer=new ResizeObserver(syncTrack);
observer.observe(viewport);
observer.observe($('shopGrid'));
boot();
