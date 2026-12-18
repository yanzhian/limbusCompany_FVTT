// node tools/camp-preview/build.mjs [输出目录]。无需网络、打包工具或运行中的 FVTT。
import { readFileSync as read, writeFileSync as write, mkdirSync, existsSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
const here = dirname(fileURLToPath(import.meta.url));
const base = resolve(here,'../..');
const dest = resolve(process.argv[2] || 'camp-offline');
const src = join(dest,'Camp-v3-source');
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
const glow = common.match(/\.limbuscompany \.cg-item-tile(?:\.rarity-\w+\s*|\[class\*="rarity-"\]::before )\{[^}]*\}/g);
if (cells?.length!==2 || glow?.length!==6) throw Error('请检查角色卡的格子和稀有度 CSS 选择器');
const gridCss = cells.join('\n').replaceAll('[data-ui="bag-grid"] ', '')+'\n'
  +glow.join('\n').replaceAll('.limbuscompany ', '').replaceAll('.cg-item-tile.rarity-', '.rarity-')+'\n'+load('inventory-grid.css');
const files = {
  'inventory-grid.css':gridCss,
  'camp.css':load('camp.css'),'catalog.js':catalog,'icons.js':load('icons.js'),
  'engine.js':engine, 'images.js':'const ART='+JSON.stringify(pictures)+';', 'camp.js':load('camp.js'),
};
let html=load('template.html');
const desk = ['desk.png','desk.webp','desk.svg'].find(file=>existsSync(join(here,file)));
html = html.replace('desk.svg',desk);
write(join(src,'index.html'),html);
for (const [file,path,mime] of [
  [desk,join(here,desk),desk.endsWith('.svg')?'svg+xml':desk.split('.')[1]],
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
write(join(dest,'Camp-v3.html'),html);
console.log('营地离线版',dest,Object.keys(pictures).length,'张物品图');
