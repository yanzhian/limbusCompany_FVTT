'use strict';
const $ = id => document.getElementById(id);
const stage=$('stage'), main=document.querySelector('main');
const desk=document.querySelector('.desk'),defaultDesk=desk.getAttribute('src');
const rarity=['','common','fine','epic','artistic','mythic'];
const glyphs=['all','weapon','armor','accessory','consume','material','box','book'];
const docTypes=['','equipment','equipment','equipment','consumable','material','container','recipebook'];
const item = key => {
  const [file,type,w,h,tier,name,box] = CATALOG[key];
  const category=Object.keys(GROUPS).find(t=>GROUPS[t].split(' ').includes(key)) || TYPES[type];
  return {key,name:name || file.split('/').pop().replaceAll('-',' · '),type,w,h,tier,category,
    file,box,stack:[4,5].includes(type)};
};
const html=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const uid=()=>crypto.randomUUID?.() ?? 'item-'+Date.now()+'-'+Math.random().toString(36).slice(2);
const initial=spec=>spec.map(([key,x,y,q=1,content=[]])=>{
  const {w,h,box}=item(key);
  return {key,id:uid(),x,y,w,h,q,rotated:false,...(box?{content:initial(content)}:{})};
});
function demo(){
  return {camp:'黎明事务所',size:12,wh:initial(STOCK),owner:0,
    people:PLAYERS.map(p=>({name:p.name,items:initial(p.items).map(i=>({...i,worn:p.worn?.includes(i.key)}))})),
    learned:[],flip:false,labels:true,colors:true};
}
const storage='lc-camp-preview-v4';
let state;
try{state=JSON.parse(localStorage.getItem(storage))}catch{}
state ||= demo();
let scale=1,view='bag',containerId='',type=0,tiers=new Set(),over=null,gesture=null,toastTimer,tipTimer;
let recipe='',recipeQ='',recipeType='all',onlyReady=false,amount=1,dest='wh',working=false;
const historyList=[];
const bag=()=>state.people[state.owner].items;
const owner=()=>state.people[state.owner].name;
const findBox=()=>[...state.wh,...bag()].find(i=>i.id===containerId);
const contents=place=>place==='wh'?state.wh:place==='bag'?bag():findBox().content;
const sizeOf=place=>place==='wh'?[state.size,state.size]:place==='bag'?[5,Math.max(8,...bag().map(i=>i.y+i.h))]:item(findBox().key).box.size;
const grid=place=>$(place+'Grid');
const used=list=>list.reduce((total,i)=>total+i.w*i.h,0);
const pos=e=>{const rect=stage.getBoundingClientRect();return [(e.clientX-rect.left)/scale,(e.clientY-rect.top)/scale]};
function fit(){
  // 用满视口，两侧留白随比例变化。格子尺寸始终按同一比例缩放。
  scale=Math.min(innerWidth/1500,innerHeight/900);
  const width=innerWidth/scale,height=innerHeight/scale;
  const layoutWidth=Math.min(1516,Math.max(1400,width-168));
  stage.style.width=width+'px';stage.style.height=height+'px';
  main.style.top=102+(height-900)/2+'px';
  main.style.width=layoutWidth+'px';
  main.style.setProperty('--divider',-(layoutWidth-1324)/4+'px');
  stage.style.transform=`translate(-50%,-50%) scale(${scale})`;
}
function say(msg){
  clearTimeout(toastTimer);
  $('toast').textContent=msg;
  $('toast').hidden=false;
  toastTimer=setTimeout(()=>$('toast').hidden=true,1950);
}
function persist(){
  try{localStorage.setItem(storage,JSON.stringify(state))}catch{say('当前浏览器仅在本次打开时保留改动')}
}
function change(fn,message){
  if(working)return;
  const before=structuredClone(state);
  try{
    const result=fn();
    if(result===false){state=before;return}
    historyList.push(before);
    if(historyList.length>45)historyList.shift();
    draw();
    if(result||message)say(result||message);
    persist();
  }catch(e){
    state=before;draw();say(e.message);
  }
}
function undo(){
  if(working||!historyList.length)return;
  state=historyList.pop();draw();persist();say('已撤销上一次操作');
}
function gate(box,key){
  const a=item(box.key),b=item(key);
  return canContainerAccept({name:a.name,system:a.box},{type:docTypes[b.type],system:{category:b.category}});
}
function placeAuto(p,to,merge=true){
  const list=contents(to);
  if(merge&&item(p.key).stack){
    const stack=list.find(i=>i.key===p.key);
    if(stack){stack.q+=p.q;return true}
  }
  const [cols,rows]=sizeOf(to);
  const spot=autoPlace(list,p.w,p.h,cols,to==='bag'?200:rows);
  if(!spot)return false;
  const turned=spot.rotated!==p.rotated;
  list.push(Object.assign(p,spot,{rotated:turned}));
  return true;
}
function sortIn(place){
  const list=contents(place);
  // 先留下锁定物品的完整占位，保留它们的坐标、尺寸和旋转方向。
  const fixed=list.filter(p=>p.locked);
  const sorted=list.filter(p=>!p.locked).sort((a,b)=>b.w*b.h-a.w*a.h || item(a.key).type-item(b.key).type || a.key.localeCompare(b.key));
  list.splice(0,list.length,...fixed);
  for(const p of sorted){
    const d=item(p.key);
    p.w=d.w;p.h=d.h;p.rotated=false;
    if(!placeAuto(p,place,false))throw Error('没有足够的连续空格，已保留原摆放');
  }
}
function toggleLock(p){
  change(()=>{
    p.locked=!p.locked;
    return item(p.key).name+(p.locked?' · 已锁定位置，整理时保留':' · 已解锁位置');
  });
}
function move(from,id,to,qty,spot=null){
  const list=contents(from),p=list.find(i=>i.id===id);
  if(!p||!Number.isInteger(qty)||qty<1||qty>p.q)throw Error('请检查转移数量');
  const label=item(p.key).name;
  if(to==='box'){
    const result=gate(findBox(),p.key);
    if(!result.ok)throw Error(result.reason);
  }
  let next=p;
  if(qty<p.q){p.q-=qty;next={...p,q:qty,id:uid(),locked:false}}
  else list.splice(list.indexOf(p),1);
  if(from==='bag'&&to!=='bag')next.worn=false;
  if(spot?.merge)contents(to).find(i=>i.id===spot.merge).q+=qty;
  else if(spot){
    if(!canPlace(contents(to),spot.x,spot.y,spot.w,spot.h,...sizeOf(to)))throw Error('该位置放不下');
    contents(to).push(Object.assign(next,spot));
  }else if(!placeAuto(next,to))throw Error('没有足够的连续空格');
  if(from!==to)return label+' ×'+qty+'  →  '+placeName(to);
}
function placeName(where){
  return where==='wh'?'营地仓库':where==='bag'?owner()+'的背包':item(findBox().key).name;
}
function deposit(){
  let moved=0;
  for(const p of bag().slice()){
    if(item(p.key).type!==5||!placeAuto(p,'wh'))continue;
    bag().splice(bag().indexOf(p),1);moved++;
  }
  if(!moved)throw Error('没有可入库的材料或仓库已满');
  return '已将 '+moved+' 组材料存入仓库';
}
function rotate(p,place){
  if(p.w===p.h)return false;
  const list=contents(place);
  if(!canPlace(list,p.x,p.y,p.h,p.w,...sizeOf(place),{excludeIdx:list.indexOf(p)}))throw Error('空间不足，拖动时按 R 试试其他位置');
  [p.w,p.h]=[p.h,p.w];p.rotated=!p.rotated;
}
const matchText=(key,word)=>{
  const d=item(key);
  return [d.name,TYPES[d.type],d.category,CATALOG[key][0].split('/').pop()].join(' ').toLowerCase().includes(word.toLowerCase());
};
function match(p){
  const term=$('search').value.trim();
  const fits=i=>{
    const d=item(i.key);
    return (!type || type===d.type)&&(!tiers.size||tiers.has(d.tier))&&matchText(i.key,term);
  };
  return fits(p)||!!(term&&p.content?.some(fits));
}
function applyFilter(){
  const active=!!(type||tiers.size||$('search').value.trim());
  const needs=view==='craft' ? RECIPES.find(r=>r[0]===recipe)?.[2]:null;
  let count=0;
  for(const p of state.wh){
    const el=$(p.id),visible=match(p);
    count+=Number(visible);
    el.classList.toggle('muted',!visible);
    const needed=needs&&(needs[p.key]||p.content?.some(v=>needs[v.key]));
    el.classList.toggle('ingredient',visible&&!!needed);
    el.classList.toggle('match',visible&&(active||!!needed));
  }
  $('matches').textContent=active?'找到 '+count+' 件':'';
  $('clear').disabled=!active;
}
function resetFilters(){
  type=0;tiers.clear();$('search').value='';
}
function artIcon(key){
  return `<img draggable="false" data-art="${key}" src="${ART[key]}" alt="">`;
}
function drawRail(){
  $('types').innerHTML=TYPES.map((label,i)=>`<button class="type ${i===type?'selected':''}" data-type="${i}" aria-pressed="${i===type}">${icon(glyphs[i])}${label}<span>${state.wh.filter(p=>!i||item(p.key).type===i).length}</span></button>`).join('');
  $('rarity').innerHTML=TIERS.slice(1).map((name,i)=>`<button data-tier="${i+1}" aria-pressed="${tiers.has(i+1)}" class="rarity rarity-${rarity[i+1]} ${tiers.has(i+1)?'selected':''}"><b></b>${marks(i+1)}${name}</button>`).join('');
  applyFilter();
}
function coordinates({x,y,w,h},cols,rows){
  return `--x:${100*x/cols}%;--y:${100*y/rows}%;--w:${100*w/cols}%;--h:${100*h/rows}%`;
}
function tile(p,cols,rows){
  const d=item(p.key),large=p.h>=2&&p.w>=2;
  const {iw,ih,angle}=tileArt((d.file.includes('/')?d.file:'equipment/'+d.file)+'.webp',p.w,p.h,p.rotated);
  const flags=[large?'large':'small-item',p.worn?'worn':'',p.locked?'locked':'',p.w*p.h===1?'single':''].filter(Boolean).join(' ');
  const style=`${coordinates(p,cols,rows)};--grade:${[0,1,2,4,3,2][d.tier]};--iw:${iw}%;--ih:${ih}%;--angle:${angle}deg;--cy:${large||p.h===1?'55%':'50%'}`;
  return `<button class="tile cg-item-tile rarity-${rarity[d.tier]} ${flags}" id="${p.id}" style="${style}"
    aria-label="${d.name} × ${p.q} · ${TIERS[d.tier]}${p.locked?' · 已锁定位置':''}" aria-pressed="false">
    ${tileFrame(p.w,p.h)}${artIcon(p.key)}${marks(d.tier)}<strong>${d.name}</strong>${p.q>1?`<b>${p.q}</b>`:d.box?icon('box'):''}
    ${p.locked?icon('lock'):''}</button>`;
}
function paintGrid(place){
  const node=grid(place),[cols,rows]=sizeOf(place),list=contents(place);
  node.className=cols>14?'grid dense':'grid';node.dataset.grid=place;
  node.style.cssText=`--cols:${cols};--rows:${rows}`;
  node.innerHTML='<i class="cg-cell" aria-hidden="true"></i>'.repeat(cols*rows)+list.map(p=>tile(p,cols,rows)).join('');
  const meter=$(place+'Use');
  const max=place==='bag'?40:cols*rows;
  if(meter)meter.innerHTML=`<em>${used(list)}</em> / ${max} <small>格</small>`;
  if(place==='bag')$('bagScroll').classList.toggle('overflow',rows>8);
}
function draw(){
  hideTip();$('popup').hidden=true;
  if(view==='box'&&!findBox())view='bag';
  stage.classList.toggle('noLabels',!state.labels);
  stage.classList.toggle('noColor',!state.colors);
  main.classList.toggle('reverse',state.flip);
  $('campName').textContent=state.camp;
  const backdrop=state.desk||defaultDesk;
  if(desk.getAttribute('src')!==backdrop)desk.src=backdrop;
  $('dimensions').textContent=state.size+' × '+state.size;
  $('undo').disabled=!historyList.length||working;
  $('player').innerHTML=state.people.map((p,i)=>`<option value="${i}">${html(p.name)}</option>`).join('');
  $('player').value=state.owner;
  $('deposit').disabled=!bag().some(p=>item(p.key).type===5);
  $('pack').hidden=view!=='bag';$('craft').hidden=view!=='craft';$('inside').hidden=view!=='box';
  paintGrid('wh');paintGrid('bag');
  if(view==='box')showBox();
  drawBench();
  drawRail();
}
function showBox(){
  const p=findBox(),d=item(p.key);
  $('inside').innerHTML=`<div class="panel-head"><h2>${icon('box')}容器</h2><button class="small push" data-act="back">${icon('back')}返回背包</button></div>
  <div class="boxInfo">${artIcon(p.key)}<div><h3>${d.name}</h3><p>${state.wh.includes(p)?'营地仓库':html(owner())+'的背包'} · ${d.box.size.join(' × ')}</p></div><div class="used" id="boxUse"></div></div>
  <div class="frame"><div id="boxGrid"></div></div>
  <p class="note">${d.box.allowCategories?'仅收纳'+d.box.allowCategories+'类物品':d.box.allowTypes?'仅收纳'+d.box.allowTypes:'可存放除容器外的物品'}</p>
  <div class="buttons"><button class="small" data-act="sort" data-in="box">${icon('sort')}整理</button><button class="small" data-act="empty">全部取到背包</button></div>`;
  paintGrid('box');
}
function switchView(next,id=''){
  if(working)return say('制作中，请稍候');
  view=next;containerId=id;
  draw();
}
function useBook(p,place){
  if(state.learned.includes(p.key))throw Error('已收录这份配方表');
  state.learned.push(p.key);
  contents(place).splice(contents(place).indexOf(p),1);
  recipe=RECIPES.find(r=>r[3]===p.key)[0];recipeQ='';onlyReady=false;recipeType='all';amount=1;
  view='craft';
  return '已收录'+item(p.key).name;
}

