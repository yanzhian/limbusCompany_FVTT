// 表单只生成当前类型需要的字段。路径相对于草稿，不直接绑定游戏文档。
const rowLabels = { preconditions: '条件', costs: '消耗', effects: '效果' };
const valueAt = (obj, path) => path.split('.').reduce((o, k) => o?.[k], obj);
function assign(obj, path, value) {
  const keys = path.split('.');
  const last = keys.pop();
  for (const key of keys) obj = obj[key];
  obj[last] = value;
}
function newRow(section, type = '') {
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
    value: type === 'seismicBlast' ? '1' : '',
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
function poolRow() {
  return { buff: '', intensity: 1, stacks: 1, dim: 'stacks', count: 1 };
}
// 只有严格高于或低于时，才有正差值可用于计算整倍数。
const canScaleGap = (r) => r.type === 'targetCompare' && ['gt', 'lt'].includes(r.comparison);
const scalesGap = (r) => canScaleGap(r) && r.perEach;
function costUnit(row) {
  if (row.target === 'sin') return '点';
  return row.type === 'perStack' && row.target !== 'field' && row.perNDim === 'intensity' ? '级' : '层';
}
function buildFields(group, r) {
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
    target(includes('forced perStack', t) ? 'source' : 'target');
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
    if (!includes('useSkill diceTypeChg relatedSkillConvert fieldResource rangeChg noClashChg', t)) target();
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
      case 'noClashChg':
        select('noClashVal', '设置', 'clash');
        checkbox('permanent', '永久生效');
        break;
      case 'rangeChg':
        select('rangeMode', '攻击方式', 'range');
        num('rangeValue', '攻击距离（格）', 0, 99);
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

function describe(group, r) {
  const t = r.type;
  if (!t) return '<em>请选择' + names[group] + '</em>';
  const txt = (value, placeholder = '…') => esc(value || placeholder);
  const buffs = (r.buffs || [r.buff]).map(buffText).join('＋');
  const count = (r.stacks ? esc(r.stacks) + ' 层 ' : '') + (r.intensity ? esc(r.intensity) + ' 级 ' : '');
  const round = r.round === '本回合' ? '' : r.round + '，';
  let who = label('source', r.target);
  if (r.target.startsWith('bgTag'))
    who =
      (r.target === 'bgTagOther' ? '其他' : '') +
      '「' +
      txt(r.targetTag) +
      '」队友（至少 ' +
      r.targetCount +
      ' 人）';
  if (includes('allTeam allTeamOther allEnemy allEnemyOther bgTag bgTagOther', r.target) && r.maxTargets)
    who += '中至多 ' + r.maxTargets + ' 人';
  const times = r.maxTimes ? '（最多 ' + r.maxTimes + ' 倍）' : '';
  const cmp = symbols[r.comparison];
  const pool = () => r.pool.map((e) => buffText(e.buff)).join('、');
  const val = txt(r.value);
  const discard = () => {
    if (r.discardMode === 'another') return '另一张技能';
    if (r.discardMode === 'reserve') return '预备区的技能';
    return ' Lv.' + txt(r.discardLevel).replace(/[、，,\s/]+/g, ' 或 Lv.') + ' 的技能';
  };
  const skillLevel = r.skillLevel !== '0' ? ' Lv.' + r.skillLevel : '';
  if (group === 'preconditions') {
    switch (t) {
      case 'hasBuff':
      case 'noBuff':
        return who + (t === 'noBuff' ? '未拥有' : '拥有') + (count ? '至少 ' + count : '') + buffs;
      case 'perN':
        return who + '每有 ' + r.stacks + (r.perNDim === 'stacks' ? ' 层 ' : ' 级 ') + buffs + times;
      case 'buffCompare':
        return (
          who +
          '的' +
          buffs +
          label('dim', r.perNDim) +
          (r.buffs?.length > 1 ? '之和' : '') +
          ' ' +
          cmp +
          ' ' +
          r.stacks
        );
      case 'targetCompare': {
        const subject = '你的' + label('compareAttr', r.attrType);
        const relation = label('targetRelation', r.comparison) + '目标';
        return scalesGap(r)
          ? subject + '每' + relation + ' ' + txt(r.gapStep) + ' 点' + times
          : subject + relation;
      }
      case 'baseAttr':
        return (
          who +
          '的' +
          label('attr', r.attrType) +
          (r.perEach ? '每 ' + txt(r.attrValue) + ' 点' + times : ' ' + cmp + ' ' + txt(r.attrValue))
        );
      case 'useSkill':
        return who + '使用' + skillLevel + ' ' + txt(r.skillNameOrTag, '技能');
      case 'category':
      case 'useSin':
        return (
          '使用' +
          (t === 'category'
            ? r.categories.map((k) => label('category', k))
            : r.sinTypes.map((k) => label('sins', k))
          ).join('或') +
          '技能'
        );
      case 'background':
        return who + '有背景「' + txt(r.bgName) + '」';
      case 'allyTag':
        return '存在' + who;
      case 'equipped':
        return (
          who +
          '装备至少 ' +
          r.equipCount +
          ' 件' +
          txt([r.equipName, r.equipTag, r.equipCategory].filter(Boolean).join(' / '), '装备') +
          (r.perEach ? '，按件数计算' + times : '')
        );
      case 'equipSlotCategory':
        return (
          who +
          '的' +
          (r.equipSlot === 'any' ? '装备' : label('slot', r.equipSlot)) +
          '属于' +
          txt(r.equipCategory)
        );
      case 'fieldResource':
        return '场地「' + txt(r.fieldName) + '」层数 ' + cmp + ' ' + r.stacks;
      case 'sinResource':
        return label('sins', r.sinType) + '资源 ' + cmp + ' ' + r.stacks + ' 点';
    }
  }
  if (group === 'costs') {
    const actor = r.target === 'self' ? '' : who;
    if (t === 'attribute') return actor + '消耗 ' + r.stacks + ' 点' + label('attr', r.attrType);
    if (t === 'discard') return actor + '丢弃' + discard();
    if (t === 'random')
      return actor + '从' + pool() + '中随机消耗一项' + (r.perEach ? '，可重复' + times : '');
    const resource =
      r.target === 'field'
        ? '「' + txt(r.fieldName) + '」'
        : r.target === 'sin'
          ? label('sins', r.sinType) + '资源'
          : buffs;
    const unit = costUnit(r);
    if (t === 'perStack' && r.consumeAll) {
      const owner = includes('field sin', r.target) ? '' : actor;
      const dimension = includes('field sin', r.target) ? '' : r.perNDim === 'intensity' ? '强度' : '层数';
      return (
        owner + '消耗全部' + resource + dimension + '，每 ' + txt(r.stacks) + ' ' + unit + '计 1 倍' + times
      );
    }
    const qty =
      t === 'forced' && !includes('field sin', r.target)
        ? r.consumeAll
          ? '全部 '
          : count
        : r.stacks + ' ' + unit + ' ';
    return (
      (includes('field sin', r.target) ? '' : actor) +
      (t === 'perStack' ? '每消耗 ' : '消耗 ') +
      qty +
      resource +
      times
    );
  }
  switch (t) {
    case 'discard':
      return (r.target === 'self' ? '' : '令' + who) + '无条件丢弃' + discard();
    case 'addBuff':
      return (
        round +
        '为' +
        who +
        '添加 ' +
        count +
        buffs +
        (r.ampTremor && includes('amplitudeConvert amplitudeEntangle', r.buff)
          ? '，附带' + buffText(r.ampTremor)
          : '')
      );
    case 'removeBuff':
      return '移除' + who + '的 ' + count + buffs;
    case 'triggerBuff':
      return '触发' + who + '的 ' + r.trigStacks + ' 层' + buffText(r.trigBuff);
    case 'randomBuff':
      return round + '从' + pool() + '中随机为' + who + '添加 ' + r.count + ' 项';
    case 'useSkill':
      return (
        '使用' +
        (r.skillRef === 'name' ? '「' + txt(r.skillName) + '」' : txt(r.skillTag) + skillLevel + ' 技能') +
        '（' +
        label('react', r.reactTarget) +
        '）'
      );
    case 'diceTypeChg':
      return '本技能变为' + label('dice', r.diceTypeVal);
    case 'noClashChg':
      return label('clash', r.noClashVal) + (r.permanent ? '（永久）' : '（本次攻击）');
    case 'rangeChg':
      return '武器改为' + label('range', r.rangeMode) + '，距离 ' + r.rangeValue + ' 格';
    case 'extraDamage':
      return (
        '对' +
        who +
        '追加 ' +
        val +
        ' ' +
        [
          r.dmgSinType === 'none' ? '' : label('sins', r.dmgSinType),
          r.dmgCategory === 'none' ? '' : label('dmgType', r.dmgCategory),
        ].join('') +
        '伤害'
      );
    case 'panicCardSwap':
      return '将' + who + '的' + label('panic', r.panicSlot) + '换为「' + txt(r.panicCardName) + '」';
    case 'relatedSkillConvert':
      return '转换为「' + txt(r.relSkillName) + '」，' + label('duration', r.relDuration);
    case 'fieldResource':
      return '场地「' + txt(r.fieldName) + '」层数 ' + val;
    case 'seismicBlast':
      return '使' + who + '触发 ' + val + ' 次震颤引爆';
    default:
      return (
        (t === 'baseValue' && r.target === 'self'
          ? '本骰基础值'
          : who + '的' + label('effects', t).replace('调整', '')) +
        (/^[+\-＋]/.test(r.value) ? ' ' : '变为 ') +
        val
      );
  }
}
