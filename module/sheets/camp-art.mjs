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
  lock:'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3m-4 4v3',
  unlock:'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0m-4 7v3',
  plus:'M3 12h18M12 3v18',minus:'M3 12h18',tick:'m3 12 6 6L21 5',
  focus:'M3 8V3h5m8 0h5v5M3 16v5h5m8 0h5v-5M9 12h6m-3-3v6',
  save:'M4 4h13l4 4v13H4zM8 4v7h8V4M8 21v-6h9v6'
};
const icon = name => `<svg width="24" height="24" aria-hidden="true" viewBox="0 0 24 24" class="ico ${name}" fill="${name==='all'?'currentColor':'none'}" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="${name==='close'?2.7:1.85}"><path d="${paths[name]}"/></svg>`;
const crest=`<svg width="69" height="69" viewBox="0 0 80 80" fill="#f1c381" aria-hidden="true">
<path fill="none" stroke="currentColor" stroke-width="2" d="M26 15 4 37l16 16m33-38 23 22-16 16M25 61l15 14 15-14"/>
<path d="M39 3c2 17-26 19-15 44-3-9 4-18 9-20-4 16 9 11 13 24 4-6 3-14 1-17 7 6 8 10 7 14 8-7 9-22-2-29 2 5 0 9-3 11 3-10-1-18-10-27Z"/>
<path fill="#ad6935" d="M33 39q-7 8 4 14 4-5-4-14M20 49l40 12-2 6-40-13zM60 49l2 5-12 4-10-3zm-30 9 9 3-17 6-2-6z"/></svg>`;
const funnel='<svg width="26" height="23" viewBox="0 0 48 40" class="ico" aria-hidden="true"><path fill="currentColor" d="M0 1h48L29.2 21v17.8L19 32.7V21Z"/></svg>';

// 每格用 100 个绘图单位，横放和竖放的物品共用相同的边距和线宽。
function tileFrame(w,h,stripeId="camp-stripe"){
  const W=100*w,H=100*h;
  const rect=inset=>`x="${inset}" y="${inset}" width="${W-2*inset}" height="${H-2*inset}"`;
  return `<svg width="48" height="48" class="tile-frame" aria-hidden="true" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
    <rect ${rect(1)} fill="#0c0906"/>
    <rect ${rect(3)} fill="none" stroke="var(--rim-color,#99784d)" stroke-width="var(--rim-width,1.3)"/>
    <rect ${rect(5)} fill="none" stroke="url(#${stripeId})" stroke-width=".12" opacity=".12"/>
    <rect ${rect(6)} fill="#1e1610" stroke="#5e4933" stroke-width=".9"/>
  </svg>`;
}

const numerals = ["", "I", "II", "III", "IV", "V"];
function marks(tier) {
  return numerals[tier] ? '<i class="grade" aria-hidden="true">' + numerals[tier] + '</i>' : "";
}

// 项目图标的透明留白、斜放角度和适配占格。其他素材保留原始比例。
const artwork = {
  "equipment/黎明事务所-风衣.webp": [2, 3, 0, 1.32],
  "equipment/W公司-3级空间稳定甲.webp": [2, 3, 0, 1.37],
  "equipment/四协会-长袍.webp": [2, 3, 0, 1.32],
  "equipment/拇指-西装.webp": [2, 3, 0, 1.33],
  "equipment/拇指-礼帽.webp": [2, 1, 0, 1.3],
  "equipment/中指-墨镜.webp": [2, 1, 0, 1.7],
  "equipment/箭矢-死箭袋.webp": [3, 1, 48, 2.18],
  "equipment/死之弓.webp": [4, 2, -49, 1.73],
  "equipment/二协会-巨剑.webp": [4, 1, 46, 3.43],
  "equipment/W公司-次元刀.webp": [4, 1, 44, 3.33],
  "equipment/烙印工坊-晨炎.webp": [4, 1, -45, 3.46],
  "equipment/四协会-匕首.webp": [2, 1, 43, 1.72],
  "equipment/烙印-义体.webp": [1, 2, -39, 1.78],
  "equipment/木棍.webp": [2, 1, 55, 1.93],
  "material/建材箱.webp": [3, 2, 0, 1.22],
  "material/工具箱.webp": [2, 1, 0, 1.43],
  "material/斧头.webp": [2, 1, -40, 1.85],
  "material/木材.webp": [2, 1, 31, 1.36],
};

function tileArt(path, w, h, rotated) {
  let file = String(path ?? "").split(/[?#]/)[0];
  try { file = decodeURIComponent(file); } catch { /* 文件名可能包含单独的百分号 */ }
  const key = file.split("systems/limbusCompany_FVTT/assets/").pop();
  const preset = artwork[key];
  const portrait = w < h;
  if (preset && Math.max(w,h) === Math.max(preset[0],preset[1]) && Math.min(w,h) === Math.min(preset[0],preset[1])) {
    const turn = portrait !== (preset[0] < preset[1]);
    const size = preset[3] * (w > 1 && h > 1 ? 84 : 92) * Math.min(w, h);
    return { iw: size / w, ih: size / h, angle: preset[2] + (turn ? 90 : 0) };
  }
  return { iw: rotated ? 96 * h / w : 96, ih: rotated ? 96 * w / h : 96, angle: rotated ? 90 : 0 };
}

export { icon, crest, funnel, tileFrame, marks, numerals, tileArt };