// 仓库顶层与箱内共同计数，背包不参与扣料。
function stock(){
  return state.wh.flatMap(i=>[i,...(i.content||[])]);
}
function countStock(key){
  return stock().reduce((n,p)=>n+(p.key===key?p.q:0),0);
}
const available=r=>Math.min(...Object.entries(r[2]).map(([k,n])=>Math.floor(countStock(k)/n)));
const recipes=()=>RECIPES.filter(r=>!r[3]||state.learned.includes(r[3])).sort((a,b)=>Number(!!available(b))-Number(!!available(a)));
const recipeTypes=[['all','全部分类'],['4','消耗品'],['gear','装备'],['6','容器'],['5','材料']];
function filterPanel(open){
  $('recipeFilter').hidden=!open;
  $('filterToggle').setAttribute('aria-expanded',open);
}
function drawBench(){
  const crafting=view==='craft';
  $('bench').setAttribute('aria-expanded',crafting);
  $('bench').innerHTML=crafting?icon('back')+'返回背包':`${icon('hammer')}制作台<b title="可制作的配方数">${recipes().filter(available).length}</b>${icon('more')}`;
  if(!crafting)return;
  $('craft').innerHTML=`<div class="panel-head"><h2>${icon('craft')}制作台</h2><span class="push hint">可制作 ${recipes().filter(available).length} / ${recipes().length}</span></div>
  <div class="rSearch"><label class="search">${icon('search')}<input type="search" placeholder="搜索产物或原料" id="recipeQ" value="${html(recipeQ)}" aria-label="搜索配方"></label>
  <button class="small" id="filterToggle" data-act="filter" aria-label="筛选配方" aria-controls="recipeFilter" aria-expanded="false">${funnel}</button>
  <div id="recipeFilter" data-ui="filter-panel" hidden>
    <div class="label">产物类别</div>
    <div class="filter-choices">${recipeTypes.map(([v,n])=>`<button class="choice" data-category="${v}">${n}</button>`).join('')}</div>
    <div class="buttons"><button class="small" data-act="clearType">重置筛选</button><button class="small" data-act="filter">完成</button></div>
  </div></div>
  <div class="rFilters"><button id="recipeType" data-act="filter" aria-label="产物类别"></button>
  <label><input type="checkbox" id="onlyReady" ${onlyReady?'checked':''}>仅可制作</label></div>
  <div id="recipeList"></div><div id="recipeInfo"></div>`;
  $('recipeQ').oninput=e=>{recipeQ=e.target.value;recipe='';fillRecipes()};
  $('onlyReady').onchange=e=>{onlyReady=e.target.checked;recipe='';fillRecipes()};
  fillRecipes();
}
function fillRecipes(){
  $('recipeType').innerHTML=recipeTypes.find(([v])=>v===recipeType)[1]+icon('down');
  $('filterToggle').classList.toggle('active',recipeType!=='all'||onlyReady);
  for(const btn of $('recipeFilter').querySelectorAll('[data-category]')){
    btn.setAttribute('aria-pressed',btn.dataset.category===recipeType);
  }
  const list=recipes().filter(r=>{
    const t=item(r[0]).type;
    const matchesType=recipeType==='all'||(recipeType==='gear'?t<=3:t===Number(recipeType));
    return matchesType&&(!onlyReady||available(r))&&[r[0],...Object.keys(r[2])].some(k=>matchText(k,recipeQ.trim()));
  });
  if(!list.some(r=>r[0]===recipe)){recipe=list[0]?.[0]||'';amount=1}
  $('recipeList').innerHTML=list.map(r=>{
    const [key,n]=r,d=item(key),can=available(r);
    return `<button data-recipe="${key}" class="row ${key===recipe?'chosen':''}">${artIcon(key)}<strong>${d.name}${n>1?' ×'+n:''}</strong><span class="${can?'ok':'lack'}">${can?'可制作 ×'+can:'缺材料'}</span></button>`;
  }).join('')||'<div class="empty">没有符合条件的配方<button data-act="allRecipes" class="small">查看全部</button></div>';
  const chosen=$('recipeList').querySelector('.chosen');
  if(chosen)chosen.scrollIntoView({block:'nearest'});
  fillDetail();
}
function fillDetail(){
  applyFilter();
  if(!recipe){$('recipeInfo').innerHTML='';return}
  const r=recipes().find(i=>i[0]===recipe);
  const max=available(r);
  amount=Math.max(1,Math.min(max,amount));
  $('recipeInfo').innerHTML=`<div class="making">${artIcon(recipe)}<strong>${item(recipe).name} ×${r[1]*amount}</strong><div class="stepper"><button data-act="dec" ${amount<=1?'disabled':''}>−</button>${amount}<button data-act="inc" ${amount>=max?'disabled':''}>+</button></div></div>
  <div class="inghead">所需材料 <span>仓库库存 / 需要</span></div>
  <div class="parts">${Object.entries(r[2]).map(([k,q])=>`<button data-find="${k}" title="在仓库中定位">${artIcon(k)}${item(k).name}<b class="${countStock(k)<amount*q?'lack':'ok'}">${countStock(k)} / ${amount*q}</b></button>`).join('')}</div>
  <div class="target">产出至 ${['wh','bag'].map(t=>`<button data-dest="${t}" aria-pressed="${dest===t}" title="${html(placeName(t))}" class="small ${dest===t?'chosen':''}">${icon(t==='wh'?'warehouse':'bag')}${t==='wh'?'仓库':'背包'}</button>`).join('')}</div>
  <button id="make" data-act="make" class="brass" ${max?'':'disabled'}>${icon('hammer')}${max?'开始制作':'材料不足'}</button>`;
}
function make(){
  if(!recipe||working)return;
  const r=recipes().find(x=>x[0]===recipe);
  if(available(r)<amount)return say('库存不足');
  working=true;stage.classList.add('working');hideTip();
  $('make').innerHTML='制作中…';
  setTimeout(()=>{
    working=false;stage.classList.remove('working');
    change(()=>{
      for(const [key,n] of Object.entries(r[2])){
        let need=n*amount;
        for(const list of [state.wh,...state.wh.filter(p=>p.content).map(p=>p.content)]){
          for(const p of list.slice()){
            if(p.key!==key||!need)continue;
            const consumed=Math.min(p.q,need);p.q-=consumed;need-=consumed;
            if(!p.q)list.splice(list.indexOf(p),1);
          }
        }
        if(need)throw Error('材料不足');
      }
      const d=item(recipe),q=r[1]*amount;
      const outputs=initial(Array.from({length:d.stack?1:q},()=>[recipe,0,0,d.stack?q:1]));
      for(const p of outputs)if(!placeAuto(p,dest))throw Error('仓库空间不足，已退回材料');
      amount=1;
      return '制作完成  '+d.name+' ×'+q+'  →  '+placeName(dest);
    });
  },1400);
}

