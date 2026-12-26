import { LIMBUSCOMPANY as cfg } from '../config.mjs';
import { CustomBuffRegistry } from '../helpers/custom-buffs.mjs';
import { resolveBuffMeta } from '../helpers/buff-display.mjs';

export function activityCatalog(asset = (path) => path) {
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
        // 系统暂未给这三个状态提供图片，使用下拉框内的通用星标。
        icon: ['lowMorale', 'indomitable', 'redPlum'].includes(key) ? '' : asset(icon),
        group: groupNames[group],
        hint: hints[key] ?? description.split(/[\n。]/)[0].replace(/^[·\s-]+/, ''),
        triggerable:
          key !== 'tremor' && (cfg.BUFF_GROUPS.special.includes(key) || CustomBuffRegistry.has(key)),
        tremor: !!CustomBuffRegistry.get(key)?.specialTremor,
      });
    }
  }
  const list = (obj, labels) =>
    Object.entries(labels).map(([key, label]) => ({ key, label, icon: asset(obj[key]) }));
  return {
    buffs,
    triggers: cfg.ACTIVITY_TRIGGERS,
    sins: list(cfg.SIN_ICON_PATHS, cfg.SIN_LABELS_ZH),
    damage: list(cfg.CATEGORY_ICON_PATHS, { slash: '斩击', blunt: '打击', pierce: '突刺' }),
  };
}
