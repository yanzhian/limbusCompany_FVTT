// node tools/activity-preview/build.mjs [Activity-Editor.html]
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { LIMBUSCOMPANY as cfg } from '../../module/config.mjs';
import { CustomBuffRegistry } from '../../module/helpers/custom-buffs.mjs';
import { resolveBuffMeta } from '../../module/helpers/buff-display.mjs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const asset = (path) => {
  if (!path) return '';
  const file = new URL('../../' + path.replace(/^systems\/limbusCompany_FVTT\//, ''), import.meta.url);
  if (!existsSync(file)) return '';
  const type = file.pathname.endsWith('.svg') ? 'svg+xml' : file.pathname.split('.').pop();
  return 'data:image/' + type + ';base64,' + readFileSync(file).toString('base64');
};
const buffs = [];
const groupNames = { positive: '增益', negative: '减益', special: '特殊', custom: '自定义' };
const hints = {
  burn: '回合结束时消耗 1 层，按强度造成伤害',
  bleed: '攻击时消耗 1 层，按强度造成伤害',
  tremor: '引爆时按强度前移混乱阈值',
  rupture: '受伤时消耗 1 层，按强度追加伤害',
  sinking: '受伤时消耗 1 层，按强度减少理智',
  breathing: '每级提供 5% 暴击概率，暴击时减少层数',
  charge: '可作为技能的消耗资源',
  chaos: '混乱期间受到的物理伤害提高',
  panic: '无法使用基础技能和守备技能',
  mourningReload: '回合开始时消耗层数，补充生蝶·亡蝶',
};
const seen = new Set();
for (const group of ['special', 'positive', 'negative', 'custom']) {
  const keys = [...cfg.BUFF_GROUPS[group]];
  if (group === 'special') keys.push(...cfg.CHAOS_TYPES);
  if (group === 'custom') keys.push(...CustomBuffRegistry.keys());
  for (const key of keys) {
    const { label, icon, description } = resolveBuffMeta({ type: key });
    if (seen.has(label)) continue;
    seen.add(label);
    buffs.push({
      key,
      label,
      icon: asset(icon) || asset('assets/icons/Buff_icon/' + label + '.webp'),
      group: groupNames[group],
      hint: hints[key] ?? description.split(/[\n。]/)[0].replace(/^[·\s-]+/, ''),
      triggerable: key !== 'tremor' && (cfg.BUFF_GROUPS.special.includes(key) || CustomBuffRegistry.has(key)),
      tremor: !!CustomBuffRegistry.get(key)?.specialTremor,
    });
  }
}
const list = (obj, labels) =>
  Object.entries(labels).map(([key, label]) => ({ key, label, icon: asset(obj[key]) }));
const data = {
  buffs,
  triggers: cfg.ACTIVITY_TRIGGERS,
  sins: list(cfg.SIN_ICON_PATHS, cfg.SIN_LABELS_ZH),
  damage: list(cfg.CATEGORY_ICON_PATHS, { slash: '斩击', blunt: '打击', pierce: '突刺' }),
  skills: ['次元斩', '连续次元斩', '次元撕裂', '护卫', '血炎乱舞', '利爪撕裂', '斩击', '斩割'].map(
    (label) => ({ label, key: label, icon: asset('assets/skill/' + label + '.webp') }),
  ),
  frame: asset('assets/icons/Skill/Envy_lv2.webp'),
  scene: asset('assets/skill/20109_e_cg.webp'),
  desk: asset('assets/camp-desk.svg'),
};
const css = read('../../styles/item-sheet.css') + '\n' + read('editor.css');
const scripts = [
  read('../../module/sheets/item-buttons.mjs').split('export function decorateItemButtons')[0],
  'const DATA = ' + JSON.stringify(data) + ';',
  read('choices.js'),
  read('fields.js'),
  read('editor.js'),
  read('popup.js'),
  read('events.js'),
].join('\n');
const page = read('index.html')
  .replace('</title>', () => '</title>\n    <link rel="icon" href="' + data.skills[0].icon + '">')
  .replace('<!-- CSS -->', () => '<style>' + css + '</style>')
  .replace(
    '<!-- JS -->',
    () => '<script>\n"use strict";\n' + scripts.replaceAll('</script', '<\\/script') + '\n</script>',
  );
writeFileSync(process.argv[2] || 'Activity-Editor.html', page);
console.log(
  data.triggers.length +
    ' 个时机，' +
    buffs.length +
    ' 个状态，' +
    buffs.filter((b) => b.icon).length +
    ' 个状态图标',
);
