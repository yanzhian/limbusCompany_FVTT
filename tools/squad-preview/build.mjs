import { TRADE_GOODS } from '../../module/helpers/trade-preview.mjs';
// node tools/squad-preview/build.mjs [output.html] [--trade]
import { readFileSync, writeFileSync } from 'node:fs';
import { TokenRingHUD } from '../../module/helpers/token-ring-hud.mjs';

const file = (path) => readFileSync(new URL(path, import.meta.url));
const read = (path) => file(path).toString();
const icons = Object.fromEntries(
  ['守护', '充能', '流血', '强壮', '迅捷', '呼吸法', '烧伤', '忍耐', '震颤'].map((name) => [
    name,
    'data:image/webp;base64,' + file('../../assets/icons/Buff_icon/' + name + '.webp').toString('base64'),
  ]),
);

// 只嵌入生命环的绘图函数和配置，不加载 Foundry 的钩子或 PIXI。
const source = read('../../module/helpers/token-ring-hud.mjs');
const start = source.indexOf('function bloodStrip(');
if (start < 0 || !source.slice(start).includes('function ringPainter(')) throw Error('请核对生命环绘图函数');
const tradeArt = Object.fromEntries(Object.values(TRADE_GOODS).map(({image}) => [
  image, 'data:image/webp;base64,' + file('../../assets/' + image).toString('base64'),
]));
for (const name of ["Health","Sanity","Starlight","bag","眼"]) {
  const path = 'icons/Base_icon/' + name + '.webp';
  tradeArt[path] = 'data:image/webp;base64,' + file('../../assets/' + path).toString('base64');
}
for (const name of ["dealers","smith"])
  tradeArt[name] = 'data:image/webp;base64,' + file('../merchant-preview/' + name + '.webp').toString('base64');
const tradeCSS = read('../../styles/secondary-dialog.css') + read('../../styles/trade-preview.css');
const code = [
  'const tradeArt = ' + JSON.stringify(tradeArt) + ';',
  'const startWithTrade = ' + process.argv.includes('--trade') + ';',
  ...['helpers/grid-layout','helpers/grid-ghost','helpers/trade-position','helpers/trade-preview','sheets/squad-actions','sheets/trade-preview'].map(path =>
    read('../../module/' + path + '.mjs').replace(/^import [^;]+;$/gm, '').replace(/^export /gm, '')),
  'const icons = ' + JSON.stringify(icons) + ';',
  'const TokenRingHUD = { CFG: ' + JSON.stringify(TokenRingHUD.CFG) + ' };',
  read('../../module/helpers/sanity.mjs').replace(/^export /gm, ''),
  source.slice(start).replace(/^export /gm, ''),
  read('../../module/helpers/squad-vitals.mjs')
    .replace(/^import [^;]+;$/gm, '')
    .replace(/^export /gm, ''),
  read('../../module/helpers/squad-motion.mjs').replace(/^export /gm, ''),
  'const refreshMotion = squadFlow(document).refresh;',
  read('portraits.js'),
  read('station.js'),
  read('preview.js'),
].join('\n');
const html = read('template.html')
  .replace(
    '/* styles */',
    () =>
      read('../../styles/squad-hud.css')
        .replace(':host {', ':root {')
        .replace(/  all: initial;.*\n/, '')
        .replace('.panel {', '.tools, .panel {') + read('style.css') + tradeCSS,
  )
  .replace('/* preview */', () => code);
writeFileSync(process.argv.slice(2).find(arg => !arg.startsWith('--')) ?? new URL('Squad.html', import.meta.url), html);
