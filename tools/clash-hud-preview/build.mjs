// node tools/clash-hud-preview/build.mjs [--total] [output.html]
import { readFileSync, writeFileSync } from 'node:fs';
import { ClashTotalFX } from '../../module/helpers/clash-total-fx.mjs';
import { LIMBUSCOMPANY as cfg } from '../../module/config.mjs';
const file = (p) => readFileSync(new URL(p, import.meta.url));
const read = (p) => file(p).toString();
const embedded = (p) => read(p).replace(/^export /gm, '');
const image = (p) => 'data:image/webp;base64,' + file('../../assets/icons/' + p + '.webp').toString('base64');
const sins = cfg.SINS.map((k) => {
  const id = k[0].toUpperCase() + k.slice(1);
  return {
    name: cfg.SIN_LABELS_ZH[k],
    color: cfg.SIN_COLORS[k],
    frame: image('Skill/' + id + '_lv2'),
    symbol: image('Base_icon/' + id + '_icon'),
  };
});
const systemIcon = (path) => image(path.split('/assets/icons/')[1].replace(/\.webp$/, ''));
const coinImages = Object.fromEntries(
  Object.entries(ClashTotalFX.DICE_ICON).map(([key, path]) => [key, systemIcon(path)]),
);
const categories = Object.fromEntries(
  Object.entries(cfg.CATEGORY_ICON_PATHS).map(([key, path]) => [
    key,
    {
      name: cfg.CATEGORY_LABELS_ZH[key],
      icon: systemIcon(path),
    },
  ]),
);
// 离线预览直接提供内嵌图标，不依赖 Foundry 的 BUFF 注册表。
const ring = embedded('../../module/helpers/token-ring-hud.mjs').replace(
  /^import .* from "\.\/(sanity|actor-types|scene-level)\.mjs";$/gm,
  (_, name) => embedded('../../module/helpers/' + name + '.mjs'),
).replace(/^import .* from "\.\/buff-display\.mjs";$/m, 'const resolveBuffMeta = buff => buff;');
// Single-file previews inline the runtime drawing modules in dependency order.
const shared = (path) =>
  read(path)
    .replace(/^(?:import |export \{).*$/gm, '')
    .replace(/^export /gm, '');
const isTotal = process.argv[2] === '--total';
const code = [
  'const coinImages=' + JSON.stringify(coinImages) + ';',
  'const breakMs=' + ClashTotalFX.BREAK_MS + ';',
  'const categories=' + JSON.stringify(categories) + ';',
  'const sins=' + JSON.stringify(sins) + ';',
  'const {ringPainter,digitPaths}=(()=>{' + ring + '\nreturn {ringPainter,digitPaths};})();',
  embedded('../knockback-preview/figures.mjs'),
  embedded('../../module/helpers/clash-flow-edge.mjs'),
  shared('../../module/helpers/clash-tempo.mjs'),
  shared('../../module/helpers/clash-painter.mjs'),
  shared('timeline.mjs'),
  read('scene.js'),
  read('hud.js'),
  read('player.js'),
  ...(isTotal
    ? [
        'const damageLabel=' + JSON.stringify(ClashTotalFX.LABEL_DAMAGE) + ';',
        shared('total/timing.mjs'),
        read('total/bands.js'),
        read('total/preview.js'),
      ]
    : [read('preview.js')]),
].join('\n');
const html = read(isTotal ? 'total/index.html' : 'index.html')
  .replace('/* style */', () => read('style.css'))
  .replace('/* preview */', () => code.replaceAll('</script', '<\\/script'));
writeFileSync(isTotal ? process.argv[3] || 'TOTAL.html' : process.argv[2] || 'Clash-HUD.html', html);
