// node tools/camp-preview/build.mjs [输出目录]。无需网络、打包工具或运行中的 FVTT。
import { readFileSync as read, writeFileSync as write, mkdirSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
const here = dirname(fileURLToPath(import.meta.url));
const base = resolve(here,'../..');
const dest = resolve(process.argv[2] || 'camp-offline');
const src = join(dest,'Camp-v1-source');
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
const files = {
  'camp.css':load('camp.css'),'catalog.js':catalog,'icons.js':load('icons.js'),
  'engine.js':engine, 'images.js':'const ART='+JSON.stringify(pictures)+';', 'camp.js':load('camp.js'),
};
let html=load('template.html');
write(join(src,'index.html'),html);
write(join(src,'使用说明.md'),load('README.md'));
for (const [name,code] of Object.entries(files)) {
  write(join(src,name),code);
  html = name.endsWith('css')
    ? html.replace(`<link rel="stylesheet" href="${name}">`,()=>`<style>\n${code}\n</style>`)
    : html.replace(`<script src="${name}"></script>`,()=>`<script>\n${code}\n</script>`);
}
write(join(dest,'Camp-v1.html'),html);
console.log('营地离线版',dest,Object.keys(pictures).length,'张物品图');
