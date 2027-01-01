'use strict';
paths.history='M4 7a9.5 9.5 0 1 1-1 8M2 3v6h6m4-3v6l4 2';
const $=id=>document.getElementById(id);
const stage=$('stage'), storage='lc.merchant.card.v3';
// 仅用于离线演示。GM 的窗口模式不写入商人的数据，也不广播给 PL。
const isGM=location.hash!=='#pl';
const rarity=['','common','fine','epic','artistic','mythic'];
const fmt=n=>n.toLocaleString('en-US');
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const money=n=>`<span class="money" aria-label="${n} 眼">${fmt(n)}</span>`;
const thumb=key=>`<span class="thumb"><img src="${ART[key]}" draggable="false" alt=""></span>`;
const options=(entries,val)=>entries.map((s,i)=>`<option value="${i}" ${i===val?'selected':''}>${esc(s)}</option>`).join('');
let lastQuote, pendingTrade, selectedId, localPortrait, market, saved, who=0;
let scale=1, restocking=false, gesture, tipTimer, toastTimer, submitDialog;
try {
  saved=localStorage.getItem(storage);
  if(!saved){
    saved=JSON.stringify(sampleMarket());
    localStorage.setItem(storage,saved);
  }
  market=JSON.parse(saved);
  who=Number(sessionStorage.getItem(storage+'.actor'))||0;
} catch {saved=null}
market ||= sampleMarket();
if(!market.players[who])who=0;
const vendor=()=>market.vendor, player=()=>market.players[who];
const inventory=side=>side==='shop'?vendor().items:side==='box'?box().inside:player().items;
const locate=(side,id)=>inventory(side).find(p=>p.id===id);
const unit=(side,p)=>unitPrice(vendor(),p,side==='shop');
function receive(snapshot){
  if(!snapshot||snapshot===saved)return;
  const next=JSON.parse(snapshot);
  saved=snapshot;
  // PL 的报价只在交易条件变化时失效。GM 移动货品不改变单价或数量。
  const old=lastQuote&&locate(lastQuote.side,lastQuote.id);
  const buy=lastQuote?.side==='shop';
  const item=old&&(buy?next.vendor:next.players[who]).items.find(o=>o.id===old.id);
  const unchanged=item&&!next.vendor.closed&&item.q===old.q&&item.key===old.key&&
    unitPrice(next.vendor,item,buy)===unitPrice(vendor(),old,buy)&&
    JSON.stringify(next.players[who])===JSON.stringify(player());
  market=next;
  cancel();
  if(!unchanged)lastQuote=null;
  if(pendingTrade&&unchanged)pendingTrade();
  else dismiss();
  draw();
}
window.addEventListener('storage',e=>{
  if(e.key===storage)receive(localStorage.getItem(storage));
});
function persist(){
  if(!saved)return true;
  try {
    const latest=localStorage.getItem(storage);
    if(latest&&latest!==saved){
      receive(latest);
      notice('柜台已更新，请核对后重试');
      return false;
    }
    const snapshot=JSON.stringify(market);
    localStorage.setItem(storage,snapshot);
    saved=snapshot;
  }catch{
    saved=null;
    notice('浏览器限制本地存储，本次改动仅在当前页面保留。');
  }
  return true;
}

