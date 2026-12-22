// node tools/loot-preview/build.mjs [输出目录]
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inventoryFiles, previewMenuFiles } from '../camp-preview/inventory-assets.mjs';
const here = dirname(fileURLToPath(import.meta.url));
const load = (file) => readFileSync(join(here, file), 'utf8');

export function renderLoot(save = () => {}) {
  // 复用商人的玩家区域与网格，不加载交易控制器。
  const player = load('../merchant-preview/template.html').match(/<section id="customer"[\s\S]*?(?=\s*<\/main>)/);
  if (!player) throw Error('未找到商人卡玩家面板');
  let html = load('template.html').replace('<!-- player -->', player[0]);
  save('index.html', html);
  save('使用说明.md', load('README.md'));
  const files = {
    ...previewMenuFiles, 'preview-box.js':load('../camp-preview/preview-box.js'), ...inventoryFiles,
    'merchant.css': load('../merchant-preview/merchant.css').replace('url("smith.webp")', 'none'),
    'market.js': load('../merchant-preview/market.js'),
    'loot.css': load('loot.css'),
    'loot.js': load('loot.js'),
  };
  for (const [file, code] of Object.entries(files)) {
    save(file, code);
    const css = file.endsWith('.css');
    const marker = css ? '<link rel="stylesheet" href="' + file + '">' : '<script src="' + file + '"></script>';
    if (!html.includes(marker)) throw Error('缺少 ' + marker);
    html = html.replace(marker, () => (css ? '<style>' + code + '</style>' : '<script>' + code + '</script>'));
  }
  for (const name of [
    'desk.svg',
    'deal-frame.svg',
    '眼.webp',
    'Health.webp',
    'Sanity.webp',
    'Starlight.webp',
    'bag.webp',
  ]) {
    const file =
      { 'desk.svg': 'camp-desk.svg', 'deal-frame.svg': 'merchant-deal.svg' }[name] || 'icons/Base_icon/' + name;
    const data = readFileSync(join(here, '../../assets', file));
    save(name, data);
    const type = name.endsWith('svg') ? 'svg+xml' : 'webp';
    html = html.replaceAll(
      'url("' + name + '")',
      () => 'url("data:image/' + type + ';base64,' + data.toString('base64') + '")',
    );
  }
  return html;
}

if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dest = resolve(process.argv[2] || 'loot-offline');
  const src = join(dest, 'Loot-v4-source');
  mkdirSync(src, { recursive: true });
  const html = renderLoot((file, data) => writeFileSync(join(src, file), data));
  writeFileSync(join(dest, 'Loot-v4.html'), html);
}