let selected=null;
function findTile(el){
  const tile=el.closest('.tile');
  if(!tile)return;
  const from=tile.closest('.grid').dataset.grid;
  return {tile,from,p:contents(from).find(i=>i.id===tile.id)};
}
function hideTip(){
  clearTimeout(tipTimer);over=null;$('tip').hidden=true;
}
function card(p){
  const d=item(p.key);
  const more=p.content?`<div class="itemNote">${used(p.content)} / ${d.box.size[0]*d.box.size[1]} 格 · ${p.content.length?p.content.map(v=>item(v.key).name+' ×'+v.q).join('、'):'空容器'}</div>`:
   d.type===7?`<div class="itemNote">收录后解锁  ${RECIPES.filter(r=>r[3]===p.key).map(r=>item(r[0]).name).join('、')}</div>`:'';
  const lockNote=p.locked?'<div class="itemNote">已锁定位置 · 整理时保留</div>':'';
  return `<div class="info rarity-${rarity[d.tier]}"><i class="info-icon">${artIcon(p.key)}</i><div><h3>${d.name}</h3><span>${TIERS[d.tier]}</span> · ${TYPES[d.type]}  ·  ${p.w} × ${p.h}</div></div>${lockNote}${more}`;
}
function popAt(el,x,y){
  el.hidden=false;
  const left=x+el.offsetWidth+32<stage.clientWidth?x+18:x-el.offsetWidth-16;
  el.style.left=Math.max(8,left)+'px';
  el.style.top=Math.max(8,Math.min(y-25,stage.clientHeight-8-el.offsetHeight))+'px';
}
stage.addEventListener('pointerover',e=>{
  if(gesture||!$('popup').hidden||e.pointerType==='touch'||working)return;
  const ref=findTile(e.target);
  if(!ref||ref.tile===over)return;
  hideTip();over=ref.tile;
  const [x,y]=pos(e);
  tipTimer=setTimeout(()=>{
    if(!over?.isConnected)return;
    $('tip').innerHTML=card(ref.p);
    popAt($('tip'),x,y);
  },330);
});
stage.addEventListener('pointerout',e=>{if(over&&!over.contains(e.relatedTarget))hideTip()});
function menu(ref,x,y){
  if(working)return;
  hideTip();selected=ref;
  const {p,from}=ref,d=item(p.key);
  const button=(act,ico,title)=>`<button data-act="${act}">${icon(ico)}${title}</button>`;
  $('popup').innerHTML=`${card(p)}${d.box?button('inside','box','打开容器'):''}${d.type===7?button('read','book','收录配方'):''}
  ${button('lock',p.locked?'unlock':'lock',p.locked?'解锁位置':'锁定位置')}
  ${from!=='bag'?button('take','bag','取到背包'):''}${from!=='wh'?button('store','warehouse','存入仓库'):''}
  ${p.w!==p.h?button('rotate','rotate','旋转物品'):''}${p.q>1?button('split','transfer','按数量转移'):''}`;
  popAt($('popup'),x,y);
}
stage.oncontextmenu=e=>{
  if(e.target.matches('input'))return;
  e.preventDefault();
  if(gesture){cancel();return}
  const ref=findTile(e.target);
  if(!ref||working)return;
  hideTip();selected=ref;
  const {p,from}=ref,d=item(p.key);
  const options=[['查看/编辑',()=>modal('物品详情',card(p),'关闭',()=>{})],
    ['发送聊天框',()=>modal('聊天框 · 离线预览',card(p),'关闭',()=>{})]];
  if(p.q>1)options.push(['拆分',()=>modal('拆分','<label>拆出数量<input type="number" name="qty" value="1" min="1" max="'+(p.q-1)+'" required></label>','拆分',form=>change(()=>{
    const q=Number(form.get('qty'));
    if(!Number.isInteger(q)||q<1||q>=p.q||!contents(from).includes(p))throw Error('数量已改变');
    if(!placeAuto({...p,q,id:uid(),locked:false},from,false))throw Error('没有空位可以拆分');
    p.q-=q;
  }))]);
  if(d.box)options.push(['打开容器',actions.inside]);
  if(d.type===7)options.push(['添加营地配方',actions.read]);
  options.push([p.locked?'解锁位置':'锁定位置',actions.lock]);
  if(p.w!==p.h)options.push(['旋转物品',actions.rotate]);
  if(from!=='bag')options.push(['取到背包',actions.take]);
  if(from!=='wh')options.push(['存入仓库',actions.store]);
  if(p.q>1)options.push(['按数量转移',split]);
  previewMenu(e,d.name,options);
};
function autoTarget(from){return from==='wh'?'bag':from==='bag'?'wh':state.wh.includes(findBox())?'bag':'wh'}
function quick({p,from},to=autoTarget(from)){
  change(()=>move(from,p.id,to,p.q));
}
function inspect(ref,e){
  if(ref.p.content)switchView('box',ref.p.id);
  else if(item(ref.p.key).type===7)change(()=>useBook(ref.p,ref.from));
  else menu(ref,...pos(e));
}
stage.ondblclick=e=>{const ref=findTile(e.target);if(ref&&!e.altKey&&!e.ctrlKey&&!e.metaKey&&!working)inspect(ref,e)};