function rename(commit=true){
  const input=$('rename'), button=$('editLock');
  const editing=input.hidden;
  if(editing){
    input.value=vendor().shop;
  }else if(commit){
    const value=input.value.trim();
    if(!value){input.focus();return notice('店名不能为空')}
    vendor().shop=value;
    persist();
  }
  $('shopName').textContent=vendor().shop;
  document.title=vendor().shop;
  $('shopName').hidden=editing;
  input.hidden=!editing;
  button.innerHTML=icon(editing?'unlock':'lock');
  button.title=editing?'保存并锁定店名':'解锁店名';
  button.setAttribute('aria-label',button.title);
  if(editing){input.focus();input.select()}
}
$('rename').onkeydown=e=>{
  if(e.isComposing)return;
  if(e.key==='Enter'){e.preventDefault();rename()}
  if(e.key==='Escape'){e.stopPropagation();rename(false)}
};
function fit(){
  scale=Math.min(innerWidth/2048,innerHeight/1080);
  stage.style.transform='translate(-50%,-50%) scale('+scale+')';
}
function notice(msg){
  clearTimeout(toastTimer);
  $('toast').textContent=msg;$('toast').hidden=false;
  toastTimer=setTimeout(()=>$('toast').hidden=true,2250);
}
function coords({x,y,w,h},rows,cols){
  return `--x:${100*x/cols}%;--y:${100*y/rows}%;--w:${100*w/cols}%;--h:${100*h/rows}%`;
}
function tile(side,p,rows,cols){
  const d=info(p.key), buy=side==='shop', price=unit(side,p), big=p.w>1&&p.h>1;
  const tag=`data-id="${p.id}" aria-label="${d.name} ×${p.q} · ${price} 眼"`;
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
  if(shop&&vendor().closed&&!restocking){
    node.className='list';node.innerHTML='<p class="empty">已打烊</p>';return;
  }
  const rows=shop?vendor().rows:rowsFor(list), cols=shop?vendor().cols:COLS;
  node.className='grid';
  node.style.cssText=`--cols:${cols};--rows:${rows}`;
  node.innerHTML='<i class="cg-cell"></i>'.repeat(cols*rows)+
    list.map(p=>tile(side,p,rows,cols)).join('')+'<p class="empty" hidden>没有符合条件的商品</p>';
}
function filterShelf(scroll=false){
  const q=$('search').value.trim().toLowerCase(), type=Number($('filter').value);
  let n=0, first;
  for(const el of $('shopGrid').querySelectorAll('[data-id]')){
    const d=info(locate('shop',el.dataset.id).key);
    const hit=(!type||type===d.type)&&(d.name+TYPES[d.type]+TIERS[d.tier]).toLowerCase().includes(q);
    el.classList.toggle('muted',!hit);
    el.disabled=!hit;
    if(!hit&&lastQuote?.id===el.dataset.id)lastQuote=null;
    if(hit){ n++; first??=el; }
  }
  if(scroll)$('shopView').scrollTop=first?.offsetTop??0;
  $('shopGrid').classList.toggle('no-results',!n&&!!(type||q));
  syncTrack();
  refreshQuote();
}

