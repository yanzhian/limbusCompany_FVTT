import { buildFields, newRow, poolRow, rowLabels } from './fields.mjs';

// FVTT 的 ObjectField 还保存旧版行和模组附加字段。编辑时只投影可见控件，
// 未动过的行按原样返回，不能把表单里其他类型的默认值写进战斗数据。
const storageKeys = {
  targetCount: 'targetTagCount',
  maxTargets: 'targetTagMax',
  equipCount: 'count',
};
const asList = (x) => (Array.isArray(x) ? x : x == null ? [] : [x]);
const asKey = (source, key = 'buff') =>
  String(source[key] === 'custom' ? source[key + 'Custom'] || 'custom' : (source[key] ?? ''));
function storageKey(name, row) {
  if (name === 'perNDim' && row.type === 'buffCompare') return 'compareDim';
  if (name === 'stacks' && (row.target === 'sin' || ['sinResource', 'attribute'].includes(row.type)))
    return 'value';
  return storageKeys[name] ?? name;
}

function readRow(group, source) {
  const type = source.type === 'level' ? 'useSkill' : String(source.type ?? '');
  const row = newRow(group, type);
  row.target = String(source.target || row.target);
  if (group === 'costs' && type === 'discard') row.target = 'self';
  row.buff = asKey(source);
  row.trigBuff = asKey(source, 'trigBuff');
  if (['perN', 'buffCompare'].includes(type)) {
    row.buffs = asList(source.buffs?.length ? source.buffs : row.buff)
      .filter(Boolean)
      .map(String);
    row.buff = row.buffs[0] || '';
  }
  if (source.type === 'level') row.skillLevel = String(Number(source.level) || 1);
  if (source.type === 'useSin') row.sinTypes = asList(source.sinTypes ?? source.sinType).map(String);
  if (row.pool) {
    const entries = asList(source.randomPool ?? source.buffPool);
    if (entries.length)
      row.pool = entries.map((e) => ({
        ...poolRow(),
        buff: asKey(e),
        dim: String(e.dim ?? 'stacks'),
        count: Number(e.amount ?? 1),
        intensity: Number(e.intensity ?? 0),
        stacks: Number(e.stacks ?? 1),
      }));
  }
  // 部分控件（如差值步长）取决于前一项选择：先还原开关和选择，再读取实际字段。
  for (const key of ['comparison', 'discardMode', 'skillRef', 'attrType', 'perNDim']) {
    const val = source[storageKey(key, row)];
    if (val != null) row[key] = String(val);
  }
  if (type === 'useSkill' && group === 'effects' && !source.skillRef && source.skillTag) row.skillRef = 'tag';
  if (type === 'baseAttr' && !source.comparison) row.comparison = 'lt';
  if (type === 'buffCompare' && !source.comparison) row.comparison = 'eq';
  if (type === 'relatedSkillConvert' && !source.relDuration) row.relDuration = 'permanent';
  if (['hasBuff', 'noBuff', 'buffCompare', 'removeBuff'].includes(type)) row.stacks = 0;
  row.perEach = !!source.perEach;
  row.consumeAll = !!source.consumeAll;
  row.permanent = source.durMode === 'permanent';
  for (const { name, control } of buildFields(group, row)) {
    if (['type', 'buff', 'trigBuff', 'pool', 'permanent'].includes(name) || name.startsWith('pool.'))
      continue;
    let v = source[storageKey(name, row)];
    if (name === 'value' && (v == null || v === '')) v = source.intensity;
    if (v == null) continue;
    if (name === 'noClashVal') row[name] = v === false || v === 'off' ? 'off' : 'on';
    else if (name === 'discardLevel') row[name] = asList(v).join('/');
    else if (control === 'many') row[name] = asList(v).map(String);
    else if (control === 'check') row[name] = !!v;
    else if (control === 'num') row[name] = Number(v);
    else if (name === 'skillLevel') row[name] = String(Number(v) || 0);
    else if (v !== '' || control !== 'select') row[name] = String(v);
  }
  if (type === 'discard' && !row.discardLevel) row.discardLevel = '1';
  return row;
}

export function toDraft(act) {
  const draft = {
    id: act.id,
    name: String(act.name ?? ''),
    trigger: act.trigger === '拼点成功' ? '拼点胜利' : String(act.trigger ?? ''),
    limit: { type: String(act.limit?.type || 'unlimited'), count: Number(act.limit?.count) || 1 },
  };
  for (const group of Object.keys(rowLabels)) {
    draft[group] = asList(act[group] ?? act[group.slice(0, -1)])
      .filter(Boolean)
      .map((source) => ({ ...readRow(group, source), _source: source }));
  }
  return draft;
}

function writeRow(group, row) {
  const { _source, ...current } = row;
  if (_source && JSON.stringify(current) === JSON.stringify(readRow(group, _source))) return _source;
  const out = { ..._source, type: row.type };
  if (_source) {
    // 清除旧分支上会影响结算的字段，如 BUFF 消耗改成罪孽资源后不能再扣 BUFF。
    for (const f of buildFields(group, readRow(group, _source))) delete out[storageKey(f.name, _source)];
    for (const k of [
      'buffCustom',
      'trigBuffCustom',
      'randomPool',
      'buffPool',
      'consumeAll',
      'perEach',
      'maxTimes',
      'permanent',
      'gapStep',
    ])
      delete out[k];
    out.type = row.type;
  }
  for (const { name, control, multi } of buildFields(group, row)) {
    if (name.startsWith('pool.') || name === 'pool') continue;
    let v = row[name];
    if (control === 'check') v = !!v;
    if (typeof v === 'string') v = v.trim();
    if (multi) out.buffs = row.buffs;
    if (name === 'permanent') {
      out.durMode = v ? 'permanent' : 'attack';
      continue;
    }
    if (name === 'discardLevel')
      v = [
        ...new Set(
          String(v)
            .split(/[^0-9]+/)
            .map(Number)
            .filter((n) => n > 0),
        ),
      ];
    if (name === 'skillLevel') v = Number(v);
    if (name === 'noClashVal') v = v === 'on';
    if ((name === 'dmgCategory' || name === 'dmgSinType') && v === 'none') v = '';
    if (name === 'equipSlot' && v === 'any') v = '';
    if (v !== undefined) out[storageKey(name, row)] = v;
  }
  if (row.type === 'relatedSkillConvert') out.relMode = 'byName';
  if (row.type === 'perStack') out.consumeAll = !!row.consumeAll;
  if (row.type === 'random')
    out.randomPool = row.pool.map(({ buff, dim, count }) => ({ buff, dim, amount: count }));
  if (row.type === 'randomBuff')
    out.buffPool = row.pool.map(({ buff, intensity, stacks }) => ({ buff, intensity, stacks }));
  return out;
}

export function toActivity(draft, id) {
  const act = {
    id,
    name: draft.name.trim() || '新规则',
    trigger: draft.trigger,
    limit: { type: draft.limit.type, count: draft.limit.type === 'unlimited' ? 0 : draft.limit.count },
  };
  for (const group of Object.keys(rowLabels)) act[group] = draft[group].map((row) => writeRow(group, row));
  return act;
}
