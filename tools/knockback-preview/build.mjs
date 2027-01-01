// node tools/knockback-preview/build.mjs [Clash-Actions.html]
import { readFileSync, writeFileSync } from 'node:fs';
import { ClashKnockback as K } from '../../module/helpers/knockback.mjs';
import { TokenRingHUD as H } from '../../module/helpers/token-ring-hud.mjs';
import { PRESETS } from '../../module/helpers/vfx/lab-presets.mjs';
import { parseProject } from '../../module/helpers/vfx/lab-project.mjs';

const data = (path) => readFileSync(new URL(path, import.meta.url));
const read = (path) => data(path).toString();
const inline = (path) =>
  read(path)
    .replace(/^import [^;]+;/gm, '')
    .replace(/^export /gm, '');
const uri = (mime, raw) => 'data:' + mime + ';base64,' + Buffer.from(raw).toString('base64');
const icon = (path) => uri('image/webp', data('../../assets/icons/' + path + '.webp'));
function figure(path, separator) {
  const src = read(path);
  const header = src.slice(0, src.indexOf('<g stroke='));
  const [before, after] = src.slice(header.length).split(separator);
  if (!after) throw Error('缺少武器图层 ' + path);
  const parts = after.split('<!-- 脸部 -->');
  const head =
    '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400" viewBox="0 0 400 400">' +
    header.slice(header.indexOf('<defs>'), header.indexOf('</defs>') + 7);
  const body = before + (parts[1] ?? '').split('</g>')[0];
  const weapon = before.slice(0, before.indexOf('>') + 1) + parts[0].split('</g>')[0];
  return [body, weapon].map((layer) => uri('image/svg+xml', head + layer + '</g></svg>'));
}
const { arcStart, arcEnd } = H.CFG;
const len = H._measure(H._polyAt(H.CFG.radius, 1)).total;
const at = (p) => (len * (arcStart + p * (arcEnd - arcStart))) / 100;
const ribbons = [
  [0, 1],
  [0, 0.33],
  [0.33, 0.66],
  [0.66, 1],
].map(([a, b]) => H._ribbon(at(a), at(b), 1));
const assets = {
  left: figure('../npc-preview/token.svg', '<!-- 次元刀 -->'),
  right: figure('rival.svg', '<!-- sword -->'),
  coin: icon('Base_icon/硬币_正面'),
  tremor: icon('Buff_icon/震颤引爆'),
  ribbons,
  effects: ['v3-slash-2', 'v3-slash-3', 'v3-strike-1', 'v3-thrust-3'].map((id) =>
    parseProject(JSON.stringify(PRESETS.find((p) => p.id === id).project)),
  ),
};
const render =
  'const prepareRenderer=(()=>{' +
  inline('../../module/helpers/vfx/lab-project.mjs') +
  '\n' +
  inline('../../module/helpers/vfx/lab-renderer.mjs') +
  '\nreturn prepareRenderer;})();';
const shared =
  'class K {static THRESHOLDS=' +
  JSON.stringify(K.THRESHOLDS) +
  ';static DELAY_CHASE=' +
  K.DELAY_CHASE +
  ';static DELAY_RECOIL=' +
  K.DELAY_RECOIL +
  ';static ' +
  K.cellsFor.toString() +
  '}';
const script = [
  '"use strict";',
  'const assets=' + JSON.stringify(assets) + ';',
  shared,
  render,
  inline('../../module/helpers/clash-tempo.mjs'),
  inline('motion.mjs'),
  inline('../../module/vendor/omggif-reader.mjs'),
  inline('../../module/helpers/action-gif.mjs'),
  inline('../../module/helpers/webm-frames.mjs'),
  inline('../../module/helpers/buff-media.mjs'),
  inline('actions.mjs'),
  inline('figures.mjs'),
  inline('library.mjs'),
  inline('buff-loop.mjs'),
  inline('editor.mjs'),
  inline('stage.mjs'),
  inline('player.mjs'),
].join('\n');
const output = read('index.html')
  .replace('/* CSS */', () => read('display.css') + '\n' + read('editor.css'))
  .replace('<!-- actions -->', () => read('editor.html'))
  .replace('/* JS */', () => script.replaceAll('</script', '<\\/script'));
writeFileSync(process.argv[2] || 'Clash-Actions.html', output);
