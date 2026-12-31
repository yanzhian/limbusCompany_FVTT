// node tools/squad-preview/build.mjs [output.html]
import { readFileSync, writeFileSync } from 'node:fs';
import { digitPaths } from '../../module/helpers/token-ring-hud.mjs';

const file = (path) => readFileSync(new URL(path, import.meta.url));
const read = (path) => file(path).toString();
const icons = Object.fromEntries(
  ['守护', '充能', '流血', '强壮', '迅捷', '呼吸法', '烧伤', '忍耐', '震颤'].map((name) => [
    name,
    'data:image/webp;base64,' + file('../../assets/icons/Buff_icon/' + name + '.webp').toString('base64'),
  ]),
);
// The prototype reuses the in-game HP glyphs and sanity scale, without loading Foundry.
const code = [
  'const icons = ' + JSON.stringify(icons) + ';',
  'let glyphs;',
  digitPaths.toString(),
  read('../../module/helpers/sanity.mjs').replace(/^export /gm, ''),
  read('portraits.js'),
  read('station.js'),
  read('preview.js'),
].join('\n');
const html = read('template.html')
  .replace('/* styles */', () => read('style.css'))
  .replace('/* preview */', () => code);
writeFileSync(process.argv[2] ?? new URL('Squad.html', import.meta.url), html);