function profile(){
  const p=player(), hp=p.hp/p.max*100;
  $('origin').textContent=p.origin;
  $('player').textContent=p.name;
  $('playerCash').textContent=fmt(p.funds);
  $('capacity').textContent=totalCells(p.items);
  $('vitals').innerHTML=`
    <div><div class="stat-line"><b class="level">LV<strong>${p.level}</strong></b><small><em>${p.xp}</em>/${p.next}</small></div>
      <div class="meter" style="--fill:${100*p.xp/p.next}%"></div></div>
    <div class="hp"><div class="stat-line"><b>体力</b><small><em>${p.hp}</em>/${p.max}</small></div>
      <div class="meter" style="--fill:${hp}%">${[20,44,78].map(n=>`<i style="left:${n}%" class="${hp<=n?'burned':''}" title="混乱阈值 ${n}%"></i>`).join('')}</div></div>
    <div class="stat-line sanity"><b>理智值</b><strong>${p.sanity}</strong></div>`;
}
function selectedItem(){
  return locate('bag',selectedId)??player().items.find(p=>p.worn)??player().items[0];
}
function equipment(){
  const item=selectedItem();
  selectedId=item?.id;
  $('gear').innerHTML=Array.from({length:9},(_,i)=>{
    const p=player().items.find(o=>o.slot===i);
    return `<button class="slot" data-slot="${i}" ${p?`data-id="${p.id}" aria-label="${info(p.key).name}"`:`aria-label="空装备位 ${i+1}"`}>
      ${p?`<img src="${ART[p.key]}" alt="" draggable="false">`:''}</button>`;
  }).join('');
  showSelection(item);
}
function showSelection(p){
  selectedId=p?.id;
  for(const el of $('pockets').querySelectorAll('[data-id]'))el.setAttribute('aria-pressed',el.dataset.id===selectedId);
  if(!p){$('selected').innerHTML='';return}
  const d=info(p.key), name=d.image.split('/').pop().replace('.webp','');
  const tags=name.includes('-')?name.split('-')[0]:d.name;
  $('selected').innerHTML=`<div class="rarity-${rarity[d.tier]}">
    <h3 title="${name}">${name}</h3><p>${TYPES[d.type]}<b>${TIERS[d.tier]}</b></p>
    <p><small>${tags}</small><small>${p.worn?'已装备':p.w+' × '+p.h}</small></p></div>
    <aside>${d.type<=3?`<button data-do="use">使用</button><button data-do="wear">${p.worn?'卸下':'装备'}</button>`:
      `${d.type===4?'<button data-do="use">使用</button>':''}<button data-do="sell">出售</button>`}</aside>`;
}
function wear(p,slot){
  try {
    if(slot===null)unequip(p);
    else equip(player().items,p,slot);
    selectedId=p.id;
    persist();draw();
  }catch(err){notice(err.message)}
}
function use(){
  const p=selectedItem(), d=info(p.key);
  if(d.type!==4){
    return modal('使用装备',`<div class="detail">${thumb(p.key)}<div>${details('bag',p)}</div></div>
      <small>离线预览仅模拟使用提示，装备效果在 FVTT 中结算。</small>
      <div class="actions"><button type="button" data-do="sell">出售</button>${confirmBtn('模拟使用')}</div>`,
      ()=>notice('已模拟使用 '+d.name));
  }
  modal('使用物品',`<div class="detail">${thumb(p.key)}<div>${details('bag',p)}</div></div>
      <small>离线演示会消耗 1 件物品，不触发游戏效果。</small>${confirmBtn('确认使用')}`,()=>{
    if(!--p.q)player().items.splice(player().items.indexOf(p),1);
    persist();draw();notice('已使用 '+d.name);
  });
}
function refreshQuote(){
  const p=lastQuote&&locate(lastQuote.side,lastQuote.id);
  if(!p||(!restocking&&vendor().closed))lastQuote=null;
  $('editStock').disabled=!lastQuote;
  $('deal').disabled=!lastQuote;
  $('deal').title=lastQuote?(lastQuote.side==='shop'?'购买':'出售')+' · '+info(p.key).name:'请先选择要交易的物品';
  for(const el of $('shopGrid').querySelectorAll('[data-id]')){
    el.setAttribute('aria-pressed',el.dataset.id===lastQuote?.id);
  }
}
const publicItems=()=>vendor().items;
function grid(side,list,cols,rows){
  const node=$('boxGrid');
  node.className='grid';
  node.style.cssText='--cols:'+cols+';--rows:'+rows;
  node.innerHTML='<i class="cg-cell"></i>'.repeat(cols*rows)+list.map(p=>tile(side,p,rows,cols)).join('');
}
function commit(){
  lastQuote=null;
  persist();
  draw();
}
function draw(){
  hideTip();
  const v=vendor();
  document.title=$('shopName').textContent=v.shop;
  $('npc').textContent=$('token').firstElementChild.textContent=v.name;
  $('status').textContent=restocking?'补货模式':v.closed?'已打烊':'营业中';
  stage.classList.toggle('restocking',restocking);
  $('restock').setAttribute('aria-pressed',restocking);
  $('restock').lastElementChild.textContent=restocking?'退出补货':'补货模式';
  $('customer').hidden=$('deal').hidden=restocking;
  $('editStock').hidden=$('catalog').hidden=$('finish').hidden=$('manage').hidden=!restocking;
  if(!restocking)directory(false);
  $('shopCash').textContent=fmt(v.funds);
  paint('shop');filterShelf();
  if(!restocking){paint('bag');profile();equipment();paintBox()}
}

