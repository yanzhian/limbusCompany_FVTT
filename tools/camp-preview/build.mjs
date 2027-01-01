// node tools/camp-preview/build.mjs [输出目录]。无需网络、打包工具或运行中的 FVTT。
import { readFileSync as read, writeFileSync as write, mkdirSync, existsSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inventoryFiles, previewMenuFiles, campCss, imageCount } from './inventory-assets.mjs';
import { OPEN_MS } from '../../module/sheets/fullscreen-motion.mjs';
const here = dirname(fileURLToPath(import.meta.url));
const base = resolve(here,'../..');
const dest = resolve(process.argv[2] || 'camp-offline');
const version = 'Camp-v9';
const src = join(dest,version+'-source');
mkdirSync(src,{recursive:true});
const load = name => read(join(here,name),'utf8');
const files = { ...previewMenuFiles, ...inventoryFiles, 'camp.css':campCss,
  'opening.css':load('opening.css'), 'opening.js':load('../../module/sheets/camp-opening.mjs').replace('export function','function'), 'camp.js':load('camp.js') };
let html=load('template.html').replace('__OPEN_MS__',String(OPEN_MS));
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
write(join(dest,version+'.html'),html);
console.log('营地离线版',dest,imageCount,'张物品图');
