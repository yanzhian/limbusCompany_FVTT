export const markup = `<svg class="symbols" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <defs>
    <!-- 这三枚是可单独替换的临时图标，坐标 64 × 56 -->
    <symbol id="i-character" viewBox="0 0 64 56">
      <path d="M4 12h6v35h36v4H4z" fill="currentColor" opacity=".52"/>
      <path d="M12 7h43l5 5v30H12z" fill="none" stroke="currentColor" stroke-width="3"/>
      <path fill="currentColor" d="M22 20a6 6 0 1 1 12 0 6 6 0 1 1-12 0M18 35q0-8 10-8t10 8v1H18zm24-18h12v3H42zm0 7h12v3H42zm0 7h8v3h-8z"/>
    </symbol>
    <symbol id="i-supply" viewBox="0 0 64 56">
      <path d="M17 25q-2-3 2-5l5-3V9h16v8l6 4 2 6 6 10-1 6-7 6H18l-7-6-1-6z" fill="none" stroke="currentColor" stroke-width="3.2"/>
      <path d="M20 5h24v6H20zM14 35q6-6 18-3t16-2l4 10-6 7H18l-6-7z" fill="currentColor"/>
      <path d="M32 28v15m-7.5-7.5h15" stroke="#120c07" stroke-width="4"/>
      <path d="M54 6l2.5 6 5.5 2-5.5 2-2.5 6-2-6-6-2 6-2z" fill="currentColor"/>
    </symbol>
    <symbol id="i-gear" viewBox="0 0 64 56">
      <path fill="currentColor" d="M8 5l10 3 29 28-5 5L12 13zm48 0-10 3-29 28 5 5 30-28zM5 33l4-4 18 18-4 4-6-6-7 7-5-5 7-7zm54 0-4-4-18 18 4 4 6-6 7 7 5-5-7-7z"/>
      <path d="M32 14l15 6-3 13-12 11-12-11-3-13z" fill="#130d08" stroke="#130d08" stroke-width="6"/>
      <path d="M32 14l15 6-3 13-12 11-12-11-3-13z" fill="none" stroke="currentColor" stroke-width="3"/>
      <path d="M32 20l9 3-2 8-7 6z" fill="currentColor"/>
    </symbol>
    <symbol id="i-sound" viewBox="0 0 40 40">
      <path fill="currentColor" d="M3 14h7L21 5v30l-11-9H3z"/>
      <path id="waves" fill="none" stroke="currentColor" stroke-width="3.6" d="M25 13q7 7 0 14M30 8q12 12 0 24"/>
    </symbol>
    <symbol id="i-mute" viewBox="0 0 40 40">
      <path fill="currentColor" d="M3 14h7L21 5v30l-11-9H3z"/>
      <path stroke="currentColor" stroke-width="3.6" d="M25 14l12 12m0-12L25 26"/>
    </symbol>
    <symbol id="i-menu" viewBox="0 0 40 40">
      <path fill="none" stroke="currentColor" stroke-width="5" d="M3 8h34M3 20h34M3 32h34"/>
    </symbol>
  </defs>
</svg>
<div id="hud" class="compact idle">
  <div id="base">
    <svg viewBox="0 0 1702 172" class="frame" aria-hidden="true">
      <path fill="#080605" d="M0 24L24 0H1678L1702 24V147L1677 172H25L0 147Z"/>
      <path d="M674 10H36L14 31V140L38 162H663M949 10H1663L1688 32V139L1664 162H960" fill="none" stroke="#a18b77" stroke-width="2.6"/>
      <path class="short-edge" d="M674 10H717M893 10H949" stroke="#a18b77" stroke-width="2.6"/>
    </svg>
    <div id="rank">
      <span>LV</span><strong id="level">0</strong>
      <button id="refresh" aria-label="刷新或激活战斗技能" title="刷新战斗技能"><img data-art="重置" alt=""></button>
      <button id="xp" aria-label="经验进度"><i></i></button>
    </div>
    <div id="skills" class="qa-skill-row" aria-label="基础技能"></div>
    <button class="counter" id="resolve" aria-label="坚定次数"><img data-art="坚定次数" alt=""><b>0</b></button>
    <button class="counter" id="panic" aria-label="恐慌次数"><img data-art="恐慌次数" alt=""><b>0</b></button>
    <div id="portrait">
      <div id="seal" aria-hidden="true">
        <div id="trace"><svg viewBox="-215 -215 430 430" id="sigil"></svg></div>
        <div id="spark"></div>
      </div>
      <svg id="segments" viewBox="0 0 246 240" aria-hidden="true"></svg>
      <div id="ring"><div id="red"></div><i></i><i></i></div>
      <button id="face" aria-label="展开快捷栏，长按打开 E.G.O" aria-controls="skills ego" aria-expanded="false">
        <img id="avatar" alt=""><img id="defense" alt="" hidden>
      </button>
      <button id="hp" aria-label="体力">0</button>
      <button id="sp" aria-label="理智值">0</button>
    </div>
    <nav aria-label="快捷操作">
      <button data-pane="character"><svg><use href="#i-character"/></svg>角色卡</button>
      <button data-pane="supply"><svg><use href="#i-supply"/></svg>消耗品</button>
      <button data-pane="gear"><svg><use href="#i-gear"/></svg>装备</button>
    </nav>
    <div class="system">
      <button id="pin" aria-label="锁定 HUD，保持不透明" aria-pressed="false">
        <svg viewBox="0 0 40 40" aria-hidden="true">
          <path class="shackle" fill="none" stroke="currentColor" stroke-width="4" d="M12 19V12a8 8 0 0 1 16 0v7"/>
          <path fill="currentColor" fill-rule="evenodd" d="M7 16H33V35H7ZM18 27a3.5 3.5 0 1 1 4 0v4h-4Z"/>
        </svg>
      </button>
      <button data-pane="menu" title="菜单" aria-label="菜单"><svg><use href="#i-menu"/></svg></button>
      <button id="sound" aria-label="系统静音" aria-pressed="false"><svg><use href="#i-sound"/></svg></button>
    </div>
  </div>
  <div id="statuses" aria-label="战斗状态"></div>
  <div id="coins" aria-label="行动值"></div>
  <div id="turnZone" hidden>
    <button id="turn"><span><b>下个回合</b></span></button>
  </div>
  <section id="ego" hidden aria-label="E.G.O 技能">
    <div id="orbit"></div>
    <div id="pool" aria-label="罪孽资源"></div>
    <button id="back" aria-label="关闭 E.G.O">×</button>
  </section>
  <section id="pane" aria-label="快捷面板" hidden></section>
</div>
<svg id="arrow" aria-hidden="true" hidden xmlns="http://www.w3.org/2000/svg">
  <defs>
    <!-- 链节只是遮罩，整条链共享一道从深褐到橙色的渐变。 -->
    <linearGradient id="chain-ink">
      <stop stop-color="#341604"/>
      <stop offset=".31" stop-color="#903404"/>
      <stop offset=".73" stop-color="#f26300"/>
      <stop offset="1" stop-color="#ff8100"/>
    </linearGradient>
    <linearGradient id="burn">
      <stop stop-color="#672002"/><stop offset=".66" stop-color="#ff7c00"/><stop offset="1" stop-color="#ffe157"/>
    </linearGradient>
    <pattern id="links" patternUnits="userSpaceOnUse" width="48" height="40">
      <g fill="white">
        <path d="M8 5L11 4L12 2L16 3L18 1L21 3H32L31 1L36 3L40 2L39 5L42 8L38 11L39 13L34 12L30 14L23 12L20 14L17 12L11 13L12 11L7 10L9 8Z"/>
        <path d="M8 31L13 28L12 27L19 28L20 26L26 28L30 27L37 28L39 26L40 30L42 33L39 35L40 37L32 36L31 38L23 37L20 39L17 37H11L12 35L7 34Z"/>
        <path d="M0 16L4 15L7 18L13 17L12 19L17 19V22L8 23L6 21L4 25L0 24Z"/>
        <path d="M18 18L21 16L26 17L28 15L31 18L39 17L39 20L33 22L29 22L26 25L21 23L18 24Z"/>
        <path d="M40 19L43 17L45 15L48 16V24L44 25L43 22H40Z"/>
      </g>
    </pattern>
  </defs>
  <circle id="target-circle" fill="none" stroke="#ffbf42" stroke-width="3" hidden/>
  <g id="axis">
    <svg id="shaft" height="40" y="-20" overflow="hidden">
      <mask id="belt-mask" maskUnits="userSpaceOnUse" x="0" y="0" width="100%" height="40">
        <g class="belt">
          <rect width="100%" height="40" fill="url(#links)"/>
          <rect x="-48" width="48" height="40" fill="url(#links)"/>
        </g>
      </mask>
      <rect width="100%" height="40" fill="url(#chain-ink)" mask="url(#belt-mask)"/>
    </svg>
    <g id="tip">
      <path d="M-76-23H-61V23H-76L-70 16V-16Z" stroke="#3c1000" stroke-width="3" fill="#d44906"/>
      <path d="M-72-27L-56-23L0 0L-58 25L-72 29L-68 14L-74 16L-70 5L-72-15Z" fill="#421202" stroke="#310d02" stroke-width="5"/>
      <path d="M-73-29L-52-22L-53-24L-28-12L-28-14L1 0L-29 13L-26 10L-54 24L-57 23L-72 29L-70 11L-73 14L-71-8L-73-6Z" fill="#ff6900"/>
      <path d="M-69-25L-4 0L-69 25Z" stroke="#ffca32" stroke-width="2.3" fill="#571800"/>
      <path d="M-62-19L-17 0L-62 19L-59 11L-62 12Z" stroke="#ff7500" stroke-width="3" fill="url(#burn)"/>
      <path d="M-61-18L-19 0L-61 18" fill="none" stroke="#ffd736" stroke-width="2.1"/>
      <path class="heart" d="M-53-11L-29 0L-53 11L-49 1L-54 3Z" fill="#fff885"/>
      <path d="M-75-32L-42-18L-64-24ZM-78 30L-57 23L-72 29L-74 32ZM-32-11L2 0L-20 7L-5 0Z" fill="#fff690"/>
      <path d="M-82-22L-78-23L-80-19H-86ZM-61-31L-54-29L-58-27ZM-77 22L-83 24L-84 21ZM-52 29L-48 26L-47 29Z" fill="#ff9700"/>
    </g>
  </g>
</svg>

`;
// 相同的标记不重复创建节点，保留图片、鼠标事件和正在运行的动画。
const lastMarkup = new WeakMap();
export function updateMarkup(element, html) {
  if (lastMarkup.get(element) === html) return false;
  element.innerHTML = html;
  lastMarkup.set(element, html);
  return true;
}

