// node tools/camp-preview/build.mjs [输出目录]。无需网络、打包工具或运行中的 FVTT。
import { readFileSync as read, writeFileSync as write, mkdirSync, existsSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
const here = dirname(fileURLToPath(import.meta.url));
const base = resolve(here,'../..');
const dest = resolve(process.argv[2] || 'camp-offline');
const src = join(dest,'Camp-v6-source');
mkdirSync(src,{recursive:true});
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
const files = {
  'inventory-grid.css':gridCss,
  'camp.css':shared.slice(0,gridStart)+'}', 'catalog.js':catalog,
  'icons.js':read(join(base,'module/sheets/camp-art.mjs'),'utf8').replace(/^export .*$/m,''),
  'engine.js':engine, 'images.js':'const ART='+JSON.stringify(pictures)+';', 'camp.js':load('camp.js'),
};
let html=load('template.html');
const desk = ['desk.png','desk.webp'].find(file=>existsSync(join(here,file))) ?? 'desk.svg';
html = html.replace('desk.svg',desk);
write(join(src,'index.html'),html);
for (const [file,path,mime] of [
  [desk,desk==='desk.svg'?join(base,'assets/camp-desk.svg'):join(here,desk),desk.endsWith('.svg')?'svg+xml':desk.split('.')[1]],
  ['bag.webp',join(base,'assets/icons/Base_icon/bag.webp'),'webp']
]) {
  const image = read(path);
  write(join(src,file),image);
  html = html.replace('src="'+file+'"','src="data:image/'+mime+';base64,'+image.toString('base64')+'"');
}
write(join(src,'使用说明.md'),load('README.md'));
for (const [name,code] of Object.entries(files)) {
  write(join(src,name),code);
  html = name.endsWith('css')
    ? html.replace(`<link rel="stylesheet" href="${name}">`,()=>`<style>\n${code}\n</style>`)
    : html.replace(`<script src="${name}"></script>`,()=>`<script>\n${code}\n</script>`);
}
write(join(dest,'Camp-v6.html'),html);
console.log('营地离线版',dest,Object.keys(pictures).length,'张物品图');
