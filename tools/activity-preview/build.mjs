// node tools/activity-preview/build.mjs [Activity-Editor.html]
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { activityCatalog } from '../../module/activity-editor/catalog.mjs';
const root = '../../module/activity-editor/';
const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const asset = (path) => {
  if (!path) return '';
  const file = new URL('../../' + path.replace(/^systems\/limbusCompany_FVTT\//, ''), import.meta.url);
  if (!existsSync(file)) return '';
  const type = file.pathname.endsWith('.svg') ? 'svg+xml' : file.pathname.split('.').pop();
  return 'data:image/' + type + ';base64,' + readFileSync(file).toString('base64');
};
const data = {
  ...activityCatalog(asset),
  bulletRules: JSON.parse(read('bullet.json')),
  skills: ['次元斩', '连续次元斩', '次元撕裂', '护卫', '血炎乱舞', '利爪撕裂', '斩击', '斩割'].map(
    (label) => ({ label, key: label, icon: asset('assets/skill/' + label + '.webp') }),
  ),
  frame: asset('assets/icons/Skill/Envy_lv2.webp'),
  scene: asset('assets/skill/20109_e_cg.webp'),
  desk: asset('assets/camp-desk.svg'),
};
const css = read('../../styles/item-sheet.css') + '\n' + read(root + 'editor.css');
const inline = (file) =>
  read(root + file)
    .replace(/^import [^;]+;/gm, '')
    .replace(/^export /gm, '');
const scripts = [
  read('../../module/sheets/item-buttons.mjs').split('export function decorateItemButtons')[0],
  'const DATA = ' + JSON.stringify(data) + ';',
  inline('../helpers/activity-trigger.mjs'),
  inline('fields.mjs'),
  inline('choices.mjs'),
  inline('rules.mjs'),
  inline('clipboard.mjs'),
  inline('editor.mjs'),
  read('preview.js'),
].join('\n');
const page = read(root + 'index.html')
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
    data.buffs.length +
    ' 个状态，' +
    data.buffs.filter((b) => b.icon).length +
    ' 个状态图标',
);