function hideTip(){clearTimeout(tipTimer);$('tip').hidden=true}
function boot(){
  if(!isGM)document.querySelectorAll('[data-gm]').forEach(el=>el.hidden=true);
  document.querySelectorAll('[data-icon]').forEach(el=>el.innerHTML=icon(el.dataset.icon));
  $('filter').innerHTML=options(['全部分类',...TYPES.slice(1)],0);
  fit();draw();
  window.addEventListener('resize',fit);
}

function showChatDialog(title,content){
  modal(title,content+confirmBtn('关闭'),()=>{});
}
function modal(title,content,save){
  pendingTrade=null;
  hideTip();
  menu(false);
  $('sheet').inert=true;
  $('dialogTitle').textContent=title;
  $('form').innerHTML=content;
  $('veil').hidden=false;
  submitDialog=save;
  $('form').scrollTop=0;
  $('veil').querySelector('button').focus();
}
function dismiss(){
  pendingTrade=null;
  $('sheet').inert=stage.classList.contains('away');
  $('veil').hidden=true;
  submitDialog=null;
}
$('form').onsubmit=e=>{
  e.preventDefault();
  try {
    const values=new FormData($('form'));
    const callback=submitDialog;
    callback?.(values);
    if(callback===submitDialog)dismiss();
  }catch(err){notice(err.message)}
};
const field=(label,name,value,min=0,max=9999999)=>`<label>${label}<input class="field" type="number" name="${name}" min="${min}" max="${max}" required value="${value}"></label>`;
const confirmBtn=label=>`<button class="action" type="submit">${label}</button>`;
function config(){
  if(!isGM)return;
  const v=vendor();
  modal('商人设置',`
    <label>商人姓名<input class="field" name="npc" required maxlength="7" value="${esc(v.name)}"></label>
    <label>试换立绘<input class="field" name="picture" type="file" accept="image/webp,image/png,image/jpeg"></label>
    ${localPortrait?'<label>恢复原立绘<input type="checkbox" name="restore"></label>':''}
    ${field('商人资金（眼）','cash',v.funds)}
    ${field('售价折扣（折）','rate',v.rate,1,10)}
    ${field('货架行数','rows',v.rows,5,120)}
    <label>打烊<input type="checkbox" name="closed" ${v.closed?'checked':''}></label>
    <small>立绘仅在本页预览。货架每行 12 格，超过 5 行可滚动。更多菜单里可开启补货模式。</small>
    <div class="actions"><button type="button" data-do="reset" class="danger">${icon('reset')}恢复示例</button>${confirmBtn('应用设置')}</div>`, data=>{
      const cols=v.cols,rows=+data.get('rows');
      const items=v.items.some(p=>p.y+p.h>rows)?arrange(v.items,cols,rows):v.items;
      const name=data.get('npc').trim();
      if(!name) throw Error('请输入商人姓名');
      const file=data.get('picture');
      if(file?.size || data.has('restore')){
        if(file?.size&&!['image/webp','image/png','image/jpeg'].includes(file.type))throw Error('请选择 PNG、WebP 或 JPEG 立绘');
        if(localPortrait)URL.revokeObjectURL(localPortrait);
        localPortrait=file?.size?URL.createObjectURL(file):null;
        const node=$('scene').firstElementChild;
        node.classList.toggle('local',!!localPortrait);
        if(localPortrait)stage.style.setProperty('--smith','url("'+localPortrait+'")');
        else stage.style.removeProperty('--smith');
      }
      Object.assign(v,{name,funds:+data.get('cash'),rate:+data.get('rate'),closed:data.has('closed'),cols,rows,items});
      persist();draw();
    });
}
// 补货只切换本窗口的视图。目录放在左侧，右侧完整留给场景和 FVTT 侧栏。
function toggleRestock(){
  if(!isGM)return;
  cancel();
  lastQuote=null;
  restocking=!restocking;
  draw();
}
function directory(show){
  const open=show&&restocking;
  $('directory').hidden=!open;
  $('catalog').setAttribute('aria-expanded',open);
  if(open){
    renderDirectory();
    $('itemSearch').focus();
  }
}
function renderDirectory(){
  const query=$('itemSearch').value.trim().toLowerCase();
  $('itemList').innerHTML=Object.keys(CATALOG).map(key=>{
    const d=info(key);
    if(!(d.name+TYPES[d.type]).toLowerCase().includes(query))return '';
    return `<button draggable="true" data-key="${key}" title="${d.name} · ${d.w} × ${d.h}">
      ${thumb(key)}<span>${d.name}</span>${money(d.cost)}</button>`;
  }).join('')||'<p class="empty">没有匹配的物品</p>';
}
function stockChanged(item){
  if(!persist())return;
  $('search').value='';
  $('filter').value='0';
  draw();
  $('shopGrid').querySelector(`[data-id="${item.id}"]`)?.scrollIntoView({block:'nearest'});
}
function stock(key,at){
  if(!restocking)return;
  try {
    const item=listItem(vendor(),key,at);
    stockChanged(item);
  } catch(err){notice(err.message)}
}
$('itemSearch').oninput=renderDirectory;
$('itemList').ondblclick=e=>{
  const item=e.target.closest('[data-key]');
  if(item)stock(item.dataset.key);
};
// 模拟 Foundry 的 Item 拖放。离线目录的 UUID 仅在此页面中解析。
const demoPrefix='Item.preview.';
$('itemList').ondragstart=e=>{
  const item=e.target.closest('[data-key]');
  if(!item||!restocking)return;
  e.dataTransfer.effectAllowed='copy';
  e.dataTransfer.setData('text/plain',JSON.stringify({type:'Item',uuid:demoPrefix+item.dataset.key}));
};
$('shopView').ondragover=e=>{
  if(!restocking||!e.dataTransfer.types.includes('text/plain'))return;
  e.preventDefault();
  e.dataTransfer.dropEffect='copy';
  $('shopView').classList.add('target');
};
$('itemList').ondragend=()=>$('shopView').classList.remove('target');
$('shopView').ondragleave=e=>{
  if(!$('shopView').contains(e.relatedTarget))$('shopView').classList.remove('target');
};
$('shopView').ondrop=e=>{
  if(!restocking)return;
  e.preventDefault();
  $('shopView').classList.remove('target');
  let data;
  try{data=JSON.parse(e.dataTransfer.getData('text/plain'))}catch{return}
  if(data?.type!=='Item'||typeof data.uuid!=='string')return;
  if(!data.uuid.startsWith(demoPrefix))return notice('离线版只能读取本地物品目录');
  const rect=$('shopGrid').getBoundingClientRect();
  stock(data.uuid.slice(demoPrefix.length),{
    x:Math.floor((e.clientX-rect.left)*vendor().cols/rect.width),
    y:Math.floor((e.clientY-rect.top)*vendor().rows/rect.height)
  });
};

