// node tools/item-preview/build.mjs [Item-Buttons.html]  (handlebars 4)
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { SPREAD_MODES } from '../../module/helpers/weight-spread.mjs';
import { LIMBUSCOMPANY as config } from '../../module/config.mjs';
const require = createRequire(import.meta.url);
const hbs = require('handlebars');
const read = (file) => readFileSync(new URL(file, import.meta.url), 'utf8');
const types = Object.keys(JSON.parse(read('../../system.json')).documentTypes.Item);
const runtime = readFileSync(require.resolve('handlebars/dist/handlebars.runtime.min.js'), 'utf8');
const uri = (file) =>
  'data:image/' +
  (file.endsWith('.svg') ? 'svg+xml' : file.split('.').pop()) +
  ';base64,' +
  readFileSync(new URL('../../assets/' + file, import.meta.url)).toString('base64');
const embed = (s) =>
  s.replace(/(?:systems\/limbusCompany_FVTT\/assets\/|asset:)([^"'()]+?\.(?:webp|png|svg))/g, (_, file) =>
    uri(file),
  );

// 只嵌入当前卡片用到的样式段，避免引入游戏窗口、画布和角色卡的全局覆盖。
const sheetCss = read('../../styles/limbusCompany_FVTT.css');
function between(start, end) {
  const a = sheetCss.indexOf(start);
  const b = sheetCss.indexOf(end, a);
  if (a < 0 || b < 0) throw Error('Item CSS section missing: ' + start);
  return sheetCss.slice(a, b);
}
const styles = [
  between(':root {', '/* ─── 按钮基础样式'),
  between('.limbuscompany .dice-type-badge {', '.limbuscompany .resource-bar-fill.sanity-fill'),
  between('.limbuscompany .action-btn {', '/* ─── §3-H'),
  between('.limbuscompany.item-sheet {', '/* ─── §3-O'),
  between('.limbuscompany .skillbook-toolbar {', '/* ═══ 背景创建向导'),
  between('.limbuscompany .background-sheet .equip-info-col', '.limbus-ready-sparkle {'),
  between('.limbuscompany .rb-toolbar {', '/* ══ 窗口标题栏整合'),
  between('.limbuscompany .spread-box {', '/* ── 容量扩散'),
  between('.skill-sheet .equip-header { position: relative;', '/* Title 卡标题条里的训练等级'),
  between('.dice-type-badge.duality-badge,', '/* 快捷操作由底部 HUD'),
]
  .join('\n')
  .replace(/\/\*[\s\S]*?\*\//g, '');
const partial = 'systems/limbusCompany_FVTT/templates/partials/activity-editor.hbs';
const precompile = (path) =>
  'Handlebars.template(' + hbs.precompile(embed(read('../../templates/' + path + '.hbs'))) + ')';
const sheets = [...new Set(types.map((type) => (type === 'material' ? 'consumable' : type)))];
const templates = sheets.map((type) => type + ':' + precompile('item/' + type + '-sheet')).join(',\n');
const cfg = Object.fromEntries(
  [
    'SINS',
    'SIN_COLORS',
    'SIN_LABELS_ZH',
    'SIN_ICON_PATHS',
    'CATEGORY_LABELS_ZH',
    'CATEGORY_ICON_PATHS',
    'RESISTANCE_VALUES',
    'EGO_GRADES',
  ].map((key) => [key, config[key]]),
);
const script = [
  runtime,
  'Handlebars.registerPartial("' + partial + '",' + precompile('partials/activity-editor') + ');',
  'const previewActivities = Handlebars.template(' + hbs.precompile(read('activities.hbs')) + ');',
  'const templates = {' + templates + '};',
  'const spreadModes = ' + JSON.stringify(SPREAD_MODES) + ';',
  'const config = ' + embed(JSON.stringify(cfg)) + ';',
  embed(read('data.js')),
  read('../../module/sheets/item-buttons.mjs').replace(/^export function /gm, 'function ').replace(/^export \{.*?\};/gm, ''),
  read('buttons.js'),
  read('preview.js'),
].join('\n');
const html = read('template.html')
  .replace(
    '<!-- style -->',
    () => '<style>' + embed(styles + read('stage.css') + read('../../styles/item-sheet.css') + read('buttons.css')) + '</style>',
  )
  .replace('<!-- script -->', () => '<script>' + script.replaceAll('</script', '<\\/script') + '</script>');
writeFileSync(process.argv[2] || 'Item-Buttons.html', html);
