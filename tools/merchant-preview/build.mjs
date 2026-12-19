// node tools/merchant-preview/build.mjs [输出目录]
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inventoryFiles } from '../camp-preview/inventory-assets.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const dest = resolve(process.argv[2] || 'merchant-offline');
const src = join(dest, 'Merchant-v1-source');
mkdirSync(src, { recursive: true });
const load = file => readFileSync(join(here, file), 'utf8');
const save = (name, contents) => writeFileSync(join(src, name), contents);
let html = load('template.html');
save('index.html', html);
save('使用说明.md', load('README.md'));
const files = { ...inventoryFiles };
for (const file of ['merchant.css', 'market.js', 'merchant.js']) files[file] = load(file);
for (const [file, code] of Object.entries(files)) {
  save(file, code);
  const css = file.endsWith('.css');
  const marker = css ? `<link rel="stylesheet" href="${file}">` : `<script src="${file}"></script>`;
  if (!html.includes(marker)) throw Error('模板缺少 ' + marker);
  const tag = css ? 'style' : 'script';
  html = html.replace(marker, () => `<${tag}>\n${code}\n</${tag}>`);
}
for (const file of ['smith.webp','dealers.webp','eye.webp']) {
  const bytes = readFileSync(join(here, file === 'eye.webp' ? '../../assets/icons/Base_icon/眼.webp' : file));
  save(file, bytes);
  html = html.replaceAll(`url("${file}")`, () => `url("data:image/webp;base64,${bytes.toString('base64')}")`);
}
writeFileSync(join(dest,'Merchant-v1.html'), html);
console.log('已生成商人离线版', dest);