function offerEdit(p){
  if(!restocking)return;
  const v=vendor();
  modal(p?'编辑商品':'上架商品',`
    ${p?`<div class="detail">${thumb(p.key)}<h3>${info(p.key).name}</h3></div>`:
     '<label>选择商品<select class="field" name="key">'+Object.keys(CATALOG).map(k=>`<option value="${k}">${info(k).name}</option>`).join('')+'</select></label>'}
    ${field('上架原价','price',p?.price??info(Object.keys(CATALOG)[0]).cost,1)}
    ${field('库存','qty',p?.q??1,1,999)}
    <div class="actions">${p?'<button type="button" class="danger" data-do="unlist">下架商品</button>':''}${confirmBtn(p?'保存':'确认上架')}</div>`, data=>{
      const key=p?.key??data.get('key'), d=info(key);
      const target=p??listItem(v,key);
      Object.assign(target,{q:d.stack?+data.get('qty'):1,price:+data.get('price')});
      stockChanged(target);
    });
  const form=$('form').elements;
  form.qty.disabled=!info(p?.key??form.key.value).stack;
  if(p)$('form').querySelector('[data-do=unlist]').onclick=()=>{
    v.items=v.items.filter(i=>i.id!==p.id);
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
    ${p.inside.length?'<p>内含 '+p.inside.map(i=>info(i.key??i[0]).name+' ×'+(i.q??i[3]??1)).join('、')+'</p>':''}
    <p>${side==='shop'?'买入单价':'回收单价'} ${money(unit(side,p))}</p>`;
}

function inspect(side,p){
  modal('物品详情',`<div class="detail">${thumb(p.key)}<div>${details(side,p)}</div></div>
    ${confirmBtn('关闭')}`,()=>{});
}
function openTrade(side,p,spot,initial=1){
  if(restocking||!p)return;
  if(vendor().closed)return notice('商店已打烊');
  const buy=side==='shop', action=buy?'购买':'出售', d=info(p.key);
  const line={side,id:p.id,spot,qty:Math.min(initial,p.q)};
  lastQuote=line;
  refreshQuote();
  modal(action+'确认',`
    <div class="detail">${thumb(p.key)}<div>${details(side,p)}</div></div>
    ${p.worn?'<small class="warn">成交后将自动卸下这件装备。</small>':''}
    <div class="summary">交易数量<div class="step">
      <button type="button" id="minus" aria-label="减少数量">${icon('minus')}</button>
      <input name="qty" type="number" aria-label="交易数量" min="1" max="${p.q}" required value="${line.qty}">
      <button type="button" id="plus" aria-label="增加数量">${icon('plus')}</button>
    </div></div>
    <div id="balance" class="summary"></div>
    <small id="reason" class="warn" hidden></small>
    <div class="actions"><button class="tool" data-do="dismiss" type="button">取消</button>${confirmBtn('确认'+action)}</div>`,()=>{
      const result=settle(market,player(),{...line,qty:$('form').elements.qty.valueAsNumber});
      lastQuote=null;
      if(buy)selectedId=result.id;
      if(!persist())return;
      draw();
      const target=$(buy?'bagGrid':'shopGrid').querySelector(`[data-id="${result.id}"]`);
      target?.scrollIntoView({block:'nearest'});
      notice(`已${action} ${d.name} × ${line.qty}`);
    });
  const qty=$('form').elements.qty;
  function quote(){
    const n=qty.valueAsNumber;
    const total=Number.isInteger(n)&&n>0?unit(side,p)*n:0;
    $('minus').disabled=n<=1;
    $('plus').disabled=n>=p.q;
    $('balance').innerHTML=`<strong>${buy?'应付':'应收'} ${money(total)}</strong><span>交易后持有　${money(player().funds+(buy?-total:total))}</span>`;
    try {
      prepareTrade(vendor(),player(),{...line,qty:n});
      line.qty=n;
      $('reason').hidden=true;
    }catch(err){
      $('reason').hidden=false;
      $('reason').textContent=err.message;
    }
    $('form').querySelector('[type=submit]').disabled=!$('reason').hidden;
  }
  pendingTrade=quote;
  qty.oninput=quote;
  $('minus').onclick=()=>{qty.stepDown();quote()};
  $('plus').onclick=()=>{qty.stepUp();quote()};
  quote();
}
function menu(show){
  $('menu').hidden=!show;
  $('more').setAttribute('aria-expanded',show);
}
function filters(show){
  $('filters').hidden=!show;
  $('find').setAttribute('aria-expanded',show);
  if(show)return $('search').focus();
  $('search').value='';$('filter').value='0';filterShelf(true);
}
function actor(){
  modal('切换玩家',`<label>当前玩家<select class="field" name="who">${options(market.players.map(p=>p.name),who)}</select></label>
    ${confirmBtn('确认切换')}`,data=>{
      who=+data.get('who');
      try{sessionStorage.setItem(storage+'.actor',who)}catch{}
      lastQuote=selectedId=null;
      $('bagView').scrollTop=0;
      draw();
    });
}
function historyPanel(){
  modal('交易记录',market.ledger.map(entry=>`<div class="ledger"><div>
    <small>${esc(entry.shop)}　/　${esc(entry.by)}</small>
    <p>${entry.buy?'买入':'售出'} ${info(entry.key).name} × ${entry.qty}</p>
    </div>${money(entry.amount)}</div>`).join('')||'<p class="empty">还没有成交的订单</p>');
}
function reset(){
  modal('恢复示例','<p>将重置本地库存、装备、商店设置和交易记录。</p>'+confirmBtn('确认重置'),()=>{
    if(localPortrait)URL.revokeObjectURL(localPortrait);
    localPortrait=null;
    stage.style.removeProperty('--smith');
    $('scene').firstElementChild.classList.remove('local');
    market=sampleMarket();restocking=false;
    lastQuote=selectedId=null;
    persist();draw();filters(false);
  });
}
function leave(){
  if(restocking)toggleRestock();
  hideTip();menu(false);
  stage.classList.remove('zoom');
  stage.classList.add('away');
  $('sheet').inert=true;
  $('world').inert=false;
}
function enter(){
  stage.classList.remove('away');
  $('sheet').inert=false;
  $('world').inert=true;
}
$('scene').ondblclick=()=>stage.classList.toggle('zoom');
$('token').ondblclick=$('enter').onclick=enter;
$('token').onkeydown=e=>{if(e.key==='Enter')enter()};
$('leave').onclick=leave;
$('switch').onclick=()=>{
  stage.classList.remove('zoom');
  $('switch').setAttribute('aria-pressed',!stage.classList.toggle('map'));
};
$('editLock').onclick=()=>rename();
$('more').onclick=()=>menu($('menu').hidden);
$('find').onclick=()=>filters($('filters').hidden);
$('search').oninput=$('filter').onchange=()=>filterShelf(true);
$('deal').onclick=()=>{
  if(lastQuote){
    const {side,id,spot,qty}=lastQuote;
    openTrade(side,locate(side,id),spot,qty);
  }
};
const actions={
  back:()=>{boxId=null;paintBox()},chat:previewChat,editStock:()=>offerEdit(locate('shop',lastQuote?.id)),
  restock:toggleRestock,directory:()=>directory($('directory').hidden),
  actor,config,reset,dismiss,use,history:historyPanel,manage:()=>offerEdit(),
  wear:()=>wear(selectedItem(),selectedItem().worn?null:undefined),
  sell:()=>openTrade('bag',selectedItem()),
  sort:()=>{player().items=arrange(player().items);persist();draw()},
  expand:async()=>{
    try{
      if(document.fullscreenElement)await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    }catch{notice('此浏览器不支持全屏')}
  }
};
stage.addEventListener('click',e=>{
  if(suppressClick && e.detail)return;
  if(!e.target.closest('#more'))menu(false);
  const action=e.target.closest('[data-do]')?.dataset.do;
  if(action)return actions[action]?.();
  if(!$('veil').hidden)return;
  const ref=refAt(e.target);
  if(!ref)return;
  if(box()&&ref.side!=='shop'&&(e.ctrlKey||e.metaKey))return moveInside(ref.p,ref.side==='bag');
  if(ref.side==='box'){
    lastQuote=null;refreshQuote();
    ref.tile.setAttribute('aria-pressed','true');return;
  }
  if(ref.side==='bag')showSelection(ref.p);
  lastQuote={side:ref.side,id:ref.p.id,qty:1};
  refreshQuote();
});
stage.addEventListener('dblclick',e=>{
  if(suppressClick||!$('veil').hidden)return;
  const ref=refAt(e.target);
  if(!ref)return;
  if(e.ctrlKey||e.metaKey)return;
  if(!restocking&&configOf(ref.p))return openBox(ref.p);
  inspect(ref.side,ref.p);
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
  if(!ref)return;
  hideTip();menu(false);
  const options=[
    ['查看/编辑',()=>inspect(ref.side,ref.p)],
    ['发送聊天框',()=>postItem(ref.p)]
  ];
  const {side,p}=ref;
  if(p.q>1&&(side==='bag'||(side==='box'&&player().items.includes(box()))||(side==='shop'&&isGM))){
    const size=side==='box'?configOf(box()).size:side==='shop'?[vendor().cols,vendor().rows]:[COLS,200];
    options.push(['拆分',()=>previewSplit(p,inventory(side),...size,commit)]);
  }
  previewMenu(e,info(p.key).name,options);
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
    const {x,y}=point({clientX:r.left,clientY:r.top});
    const right=x+r.width/scale+12;
    const limit=restocking?stage.offsetWidth/2:stage.offsetWidth;
    tip.style.left=(x<stage.offsetWidth/2&&right+tip.offsetWidth<limit?right:x-12-tip.offsetWidth)+'px';
    tip.style.top=Math.max(5,Math.min(y,stage.offsetHeight-tip.offsetHeight-10))+'px';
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
  if(ref.side==="box")return;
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
  const node=el?.closest('[data-side]');
  const to=node?.dataset.side, same=to===g.side;
  const grid=node?.classList.contains('grid');
  const shift=same&&grid&&(to==='bag'||restocking);
  const {p}=g,w=g.turn?p.h:p.w,h=g.turn?p.w:p.h;
  const cols=to==='shop'?vendor().cols:COLS;
  const cell=to==='shop'?62:60;
  Object.assign(g.ghost.style,{left:x+'px',top:y+'px',width:cell*w+'px',height:cell*h+'px'});
  const art=tileArt(info(p.key).image,w,h,g.turn!==p.rotated);
  Object.assign(g.ghost.firstChild.style,{width:art.iw+'%',height:art.ih+'%',left:'50%',top:'50%',transform:`translate(-50%,-50%) rotate(${art.angle}deg)`});
  g.tile.classList.toggle('origin',shift);
  g.drop.remove();g.destination=null;
  g.target?.classList.remove('target');
  const cross=!restocking&&el?.closest(g.side==='shop'?'#customer,.seal':'#merchant');
  const slot=el?.closest('[data-slot]');
  if(cross){
    g.target=el.closest('.seal')??$(g.side==='shop'?'bagView':'shopView');
    g.target.classList.add('target');
    g.destination={trade:true};
  }else if(slot && g.side==='bag'){
    g.target=slot;
    slot.classList.add('target');
    g.destination={equip:+slot.dataset.slot};
    return;
  }else if(g.tile.hasAttribute('data-slot')&&to==='bag'){
    g.destination={unequip:true};
    return;
  }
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
  const dest=g.destination;
  if(dest.trade)return openTrade(g.side,g.p,dest.spot);
  if(dest.equip!==undefined)return wear(g.p,dest.equip);
  if(dest.unequip)return wear(g.p,null);
  Object.assign(g.p,g.destination.spot);persist();draw();
});
window.addEventListener('pointercancel',cancel);
window.addEventListener('blur',cancel);
window.addEventListener('keydown',e=>{
  if(e.key==='Escape'){
    if(gesture)cancel();
    else if(!$('veil').hidden)dismiss();
    else if(!$('menu').hidden)menu(false);
    else if(box())actions.back();
    else if(!$('filters').hidden)filters(false);
    else if(!$('directory').hidden)directory(false);
    else if(restocking)toggleRestock();
    else if(!stage.classList.contains('away'))leave();
    return;
  }
  if(e.ctrlKey||e.metaKey||e.altKey||!$('veil').hidden||stage.classList.contains('away')||e.target.matches('input,select'))return;
  if(gesture){
    if(gesture.ghost&&e.code==='KeyR'&&!e.repeat){gesture.turn=!gesture.turn;drag(gesture.last)}
    return;
  }
  if(e.key==='/'){e.preventDefault();filters(true)}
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
enter();
boot();
