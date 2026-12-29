export const includes = (str, key) => str.split(' ').includes(key);
export const names = {
  trigger: '触发时机',
  effects: '效果类型',
  preconditions: '条件类型',
  costs: '消耗类型',
  skill: '技能',
  buff: 'BUFF',
  triggerBuff: '可触发的 BUFF',
  tremor: '特殊震颤',
};
// 表单只生成当前类型需要的字段。路径相对于草稿，不直接绑定游戏文档。
export const rowLabels = { preconditions: '条件', costs: '消耗', effects: '效果' };
export const valueAt = (obj, path) => path.split('.').reduce((o, k) => o?.[k], obj);
export function assign(obj, path, value) {
  const keys = path.split('.');
  const last = keys.pop();
  for (const key of keys) obj = obj[key];
  obj[last] = value;
}
export function newRow(section, type = '') {
  const target =
    type === 'allyTag'
      ? 'bgTagOther'
      : section === 'effects' &&
          includes('addBuff removeBuff triggerBuff randomBuff extraDamage seismicBlast panicCardSwap', type)
        ? 'target'
        : 'self';
  return {
    type,
    target,
    round: '本回合',
    intensity: 0,
    stacks: 1,
    buff: '',
    value: type === 'seismicBlast' ? 1 : '',
    perNDim: 'stacks',
    comparison: type === 'targetCompare' ? 'gt' : 'gte',
    attrType: type === 'targetCompare' ? 'speed' : 'hp',
    ...(type === 'targetCompare' ? { gapStep: 1, perEach: false } : {}),
    attrValue: '',
    sinType: 'wrath',
    skillLevel: '0',
    targetCount: 1,
    maxTargets: 0,
    maxTimes: 0,
    equipSlot: 'any',
    equipCount: 1,
    categories: [],
    sinTypes: [],
    skillRef: 'name',
    reactTarget: 'defender',
    count: 1,
    discardMode: 'level',
    diceTypeVal: 'normal',
    noClashVal: 'on',
    rangeMode: 'melee',
    rangeValue: 1,
    dmgCategory: 'none',
    dmgSinType: 'none',
    panicSlot: 'panic',
    relDuration: 'afterUse',
    trigStacks: 1,
    ...(includes('random randomBuff', type) ? { pool: [poolRow()] } : {}),
  };
}
export function poolRow() {
  return { buff: '', intensity: 1, stacks: 1, dim: 'stacks', count: 1 };
}
// 只有严格高于或低于时，才有正差值可用于计算整倍数。
const canScaleGap = (r) => r.type === 'targetCompare' && ['gt', 'lt'].includes(r.comparison);
export const scalesGap = (r) => canScaleGap(r) && r.perEach;
export function costUnit(row) {
  if (row.target === 'sin') return '点';
  return row.type === 'perStack' && row.target !== 'field' && row.perNDim === 'intensity' ? '级' : '层';
}
export function buildFields(group, r) {
  const t = r.type,
    fields = [];
  const add = (name, title, control, options = {}) => fields.push({ name, title, control, ...options });
  const select = (name, title, kind, options) => add(name, title, 'select', { kind, ...options });
  const num = (name, title, min = 0, max = 9999) => add(name, title, 'num', { min, max, required: true });
  const checkbox = (name, title) => add(name, title, 'check');
  const text = (name, title, placeholder = '', required = true) =>
    add(name, title, 'text', { placeholder, required });
  const per = () => num('maxTimes', '倍数上限 · 0 不限');
  const buffs = (multi = false) =>
    select('buff', multi ? 'BUFF 求和' : 'BUFF', 'buff', { required: true, multi });
  const cmp = () => select('comparison', '比较方式', 'compare');
  const dim = () => select('perNDim', '计算维度', 'dim');
  const val = () => text('value', '数值或公式', '如 +2、-1 或 1D4');
  const target = (kind = 'target') => select('target', group === 'costs' ? '消耗来源' : '作用目标', kind);
  const skillLevel = () => select('skillLevel', '技能等级', 'level');
  const sin = () => select('sinType', '罪孽', 'sins');
  const discard = () => {
    select('discardMode', '丢弃方式', 'discard');
    if (r.discardMode === 'level') text('discardLevel', '技能等级', '如 2 或 2/3');
  };
  const field = () => text('fieldName', '场地名称', '如 血宴');
  const pool = () => {
    r.pool.forEach((_, i) => {
      const at = 'pool.' + i + '.';
      select(at + 'buff', '候选 ' + (i + 1), 'buff', { required: true });
      if (group === 'effects') {
        num(at + 'intensity', '强度');
        num(at + 'stacks', '层数');
      } else {
        select(at + 'dim', '维度', 'dim');
        num(at + 'count', '数量', 1);
      }
      add(at + 'del', '移除候选', 'poolDelete', { index: i });
    });
    add('pool', '添加候选', 'poolAdd');
  };
  select('type', names[group], group, {
    required: true,
    showConsumeAll: group === 'costs' && t === 'perStack',
  });
  if (!t) return fields;
  if (group === 'preconditions') {
    if (!includes('category useSin fieldResource sinResource targetCompare', t)) target();
    switch (t) {
      case 'hasBuff':
      case 'noBuff':
        buffs();
        num('intensity', '最低强度');
        num('stacks', '最低层数');
        break;
      case 'perN':
        buffs(true);
        dim();
        num('stacks', r.perNDim === 'intensity' ? '每 N 级' : '每 N 层', 1);
        per();
        break;
      case 'buffCompare':
        buffs(true);
        dim();
        cmp();
        num('stacks', '比较数值');
        break;
      case 'targetCompare':
        select('attrType', '比较属性', 'compareAttr');
        select('comparison', '自己相对目标', 'targetRelation');
        if (canScaleGap(r)) checkbox('perEach', '按差值计算');
        if (scalesGap(r)) {
          num('gapStep', '每 N 点差值', 1);
          per();
        }
        break;
      case 'baseAttr':
        select('attrType', '属性', 'attr');
        checkbox('perEach', '按每 N 点计算');
        if (!r.perEach) cmp();
        text('attrValue', r.perEach ? '每 N 点' : '比较数值', '如 50 或 5%');
        if (r.perEach) per();
        break;
      case 'useSkill':
        text('skillNameOrTag', '技能名或标签', '留空不限', false);
        skillLevel();
        break;
      case 'category':
      case 'useSin':
        add(t === 'category' ? 'categories' : 'sinTypes', '满足任一项', 'many', {
          kind: t === 'category' ? 'category' : 'sins',
          required: true,
        });
        break;
      case 'allyTag':
        checkbox('perEach', '按人数计算');
        if (r.perEach) per();
        break;
      case 'background':
        text('bgName', '背景名或标签', '如 黎明事务所');
        break;
      case 'equipped':
        text('equipName', '名称', '不限', false);
        text('equipTag', '标签', '不限', false);
        text('equipCategory', '分类', '不限', false);
        num('equipCount', '至少装备件数', 1);
        checkbox('perEach', '按件数计算');
        if (r.perEach) per();
        break;
      case 'equipSlotCategory':
        select('equipSlot', '装备部位', 'slot');
        text('equipCategory', '装备分类', '多个用 / 分隔');
        break;
      case 'fieldResource':
        field();
        cmp();
        num('stacks', '场地层数');
        break;
      case 'sinResource':
        sin();
        cmp();
        num('stacks', '点数');
        break;
    }
  } else if (group === 'costs') {
    if (t !== 'discard') target(includes('forced perStack', t) ? 'source' : 'target');
    if (t === 'attribute') {
      select('attrType', '属性', 'attr');
      num('stacks', '扣除数值', 1);
    } else if (t === 'discard') {
      discard();
    } else if (t === 'random') {
      checkbox('perEach', '按可支付次数重复');
      if (r.perEach) per();
      pool();
    } else {
      const each = t === 'perStack';
      if (r.target === 'sin') sin();
      else if (r.target === 'field') field();
      else {
        buffs();
        if (each) dim();
        else {
          checkbox('consumeAll', '全部消耗');
          if (!r.consumeAll) num('intensity', '强度');
        }
      }
      if (each || !r.consumeAll || includes('field sin', r.target))
        num('stacks', each ? '每 N ' + costUnit(r) : costUnit(r) + '数', each ? 1 : 0);
      if (each) per();
    }
  } else {
    if (!includes('useSkill diceTypeChg relatedSkillConvert fieldResource rangeChg noClashChg noDamage', t)) target();
    switch (t) {
      case 'discard':
        discard();
        break;
      case 'addBuff':
      case 'removeBuff':
        if (t === 'addBuff') select('round', '生效回合', 'round');
        buffs();
        num('intensity', '强度');
        num('stacks', '层数');
        if (includes('amplitudeConvert amplitudeEntangle', r.buff)) select('ampTremor', '特殊震颤', 'tremor');
        break;
      case 'triggerBuff':
        select('trigBuff', '触发 BUFF', 'triggerBuff', { required: true });
        num('trigStacks', '触发层数', 1);
        break;
      case 'randomBuff':
        select('round', '生效回合', 'round');
        num('count', '抽取数量', 1);
        pool();
        break;
      case 'useSkill':
        select('skillRef', '检索方式', 'ref');
        if (r.skillRef === 'name') select('skillName', '技能名称', 'skill', { required: true });
        else {
          text('skillTag', '技能标签', '如 黑兽');
          skillLevel();
        }
        select('reactTarget', '对谁使用', 'react');
        break;
      case 'diceTypeChg':
        select('diceTypeVal', '变更为', 'dice');
        break;
      case 'noDamage':
        break;
      case 'noClashChg':
        select('noClashVal', '设置', 'clash');
        checkbox('permanent', '永久生效');
        break;
      case 'rangeChg':
        select('rangeMode', '攻击方式', 'range');
        num('rangeValue', '攻击距离（格）', 0, 99);
        break;
      case 'seismicBlast':
        num('value', '引爆次数', 1);
        break;
      case 'extraDamage':
        val();
        select('dmgCategory', '物理分类', 'dmgType');
        select('dmgSinType', '罪孽类型', 'dmgSin');
        break;
      case 'panicCardSwap':
        select('panicSlot', '槽位', 'panic');
        text('panicCardName', '恐慌卡名称', '输入卡名');
        break;
      case 'relatedSkillConvert':
        select('relSkillName', '目标技能', 'skill', { required: true });
        select('relDuration', '还原时机', 'duration');
        break;
      case 'fieldResource':
        field();
        val();
        break;
      default:
        val();
    }
  }
  if (
    fields.some((f) => f.name === 'target') &&
    includes('allTeam allTeamOther allEnemy allEnemyOther bgTag bgTagOther', r.target)
  ) {
    if (r.target.startsWith('bgTag')) {
      text('targetTag', '背景标签', '如 剑契组');
      num('targetCount', '在场至少（人）', 1);
    }
    num('maxTargets', '人数上限 · 0 不限');
  }
  return fields;
}