export function renderSegments($, slots){
  const vertices=[[24.6,194.4],[0,86.4],[68.88,0],[177.12,0],[246,86.4],[221.4,194.4]];
  const point=([x,y],k)=>[123+(x-123)*k,120+(y-120)*k].map(v=>v.toFixed(2)).join(',');
  const bevel=(a,b,far,near)=>[point(a,far),point(b,far),point(b,near),point(a,near)].join(' ');
  updateMarkup($('segments'),slots.map((ego,i)=>{
    const a=vertices[i],b=vertices[i+1], color=ego.color,ready=ego.ready;
    return `<g class="edge ${ready?'lit':''}" data-grade="${ego.grade}" style="--sin:${color}" data-ready="${ready}">
      <polygon class="case" points="${bevel(a,b,1.101,.996)}"/>
      <polygon class="led" points="${bevel(a,b,1.082,1.018)}"/>
      <polygon class="line" points="${bevel(a,b,1.037,1.023)}"/>
    </g>`;
  }).join(''));
}
export function buildSeal($){
  const at=(r,n,offset=0)=>{
    const angle=(n/7+offset)*Math.PI*2;
    return [Math.sin(angle)*r,-Math.cos(angle)*r].map(v=>v.toFixed(2)).join(',');
  };
  const poly=(r,offset=0,step=1)=>Array.from({length:7},(_,i)=>at(r,i*step,offset)).join(' ');
  let svg=`<defs>
    <linearGradient id="gold" x1="0" y1="0" x2="0" y2="1">
      <stop stop-color="#ffe793"/><stop offset=".48" stop-color="#ffc132"/><stop offset="1" stop-color="#ff8110"/>
    </linearGradient>
    <radialGradient id="haze"><stop offset=".53" stop-color="#ff7800" stop-opacity="0"/><stop offset=".7" stop-color="#ff7300" stop-opacity=".4"/><stop offset="1" stop-color="#ff4a00" stop-opacity="0"/></radialGradient>
    <mask id="opening"><rect x="-215" y="-215" width="430" height="430" fill="white"/><polygon points="${poly(124,1/14)}" fill="black"/></mask>
  </defs>
  <g mask="url(#opening)">
    <circle r="212" fill="url(#haze)"/>
    <g stroke="url(#gold)" fill="none" stroke-linejoin="round">
      <polygon points="${poly(200)}" stroke-width="2.8"/>
      <polygon points="${poly(193)}" stroke-width="1.4"/>
      <polygon points="${poly(163,1/14)}" stroke-width="2.2"/>
      <polygon points="${poly(186,0,2)}" stroke-width="1.6" opacity=".88"/>
      <polygon points="${poly(167,1/14,2)}" stroke-width="1.5" opacity=".8"/>
    </g>`;
  const glyphs=['M-6 5L0-6 6 5M-3 1H4','M-5-5L4 4M4-5L-5 5M0-7V7','M-5-6V5L5-5V6','M-5 4L0-5 5 4 0 7Z','M-5-5L0 2 5-5M0 2V7','M-4-6L4-2-4 2 4 6','M-5 6V-5L5 0H-5'];
  for(let i=0;i<7;i++){
    svg+=`<g transform="rotate(${i*360/7})" fill="none" stroke="#ffd047" stroke-linejoin="round">
      <path d="M-32 -144L0 -176L32 -144L0 -154Z M-9 -167L0 -179L9 -167" stroke-width="1.7"/>
      <path d="M0 -191L3 -184L0 -180L-3 -184Z" fill="#ffe7a6"/>
      <g transform="rotate(25.714)">
        <path d="M-36 -162H-14L-10 -160 M10 -160L14 -162H36 M-40 -149H-10L0 -143L10 -149H40" opacity=".8"/>
        <path d="${glyphs[i]}" transform="translate(0 -157) scale(1.42)" stroke-width="1.65"/>
        <path d="M-50 -165l5 4-5 4-5-4Z M50 -165l5 4-5 4-5-4Z" fill="#ffb110"/>
      </g></g>`;
  }
  $('sigil').innerHTML=svg+'</g>';
}
export function progress($,p){
  $('trace').style.setProperty('--sweep',p*360+'deg');
  $('spark').style.transform=`rotate(${p*360}deg)`;
  const a=Math.abs(((p*7+.5)%1)-.5)*2*Math.PI/7;
  $('spark').style.setProperty('--radius',(200*Math.cos(Math.PI/7)/Math.cos(a))+'px');
}
