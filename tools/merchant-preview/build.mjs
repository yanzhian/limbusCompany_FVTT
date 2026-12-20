// node tools/merchant-preview/build.mjs [输出目录]
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inventoryFiles, previewMenuFiles } from '../camp-preview/inventory-assets.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const dest = resolve(process.argv[2] || 'merchant-offline');
const src = join(dest, 'Merchant-v5-source');
mkdirSync(src, { recursive: true });
const load = file => readFileSync(join(here, file), 'utf8');
const save = (name, contents) => writeFileSync(join(src, name), contents);
let html = load('template.html');
save('index.html', html);
save('使用说明.md', load('README.md'));
const files = { ...previewMenuFiles, 'preview-box.js':load('../camp-preview/preview-box.js'), ...inventoryFiles };
for (const file of ['merchant.css', 'market.js', 'merchant.js']) files[file] = load(file);
for (const [file, code] of Object.entries(files)) {
  save(file, code);
  const css = file.endsWith('.css');
  const marker = css ? `<link rel="stylesheet" href="${file}">` : `<script src="${file}"></script>`;
  if (!html.includes(marker)) throw Error('模板缺少 ' + marker);
  const tag = css ? 'style' : 'script';
  html = html.replace(marker, () => `<${tag}>\n${code}\n</${tag}>`);
}
for (const [name, file] of [['desk.svg','../../assets/camp-desk.svg'],['deal-frame.svg','../../assets/merchant-deal.svg']]) {
  const bytes=readFileSync(join(here,file));
  save(name,bytes);
  html=html.replaceAll(`url("${name}")`, () => `url("data:image/svg+xml;base64,${bytes.toString('base64')}")`);
}
for (const file of ['smith.webp','眼.webp','Health.webp','Sanity.webp','Starlight.webp','bag.webp']) {
  const bytes = readFileSync(join(here, file === 'smith.webp' ? file : '../../assets/icons/Base_icon/'+file));
  save(file, bytes);
  html = html.replaceAll(`url("${file}")`, () => `url("data:image/webp;base64,${bytes.toString('base64')}")`);
}
writeFileSync(join(dest,'Merchant-v5.html'), html);
console.log('已生成商人离线版', dest);