// 从指针相对物品的抓取点计算落位，仓库和背包的格子可以不同大。
stage.addEventListener('pointerdown',e=>{
  if(view==='craft'&&!e.target.closest('#recipeFilter,[data-act="filter"]'))filterPanel(false);
  if(!e.target.closest('#popup'))$('popup').hidden=true;
  if(e.button!==0||gesture||working)return;
  const ref=findTile(e.target);
  if(!ref)return;
  hideTip();e.preventDefault();
  if(e.altKey){toggleLock(ref.p);return}
  if(e.ctrlKey||e.metaKey){quick(ref);return}
  stage.querySelector('.tile[aria-pressed=true]')?.setAttribute('aria-pressed','false');
  ref.tile.setAttribute('aria-pressed','true');
  const r=ref.tile.getBoundingClientRect();
  gesture={...ref,startX:e.clientX,startY:e.clientY,rx:(e.clientX-r.left)/r.width,ry:(e.clientY-r.top)/r.height,
    rotated:ref.p.rotated,w:ref.p.w,h:ref.p.h,ptr:e.pointerId};
});
function cancel(){
  if(!gesture)return;
  gesture.tile.classList.remove('origin');
  gesture.ghost?.remove();gesture.drop?.remove();stage.classList.remove('dragging');
  gesture=null;hideTip();
}
function aim(e){
  const g=gesture;
  if(!g||g.ptr!==e.pointerId)return;
  if(!g.ghost){
    if(Math.hypot(e.clientX-g.startX,e.clientY-g.startY)<5)return;
    g.tile.setPointerCapture(g.ptr);
    g.tile.classList.add('origin');
    stage.classList.add('dragging');
    g.ghost=document.createElement('div');g.ghost.className='ghost';
    g.drop=document.createElement('div');g.drop.className='drop';
    stage.append(g.ghost);
  }
  g.last=e;
  const {w,h,p,rotated,rx,ry}=g;
  const target=document.elementFromPoint(e.clientX,e.clientY)?.closest('.grid');
  const to=target?.dataset.grid;
  const [cols,rows]=sizeOf(to||g.from);
  const rect=(target||grid(g.from)).getBoundingClientRect();
  const cw=rect.width/cols,ch=rect.height/rows;
  const [mx,my]=pos(e);
  if(g.shownRot!==rotated){
    const node=document.createElement('div');node.innerHTML=tile({...p,w,h,rotated},cols,rows);
    g.ghost.className=node.firstChild.className.replace(/^tile /,'ghost ');
    g.ghost.style.cssText=node.firstChild.style.cssText;g.ghost.replaceChildren(...node.firstChild.childNodes);
    g.shownRot=rotated;
  }
  Object.assign(g.ghost.style,{left:(mx-w*cw*rx/scale)+'px',top:(my-h*ch*ry/scale)+'px',width:w*cw/scale+'px',height:h*ch/scale+'px'});
  g.action=null;g.drop.remove();
  if(!target)return;
  const cx=(e.clientX-rect.left)/cw,cy=(e.clientY-rect.top)/ch;
  let x=Math.round(cx-rx*w),y=Math.round(cy-ry*h);
  if(w<=cols)x=Math.max(0,Math.min(cols-w,x));
  if(h<=rows)y=Math.max(0,Math.min(rows-h,y));
  const list=contents(to),at=list.find(v=>v.id!==p.id&&cx>=v.x&&cy>=v.y&&cx<v.x+v.w&&cy<v.y+v.h);
  const spot={x,y,w,h,rotated};
  let mark=spot;
  if(at?.content&&!p.content){
    mark=at;
    const res=gate(at,p.key);
    if(res.ok)g.action={box:at};else g.error=res.reason;
  }else if(at?.key===p.key&&item(p.key).stack){
    mark=at;g.action={to,spot:{merge:at.id}};
  }else if(canPlace(list,x,y,w,h,cols,rows,{excludeIdx:list.indexOf(p)})){
    if(to!=='box'||gate(findBox(),p.key).ok)g.action={to,spot};
    else g.error=gate(findBox(),p.key).reason;
  }else g.error='该位置放不下';
  g.drop.classList.toggle('bad',!g.action);
  g.drop.style.cssText=coordinates(mark,cols,rows);
  target.append(g.drop);
}
window.addEventListener('pointermove',aim);
window.addEventListener('pointerup',e=>{
  const g=gesture;
  if(!g||g.ptr!==e.pointerId)return;
  if(g.ghost)aim(e);
  cancel();
  if(!g.ghost)return;
  if(!g.action){if(g.drop.classList.contains('bad'))say(g.error);return}
  const {from,p,action}=g;
  if(action.box){
    const last=containerId;
    if(from==='box'){
      const sub=action.box;
      change(()=>{
        const i=sub.content.find(v=>v.key===p.key&&item(p.key).stack);
        if(i)i.q+=p.q;
        else{
          const loc=autoPlace(sub.content,p.w,p.h,...item(sub.key).box.size);
          if(!loc)throw Error('容器已满');
          sub.content.push({...p,...loc,rotated:p.rotated!==loc.rotated});
        }
        contents('box').splice(contents('box').indexOf(p),1);
        return '已存入'+item(sub.key).name;
      });
    }else{
      containerId=action.box.id;
      change(()=>move(from,p.id,'box',p.q));
      containerId=last;
      if(view==='box')draw();
    }
  }else change(()=>move(from,p.id,action.to,p.q,action.spot));
});
window.addEventListener('blur',cancel);
window.addEventListener('pointercancel',cancel);
function modal(title,body,ok,action){
  hideTip();$('popup').hidden=true;
  $('dialog').innerHTML=`<form id="dialogForm"><div class="panel-head"><h2>${title}</h2><button class="push square" type="button" data-act="cancel" aria-label="关闭">${icon('close')}</button></div>${body}
  <div class="buttons"><button type="button" class="small" data-act="cancel">取消</button><button type="submit" class="brass">${ok}</button></div></form>`;
  $('veil').hidden=false;
  $('dialogForm').onsubmit=e=>{e.preventDefault();$('veil').hidden=true;action(new FormData(e.target))};
}
function settings(){
  let backdrop=state.desk;

  const check=(key,label)=>`<label>${label}<input type="checkbox" name="${key}" ${state[key]?'checked':''}></label>`;
  modal('营地设置',`<label>营地名称<input type="text" name="name" maxlength="13" required value="${html(state.camp)}"></label>
  <label>顶栏背景<img class="deskPreview" alt=""><button type="button" class="small" id="pickDesk">选择图片</button><button type="button" class="small" id="resetDesk">默认</button>
  <input type="file" id="deskFile" accept="image/png,image/webp,image/jpeg" hidden></label>
  <label>仓库尺寸<select name="size">${[8,10,12,14,16,18,20].map(v=>`<option value="${v}" ${v===state.size?'selected':''}>${v} × ${v}</option>`).join('')}</select></label>
  ${check('flip','背包放在左侧')}${check('labels','显示大件名称')}${check('colors','显示稀有度颜色')}
  <button type="button" class="reset" data-act="restore">${icon('reset')}恢复示例布局和库存</button>`,'应用',data=>{
    change(()=>{
      state.camp=data.get('name').trim()||state.camp;
      if(backdrop)state.desk=backdrop;else delete state.desk;
      for(const k of ['flip','labels','colors'])state[k]=data.has(k);
      const size=Number(data.get('size'));
      if(state.size!==size){
        if(state.wh.some(p=>p.locked&&(p.x+p.w>size||p.y+p.h>size))){
          throw Error('锁定物品超出新仓库范围，请先移动或解锁');
        }
        state.size=size;
        if(state.wh.some(p=>p.x+p.w>size||p.y+p.h>size))sortIn('wh');
      }
      return '营地设置已更新';
    });
  });
  const preview=$('dialog').querySelector('.deskPreview');
  const input=$('deskFile'),submit=$('dialogForm').querySelector('[type=submit]');
  preview.src=backdrop||defaultDesk;
  $('pickDesk').onclick=()=>input.click();
  $('resetDesk').onclick=()=>{backdrop=null;preview.src=defaultDesk;input.value=''};
  input.onchange=()=>{
    const file=input.files[0];
    if(!file)return;
    const reader=new FileReader();
    const done=()=>{submit.disabled=false};
    const fail=()=>{done();say('请使用有效的 PNG、WebP 或 JPEG 图片')};
    if(!['image/png','image/webp','image/jpeg'].includes(file.type))return fail();
    submit.disabled=true;
    reader.onerror=fail;
    reader.onload=()=>{
      const image=new Image();
      image.onerror=fail;
      image.onload=()=>{
        if(input.files[0]===file)preview.src=backdrop=reader.result;
        done();
      };
      image.src=reader.result;
    };
    reader.readAsDataURL(file);
  };
}
function split(){
  const {from,p}=selected;
  modal('按数量转移',`${card(p)}<label>转移数量<input name="qty" type="number" value="1" min="1" max="${p.q}" required></label>
    <label>转移至<select name="dest">${['bag','wh'].filter(t=>t!==from).map(t=>`<option value="${t}">${html(placeName(t))}</option>`).join('')}</select></label>`,'转移',form=>
      change(()=>move(from,p.id,form.get('dest'),Number(form.get('qty')))));
}
function closeLayer(){
  if(gesture)return cancel();
  if(!$('veil').hidden){$('veil').hidden=true;return}
  if(!$('popup').hidden){$('popup').hidden=true;return}
  if(view==='craft'&&!$('recipeFilter').hidden){filterPanel(false);$('filterToggle').focus();return}
  if(view!=='bag')return switchView('bag');
  if($('closed').hidden)actions.close();
  else actions.open();
}
const actions={
  compare:()=>{
    const simple=stage.classList.toggle('simple');
    stage.classList.toggle('framed',!simple);
    $('compare').querySelector('span').textContent=simple?'切换直角框':'切换简框';
  },
  close:()=>{$('closed').hidden=false;hideTip()},
  open:()=>{$('closed').hidden=true;opening.play()},
  replay:(_,event)=>{hideTip();opening.play({manual:true,slow:event.shiftKey})},
  settings,undo,split,
  screen:async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else await document.documentElement.requestFullscreen()}catch{say('请在浏览器中按 F11 切换全屏')}},
  back:()=>switchView('bag'),cancel:()=>{$('veil').hidden=true},
  lock:()=>toggleLock(selected.p),
  sort:btn=>change(()=>sortIn(btn.dataset.in),'整理完成'),
  deposit:()=>change(deposit),clear:()=>{resetFilters();drawRail()},
  empty:()=>change(()=>{for(const p of contents('box').slice())move('box',p.id,'bag',p.q)},'已取到背包'),
  rotate:()=>change(()=>rotate(selected.p,selected.from)),
  read:()=>change(()=>useBook(selected.p,selected.from)),inside:()=>switchView('box',selected.p.id),
  take:()=>quick(selected,'bag'),store:()=>quick(selected,'wh'),
  restore:()=>modal('恢复初始状态','<p>将恢复示例物品、配方、角色背包和营地设置。可以用撤销返回当前状态。</p>','恢复',()=>{
    resetFilters();view='bag';recipe='';recipeQ='';recipeType='all';amount=1;onlyReady=false;dest='wh';change(()=>{state=demo()},'已恢复示例');
  }),
  dec:()=>{amount--;fillDetail()},inc:()=>{amount++;fillDetail()},make,
  filter:()=>filterPanel($('recipeFilter').hidden),
  clearType:()=>{recipeType='all';onlyReady=$('onlyReady').checked=false;recipe='';fillRecipes()},
  allRecipes:()=>{recipeType='all';onlyReady=false;recipeQ='';drawBench()},
};
stage.addEventListener('click',e=>{
  if(working||gesture)return;
  const btn=e.target.closest('button');
  if(e.target===$('veil'))return closeLayer();
  if(!btn||btn.disabled)return;
  const d=btn.dataset;
  $('popup').hidden=true;
  if(btn.id==='bench')return switchView(view==='craft'?'bag':'craft');
  if(d.act)return actions[d.act](btn,e);
  if(d.find){
    const word=item(d.find).name,off=$('search').value===word;
    resetFilters();
    if(!off)$('search').value=word;
    drawRail();
  }
  if(d.type!=null){type=Number(d.type);drawRail()}
  if(d.tier){const t=Number(d.tier);if(tiers.has(t))tiers.delete(t);else tiers.add(t);drawRail()}
  if(d.category){recipeType=d.category;recipe='';fillRecipes()}
  if(d.recipe){recipe=d.recipe;amount=1;fillRecipes()}
  if(d.dest){dest=d.dest;fillDetail()}
  if(e.detail===0&&btn.classList.contains('tile')){
    const r=btn.getBoundingClientRect();
    menu(findTile(btn),...pos({clientX:r.right,clientY:r.top}));
  }
});
$('search').oninput=applyFilter;
$('player').onchange=e=>{state.owner=Number(e.target.value);persist();draw();$('bagScroll').scrollTop=0};
document.addEventListener('keydown',e=>{
  if(opening.active){
    if(e.key==='Escape'){e.preventDefault();opening.finish()}
    return;
  }
  if(working)return;
  if(e.key==='Escape'){
    if(e.target.matches('input[type=search]')&&e.target.value)return;
    e.preventDefault();closeLayer();return;
  }
  if(e.target.matches('input,select')||!$('veil').hidden||!$('closed').hidden)return;
  if(gesture){
    if(e.code==='KeyR'&&!e.repeat&&gesture.ghost){
      const g=gesture;
      [g.rx,g.ry]=g.rotated?[g.ry,1-g.rx]:[1-g.ry,g.rx];
      [g.w,g.h]=[g.h,g.w];g.rotated=!g.rotated;aim(g.last);
    }
    return;
  }
  if((e.ctrlKey||e.metaKey)&&e.code==='KeyZ'){e.preventDefault();undo()}
  if(e.code==='KeyP'&&!e.repeat&&!e.ctrlKey&&!e.metaKey&&!e.altKey)actions.replay(null,e);
  if(e.code==='KeyV'&&!e.repeat&&!e.ctrlKey&&!e.metaKey&&!e.altKey)actions.compare();
  if(e.code==='KeyR'&&over){const {p,from}=findTile(over);change(()=>rotate(p,from))}
  if(e.code==='Slash'){e.preventDefault();$('search').focus()}
  if(e.code==='KeyC'&&!e.ctrlKey&&!e.metaKey)switchView(view==='craft'?'bag':'craft');
});
$('extCrest').innerHTML=$('crest').innerHTML=crest;
const opening=campOpening(stage,$('crest'),$('opening'),Number($('opening').dataset.duration));
window.addEventListener('resize',()=>{opening.finish();cancel();fit()});
document.querySelectorAll('[data-icon]').forEach(el=>el.innerHTML=icon(el.dataset.icon));
fit();draw();
// 先让浏览器完成贴图解码，避免加载时间占用开场帧。
Promise.allSettled([document.fonts.ready,...Array.from(stage.querySelectorAll('img'),img=>img.decode())])
  .then(()=>requestAnimationFrame(()=>{if(opening.active)opening.play()}));
