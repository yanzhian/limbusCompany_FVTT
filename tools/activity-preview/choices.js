Object.assign(paths, {
  dice: 'M2 7l10-5 10 5v10l-10 5-10-5zM2 7l10 5 10-5M12 12v10M7 13h.1M16 14h.1M19 11h.1M12 7h.1',
  burst: 'M12 1l2.1 7 6.9-4-4 7 6 1-6 2 3 6-6-4-2 7-2-7-6 4 3-6-6-2 6-2-3-6 6 4z',
  eye: 'M1 12q11-16 22 0-11 16-22 0z M15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0',
  copy: 'M9 9h12v12H9zM14 5V3H3v11h2',
  dupe: 'M5 4h14v16H5z M8.5 12h7M12 8.5v7',
  paste: 'M9 3h6v4H9zM8 5H5v16h14V5h-3M9 12h6M9 16h4',
  trash: 'M3 6h18M9 2h6l1 4M6 9l1 12h10l1-12M10 10v7m4-7v7',
  minus: 'M5 12h14',
  next: 'M9 5l7 7-7 7',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0m-2 5 6 6',
  target: 'M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0M12 1v6m0 10v6M1 12h6m10 0h6m-11 0h.01',
  user: 'M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21v-2q0-5 8-5t8 5v2z',
  group: 'M13 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M2 20v-1q0-4 7-4t7 4v1M17 5q6 4 0 7m1 3q4 1 4 5',
  clock: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 6v6l4 2',
  sword: 'M4 20 7 17m-3-4 7 7M7 13 17 3l4-1-1 5-10 10',
  shield: 'M12 2 3 6v5q0 6 9 11 9-5 9-11V6zM12 5v13',
  list: 'M8 6h13M8 12h13M8 18h13M3 6h.1M3 12h.1M3 18h.1',
  warn: 'M12 2 1 21h22zM12 8v6m0 3h.01',
  star: 'M12 2l2 8 8 2-8 2-2 8-2-8-8-2 8-2z',
});
const simple = (entries) =>
  entries.map(([key, label, hint = '', glyph = '']) => ({ key, label, hint, glyph }));
const grouped = (groups) =>
  Object.entries(groups).flatMap(([group, items]) => simple(items).map((o) => ({ ...o, group })));
