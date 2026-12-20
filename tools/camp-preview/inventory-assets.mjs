// 营地与商人离线包共用项目的物品素材、网格算法、描边和图标。
import { readFileSync as read } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
const here = dirname(fileURLToPath(import.meta.url));
const base = resolve(here,'../..');
const load = name => read(join(here,name),'utf8');
const catalog = load('catalog.js');
const pictures = {};
for (const [id,[file]] of Object.entries(runInNewContext(catalog + '\nCATALOG'))) {
  const asset = file.includes('/') ? file : 'equipment/'+file;
  pictures[id] = 'data:image/webp;base64,'+read(join(base,'assets',asset+'.webp')).toString('base64');
}
// 从系统源码抽取不依赖 Foundry 的纯函数，离线版与正式版共用落位与容器限制。
function pure(name, end) {
  const code=read(join(base,'module/helpers/'+name+'.mjs'),'utf8');
  const cutoff=code.indexOf(end);
  if (cutoff<0) throw Error('请检查 '+name+' 的函数边界');
  return code.slice(0,code.lastIndexOf('/**',cutoff)).replace(/^export /gm,'');
}
const engine = pure('grid-layout','export function buildCells')+pure('container-rules','export async function wouldNest');
// 以角色卡的实际样式为准。离线包中各网格和拖动图块共用一份 CSS。
const sheet = read(join(base,'styles/fullscreen-character.css'),'utf8');
const common = read(join(base,'styles/limbusCompany_FVTT.css'),'utf8');
const cells = sheet.match(/\[data-ui="bag-grid"\] \.cg-(?:cell|item-tile) \{[^}]*\}/g);
const palette = common.match(/\.limbuscompany \.cg-item-tile\.rarity-\w+\s*\{[^}]*\}/g);
if (cells?.length!==2 || palette?.length!==5) throw Error('请检查角色卡的格子和稀有度 CSS 选择器');
// 离线单页沿用 id，FVTT 的控件在每个表单内以 data-ui 定位。
const shared = read(join(base,'styles/fullscreen-camp.css'),'utf8')
  .split('/* FVTT 窗口 */')[0].replace(/\[data-ui="(\w+)"\]/g,'#$1');
const gridStart = shared.indexOf('/* 营地物品格 */');
if (gridStart < 0 || shared.includes('.lc-camp-window >')) throw Error('请检查全屏营地 CSS 的分段标记');
const gridCss = cells.join('\n').replaceAll('[data-ui="bag-grid"] ', '')+'\n'
  +palette.join('\n').replaceAll('.limbuscompany .cg-item-tile', '')+'\n'+'.lc-camp {\n'+shared.slice(gridStart);
export const inventoryFiles = {
  'inventory-grid.css':gridCss,
  'catalog.js':catalog,
  'icons.js':read(join(base,'module/sheets/camp-art.mjs'),'utf8').replace(/^export .*$/m,''),
  'engine.js':engine, 'images.js':'const ART='+JSON.stringify(pictures)+';',
};
export const campCss = shared.slice(0,gridStart)+'}';
export const imageCount = Object.keys(pictures).length;

// 商人与战利品使用同一套物品菜单。
const menuModule = read(join(base,'module/sheets/item-menu.mjs'),'utf8').replace('export function','function');
const systemStyles = read(join(base,'styles/limbusCompany_FVTT.css'),'utf8');
const menuStyle = systemStyles.slice(systemStyles.indexOf('nav.context-menu,'),systemStyles.indexOf('nav.context-menu hr'));
export const previewMenuFiles = {
  'item-menu.js': menuModule + '\n' + load('preview-menu.js'),
  'item-menu.css': menuStyle + `
  nav.limbus-context-menu {--bg-mid:#201c16;--border-gold:#997045;--text-main:#efd5b5;--text-sub:#c69d72;--gold-active:#ffd17d;--font-main:inherit;}
  nav.limbus-context-menu li.context-item{font-size:15px;padding:7px 14px}
  nav.limbus-context-menu svg{width:16px;height:16px}
  #form:has(.detail){overflow:auto}`,
};
