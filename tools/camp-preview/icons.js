const paths={
  warehouse:'M2 8 12 2l10 6v13H2zM5 21V10h14v11M5 13h14M5 16h14M5 19h14M11 7h2',
  bag:'M9 5V2h6v3M5 20V9q0-4 4-4h6q4 0 4 4v12H5zM5 11H2v8h3m14-8h3v8h-3M8 20v-6h8v6M8 10h8m-2 0v2',
  user:'M8 8V6a4 4 0 0 1 8 0v2a4 4 0 0 1-8 0ZM3 21v-2q0-5 6-5l3 3 3-3q6 0 6 5v2Z',
  craft:'M2 10h20l-4 5-4 1v3l4 2H6l4-2v-3l-6-2zM3 6h10M15 2l2 2m5-2-3 4',
  hammer:'m4 4 5-2 9 7-5 5-6-7-3 1zm12 9 3-3 3 3-3 3zM10 11l3 3-8 8-3-3z',
  close:'M5 5 19 19M5 19 19 5',expand:'M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6',
  settings:'m9 3 1-1h4l1 3 2 1 3-.5 2 4-2 2v2l2 2-2 4-3-.5-2 1-1 3h-4l-1-3-2-1-3 .5-2-4 2-2v-2l-2-2 2-4 3 .5 2-1zM8 12a4 4 0 1 1 8 0 4 4 0 1 1-8 0',
  search:'M17 17 22 22M19 10.8a8.2 8.2 0 1 1-16.4 0 8.2 8.2 0 0 1 16.4 0',
  sort:'M2 5h13M2 10h10M2 15h7M2 20h4m11-10v11l-4-4m4 4 4-4',
  stash:'M4 8H1v13h22V8h-3M12 2v12l-5-5m5 5 5-5M2 17h20',
  reset:'M3 11a9 9 0 1 1 2 7M3 4v7h7',undo:'M9 5 2 12l7 7M3 12h12q6 0 6 6v1',
  mouse:'M5 10V8a7 7 0 1 1 14 0v7a7 7 0 1 1-14 0zM5 10h14M12 2v8',
  down:'m6 9 6 6 6-6',right:'m8 5 7 7-7 7',back:'m16 5-7 7 7 7',more:'m5 6 6 6-6 6m8-12 6 6-6 6',
  all:'M3 3h7v7H3zm11 0h7v7h-7zM3 14h7v7H3zm11 0h7v7h-7z',
  weapon:'M2 2l5 1 12 13-3 3L3 7zm12 18 6-6m-2 4 4 4M2 22l4-4m-2-4 6 6m-4-4 3-3m0 6 3-4m2-7 4-5 4-1-1 5-5 4',
  armor:'m9 3-5 1 1 5-2 4 2 7 7 2 7-2 2-7-2-4 1-5-5-1-3 6zm3 6v12M4 12l8 2 8-2',
  accessory:'M2 8 7 3h10l5 5-10 13zM2 8h20M12 3 8 8l4 13 4-13z',
  consume:'M8 2h8M10 2v7l-7 10q-1 3 2 3h14q3 0 2-3L14 9V2M7 14h10M9 18h2',
  material:'M2 18h6l2-5H4zM8 18l5 3H7l-5-3m8-5 5 3-2 5m-3-8-2-2 2-6h6l6 4-2 6-5 1m1-11-2 6H8m6 0 6 4m-6-4 1 5',
  box:'m2 7 10-5 10 5v11l-10 5-10-5zm0 0 10 5 10-5m-10 5v11M7 5l10 5v5',
  book:'M5 3h14v18H5q-4-2 0-4h14M4 3v14m4-9h8m-8 4h5',
  transfer:'M2 7h20l-6-5M22 17H2l6 5',rotate:'M12 3a9 9 0 1 1-8 5L3 3M4 8l5-2',
  plus:'M3 12h18M12 3v18',minus:'M3 12h18',tick:'m3 12 6 6L21 5',
  focus:'M3 8V3h5m8 0h5v5M3 16v5h5m8 0h5v-5M9 12h6m-3-3v6',
  save:'M4 4h13l4 4v13H4zM8 4v7h8V4M8 21v-6h9v6'
};
const icon = name => `<svg aria-hidden="true" viewBox="0 0 24 24" class="ico ${name}" fill="${name==='all'?'currentColor':'none'}" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="${name==='close'?2.7:1.85}"><path d="${paths[name]}"/></svg>`;
const crest=`<svg viewBox="0 0 80 80" fill="#ffb443" aria-hidden="true">
<path fill="none" stroke="currentColor" stroke-width="2" d="M26 15 4 37l16 16m33-38 23 22-16 16M25 61l15 14 15-14"/>
<path d="M39 3c2 17-26 19-15 44-3-9 4-18 9-20-4 16 9 11 13 24 4-6 3-14 1-17 7 6 8 10 7 14 8-7 9-22-2-29 2 5 0 9-3 11 3-10-1-18-10-27Z"/>
<path fill="#ff7124" d="M33 39q-7 8 4 14 4-5-4-14M20 49l40 12-2 6-40-13zM60 49l2 5-12 4-10-3zm-30 9 9 3-17 6-2-6z"/></svg>`;
// 营地顶栏的远景只由矢量建筑、桁架和架空线组成。
function skyline(){
  let seed=37;
  const random=()=> (seed=seed*16807%2147483647)/2147483647;
  let sky='';
  for(const color of ['#a06a40','#59351d','#291b12','#100e0c']){
    let x=0;
    for(;x<1400;){
      const w=Math.floor(12+random()*48), y=Math.floor(130-random()*79+['#a06a40','#59351d','#291b12','#100e0c'].indexOf(color)*10);
      sky+=`<path fill="${color}" d="M${x} 170V${y}h${w}v130Z"/>`;
      if(random()>.52)sky+=`<rect x="${x+7}" y="${y-26}" width="${w/4}" height="36" fill="${color}"/>`;
      for(let i=0;i<10;i++)if(random()>.48)sky+=`<rect x="${x+Math.round(random()*w)}" y="${y+6+Math.round(random()*42)}" width="3" height="2" fill="#ffb154" opacity=".6"/>`;
      x+=w-1;
    }
  }
  return `<svg viewBox="0 0 1400 170" preserveAspectRatio="none">
  <defs><linearGradient id="sun" x2="0" y2="1"><stop stop-color="#352418"/><stop offset=".8" stop-color="#f19c45"/></linearGradient></defs>
  <rect width="1400" height="170" fill="url(#sun)"/><circle fill="#ffca70" cx="643" cy="105" r="69"/>
  ${sky}
  <g stroke="#180f0a" fill="#180f0a"><path d="M498 153l4-130h11l4 130zm30 0 3-107h8l5 107zM812 145l3-134h15l4 134zm36 0 3-101h10l2 101z"/>
  <path stroke-width="5" d="M900 115 960 6h12l56 130M969 27l-44 42h71l-32-39m-6 6 60 76h-110l72-77" fill="none"/>
  <path fill="none" stroke-width="2.8" d="M240 -40Q380 80 510 43T967 16Q1250 109 1410 -50M240 -40Q380 60 510 40T967 16Q1250 199 1410 -50M500 -41Q698 118 969 9"/>
  <path d="M375 164V31h8v130M347 33h67v4h-67zM838 104V72l17-9 34 23v58z"/>
  </g></svg>`;
}
