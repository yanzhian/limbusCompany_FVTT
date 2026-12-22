// node tools/npc-preview/build.mjs [NPC.html]
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { LIMBUSCOMPANY } from '../../module/config.mjs';
import { inventoryFiles, previewMenuFiles } from '../camp-preview/inventory-assets.mjs';
import { renderLoot } from '../loot-preview/build.mjs';

const require = createRequire(import.meta.url);
const hbs = require('handlebars');
const read = (file) => readFileSync(new URL(file, import.meta.url), 'utf8');
const uri = (file) =>
  'data:image/' +
  (file.endsWith('.svg') ? 'svg+xml' : file.split('.').pop()) +
  ';base64,' +
  readFileSync(new URL(file, import.meta.url)).toString('base64');
const embed = (text) =>
  text.replace(/(?:systems\/limbusCompany_FVTT\/|\.\.\/)assets\/[^"'()]+?\.(webp|png)/g, (path) =>
    uri('../../assets/' + path.split('assets/')[1]),
  );
const inline = (file) => read(file).replace(/^export /gm, '');
const css = read('../../styles/limbusCompany_FVTT.css');
const tileStyles = css.match(/\.limbuscompany \.cg-(?:item-tile|tile-icon)[^{\n]*\{[^}]*\}/g).join('\n');
const styles = [
  tileStyles,
  previewMenuFiles['item-menu.css'],
  embed(read('../../styles/fullscreen-character.css')),
  read('../../styles/fullscreen-loot.css').split('/* 共用确认框 */')[1],
  read('../../styles/fullscreen-npc.css').replaceAll('.lc-npc-window', '.lc-fullscreen-window'),
  read('npc.css').replaceAll('platform.svg', uri('platform.svg')),
].join('\n');

const template = embed(read('../../templates/actor/fullscreen-character.hbs'))
  .replaceAll('玩家头像', 'NPC 头像')
  .replace('右侧内容区', '角色资料');
const runtime = readFileSync(require.resolve('handlebars/dist/handlebars.runtime.min.js'), 'utf8');
const config = Object.fromEntries(
  [
    'SINS',
    'SIN_LABELS_ZH',
    'SIN_ICON_PATHS',
    'SIN_COLORS',
    'CATEGORY_LABELS_ZH',
    'CATEGORY_ICON_PATHS',
    'RARITY_LABELS',
    'RARITY_COLORS',
  ].map((k) => [k, LIMBUSCOMPANY[k]]),
);
config.training = Array.from({ length: 6 }, (_, stage) => ({
  min: LIMBUSCOMPANY.trainStageMinLevel(stage),
  costs: [1, 2, 3].map((lv) => LIMBUSCOMPANY.trainUpgradeCost(lv, stage)),
}));
config.xp = Array.from({ length: 101 }, (_, lv) => LIMBUSCOMPANY.getXpForLevel(lv));
const art = {
  token: uri('token.svg'),
  cap: uri('../../assets/equipment/W公司-充能帽.webp'),
  panic: uri('../../assets/panice/Public_Panic.png'),
};
for (const dir of ['icons/Skill', 'icons/Base_icon', 'skill', 'icons/Buff_icon']) {
  for (const f of readdirSync(new URL('../../assets/' + dir, import.meta.url))) {
    if (dir === 'icons/Buff_icon' && !/^(攻击等级提升|迅捷|流血|烧伤|充能|破裂)\.webp$/.test(f)) continue;
    if (dir === 'skill' && !/^(60px-10216|60px-10508|20509_e_cg|400px-21207_e_cg)/.test(f)) continue;
    if (/\.webp$/.test(f)) art[f.slice(0, -5)] = uri('../../assets/' + dir + '/' + f);
  }
}
const catalog = inline('../../module/sheets/fullscreen-catalog.mjs')
  .replace(/^[\s\S]*?const PAGE_SIZE/, 'const PAGE_SIZE')
  .replace('BASE + "Starlight.webp"', 'art.Starlight');
const loot = renderLoot().replace(
  '<head>',
  `<head>
  <script>window.lootPreview = parent.lootSession;</script>
  <style>#scene #crate{width:345px;height:345px;opacity:.8;filter:grayscale(.85) drop-shadow(0 12px 6px #000)}
  #sheet #scene{background:url("${uri('platform.svg')}") center/cover}</style>`,
);
const script = [
  'const art=' + JSON.stringify(art),
  'const config=' + embed(JSON.stringify(config)),
  'const renderSheet=Handlebars.template(' + hbs.precompile(template) + ')',
  'const lootPage=' + JSON.stringify(loot),
  inline('session.mjs'),
  inline('../../module/helpers/observation.mjs'),
  inventoryFiles['engine.js'],
  inventoryFiles['icons.js'],
  inventoryFiles['catalog.js'],
  inventoryFiles['images.js'],
  read('../merchant-preview/market.js'),
  previewMenuFiles['item-menu.js'],
  inline('../../module/helpers/sanity.mjs'),
  inline('../../module/helpers/check-prompt.mjs'),
  inline('../../module/sheets/fullscreen-data.mjs'),
  catalog,
  read('data.js'),
  read('observe-ui.js'),
  read('npc.js'),
].join(';\n');
writeFileSync(
  process.argv[2] || 'NPC.html',
  read('template.html')
    .replace('<!-- styles -->', () => '<style>' + styles + '</style>')
    .replace(
      '<!-- scripts -->',
      () =>
        '<script>' +
        runtime +
        '\n</script><script>\n"use strict";\n' +
        script.replace(/<\/script/gi, '<\\/script') +
        '\n</script>',
    ),
);