const symbols = { gt: '＞', gte: '≥', lt: '＜', lte: '≤', eq: '＝' };
const opts = {
  trigger: grouped({
    使用: [
      ['使用时', '使用时', '开始使用技能或物品', 'play'],
      ['攻击前', '攻击前', '攻击结算前', 'sword'],
      ['攻击时', '攻击时', '发起攻击', 'sword'],
      ['攻击后', '攻击后', '攻击结算结束', 'sword'],
    ],
    拼点: [
      ['拼点时', '拼点时', '进入拼点', 'switch'],
      ['拼点胜利', '拼点胜利', '赢得拼点', 'up'],
      ['拼点失败', '拼点失败', '输掉拼点', 'down'],
    ],
    命中: [
      ['命中时', '命中时', '攻击命中目标', 'target'],
      ['暴击命中时', '暴击命中时', '仅在暴击命中时', 'burst'],
    ],
    通用: [
      ['回合开始时', '回合开始时', '', 'clock'],
      ['回合结束时', '回合结束时', '', 'clock'],
      ['受到伤害时', '受到伤害时', '', 'shield'],
      ['反应', '反应', '需设置至少一条前置条件', 'switch'],
      ['丢弃时', '丢弃时', '', 'trash'],
    ],
    状态: [
      ['恐慌触发时', '恐慌触发时'],
      ['坚定触发时', '坚定触发时'],
      ['陷入混乱时', '陷入混乱时'],
    ],
  }),
  effects: grouped({
    状态: [
      ['addBuff', '添加 BUFF', '设置强度、层数与生效回合', 'plus'],
      ['removeBuff', '移除 BUFF', '减少强度或层数', 'minus'],
      ['triggerBuff', '触发 BUFF', '结算已有状态', 'burst'],
      ['randomBuff', '随机 BUFF', '从候选池中抽取', 'vfx'],
      ['seismicBlast', '震颤引爆', '引爆目标的震颤', 'burst'],
    ],
    属性: [
      ['hpAdj', '生命值调整'],
      ['sanityAdj', '理智值调整'],
      ['apAdj', '行动值调整'],
      ['fieldResource', '公用场地', '调整场地层数'],
    ],
    攻击: [
      ['baseValue', '基础值调整'],
      ['weightAdj', '攻击容量调整'],
      ['diceAdj', '骰数调整'],
      ['diceFacesAdj', '面数调整'],
      ['extraDamage', '追加伤害', '可选择物理和罪孽类型'],
      ['diceTypeChg', '骰子类型'],
      ['noClashChg', '无法拼点', '开启或解除'],
      ['rangeChg', '范围修改', '更改已装备武器的攻击方式'],
    ],
    技能与卡片: [
      ['discard', '丢弃技能', '无条件丢弃，没有可丢弃的技能也继续结算', 'trash'],
      ['useSkill', '使用技能', '按技能名称或标签与等级检索'],
      ['relatedSkillConvert', '相关技能转换', '替换技能槽中的当前技能'],
      ['panicCardSwap', '替换恐慌卡'],
    ],
  }),
  preconditions: grouped({
    状态: [
      ['hasBuff', '拥有 BUFF', '达到指定强度和层数'],
      ['noBuff', '未拥有 BUFF', '未达到指定状态要求'],
      ['perN', '每满指定数值', '按层数或强度计算倍数'],
      ['buffCompare', 'BUFF 数值比较', '可选多个状态求和'],
    ],
    角色: [
      ['targetCompare', '与目标比较', '比较双方的速度值、行动值、生命值或理智值，可按差值计算倍数', 'switch'],
      ['baseAttr', '基础属性', '生命值、理智值或行动值'],
      ['background', '背景', '按名称或标签匹配'],
      ['equipped', '已装备', '按名称、标签或分类检索'],
      ['equipSlotCategory', '装备分类', '限定装备部位'],
      ['allyTag', '友方存在', '检查带有标签的队友'],
    ],
    技能: [
      ['useSkill', '使用技能', '限定技能名、标签或等级'],
      ['category', '使用分类', '斩击、打击或突刺'],
      ['useSin', '使用罪孽', '可选多种罪孽'],
    ],
    资源: [
      ['fieldResource', '公用场地', '比较场地层数'],
      ['sinResource', '罪孽资源', '比较资源点数'],
    ],
  }),
  costs: simple([
    ['forced', '强制消耗', '未满足消耗时不触发'],
    ['perStack', '按量消耗', '按实际消耗次数计算倍数'],
    ['random', '随机消耗', '从可支付的候选中抽取'],
    ['attribute', '基础属性', '扣除生命值、理智值或行动值'],
    ['discard', '丢弃技能', '作为消耗，需要有符合条件的技能'],
  ]),
  target: grouped({
    单体: [
      ['self', '自己', '', 'user'],
      ['target', '目标', '本次作用对象', 'target'],
      ['covered', '被援护的队友', '', 'shield'],
    ],
    群体: [
      ['allTeam', '本队全部', '包括自己', 'group'],
      ['allTeamOther', '本队其他成员', '排除自己', 'group'],
      ['allEnemy', '敌方全部', '包括当前目标', 'group'],
      ['allEnemyOther', '敌方其他成员', '排除当前目标', 'group'],
    ],
    背景: [
      ['bgTag', '指定背景标签', '本队符合标签的角色', 'book'],
      ['bgTagOther', '其他同标签队友', '排除自己', 'book'],
    ],
  }),
  round: simple([
    ['本回合', '本回合', '', 'clock'],
    ['下回合', '下回合', '', 'clock'],
    ['本回合和下回合', '本回合和下回合', '', 'clock'],
  ]),
  targetRelation: simple([
    ['gt', '高于'],
    ['lt', '低于'],
    ['eq', '等于'],
    ['gte', '不低于'],
    ['lte', '不高于'],
  ]),
  compare: simple(
    Object.entries(symbols).map(([key, s], i) => [
      key,
      s + ' ' + ['大于', '不少于', '小于', '不超过', '等于'][i],
    ]),
  ),
  dim: simple([
    ['stacks', '层数'],
    ['intensity', '强度'],
  ]),
  attr: simple([
    ['hp', '生命值'],
    ['sanity', '理智值'],
    ['ap', '行动值'],
  ]),
  slot: simple([
    ['any', '不限'],
    ['weapon', '武器'],
    ['upper', '上装'],
    ['lower', '下装'],
    ['accessory', '饰品'],
  ]),
  level: simple([
    ['0', '不限'],
    ['1', 'Lv.1'],
    ['2', 'Lv.2'],
    ['3', 'Lv.3'],
  ]),
  discard: simple([
    ['level', '指定等级'],
    ['another', '另一张技能'],
    ['reserve', '预备区'],
  ]),
  dice: simple([
    ['normal', '一般骰子'],
    ['unbreakable', '不可摧毁'],
  ]),
  clash: simple([
    ['on', '变为无法拼点'],
    ['off', '解除无法拼点'],
  ]),
  range: simple([
    ['melee', '近战'],
    ['ranged', '远程'],
  ]),
  panic: simple([
    ['panic', '陷入恐慌'],
    ['lowMorale', '士气低落'],
  ]),
  ref: simple([
    ['name', '技能名称'],
    ['tag', '标签与等级'],
  ]),
  react: simple([
    ['defender', '防守方', '触发者的目标'],
    ['attacker', '攻击方', '触发者本人'],
    ['none', '不指定', '由玩家自行响应'],
  ]),
  duration: simple([
    ['afterUse', '使用一次后还原'],
    ['afterClash', '本次结算后还原'],
    ['endOfTurn', '回合结束时还原'],
    ['untilRest', '长休时还原'],
    ['permanent', '永久', '长休也不会自动还原'],
  ]),
  buff: DATA.buffs,
  triggerBuff: DATA.buffs.filter((b) => b.triggerable),
  tremor: DATA.buffs.filter((b) => b.tremor),
  skill: DATA.skills,
  sins: DATA.sins,
  category: DATA.damage,
  dmgSin: [{ key: 'none', label: '无罪孽抗性' }, ...DATA.sins],
  dmgType: [{ key: 'none', label: '无物理抗性' }, ...DATA.damage],
  limit: simple([
    ['unlimited', '无限制'],
    ['perTurn', '每回合'],
    ['perEncounter', '每次遭遇战'],
  ]),
};
opts.compareAttr = [{ key: 'speed', label: '速度值' }, ...opts.attr];
opts.source = opts.target.concat(
  grouped({
    资源: [
      ['field', '公用场地'],
      ['sin', '罪孽资源'],
    ],
  }),
);
const pick = (kind, key) => opts[kind]?.find((o) => o.key === key);
const label = (kind, key) => pick(kind, key)?.label ?? key ?? '';
const esc = (value) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const picture = (o, fallback = '') =>
  o?.icon
    ? '<img class="token" alt="" src="' + o.icon + '">'
    : o?.glyph || fallback
      ? icon(o?.glyph || fallback)
      : '';
const buffText = (key) =>
  '<b class="buff">' + picture(pick('buff', key), 'star') + esc(label('buff', key) || '待选状态') + '</b>';
const includes = (str, key) => str.split(' ').includes(key);
const normalize = (v) =>
  v
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/[・･•∙⋅‧]/gu, '·');
const editableTypes = ['buff', 'skill'];
const names = {
  trigger: '触发时机',
  effects: '效果类型',
  preconditions: '条件类型',
  costs: '消耗类型',
  skill: '技能',
  buff: 'BUFF',
  triggerBuff: '可触发的 BUFF',
  tremor: '特殊震颤',
};
