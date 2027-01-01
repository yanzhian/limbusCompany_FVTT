const previewKey = 'limbus.activity-preview.v1';
function samples() {
  const hit = fresh('空间裂隙', '命中时');
  hit.effects = [{ ...newRow('effects', 'addBuff'), buff: 'rupture', intensity: 2 }];
  const charge = fresh('充能强化', '使用时');
  charge.costs = [{ ...newRow('costs', 'forced'), buff: 'charge', stacks: 10 }];
  charge.effects = [{ ...newRow('effects', 'baseValue'), value: '+2' }];
  const power = fresh('蓄力', '攻击前');
  power.effects = [{ ...newRow('effects', 'addBuff'), target: 'self', buff: 'charge', stacks: 5 }];
  const speed = fresh('速度压制', '攻击前');
  speed.preconditions = [{ ...newRow('preconditions', 'targetCompare'), perEach: true, maxTimes: 4 }];
  speed.effects = [{ ...newRow('effects', 'baseValue'), value: '+1' }];
  const action = fresh('行动压制', '反应');
  action.preconditions = [{ ...newRow('preconditions', 'targetCompare'), attrType: 'ap' }];
  action.effects = [newRow('effects', 'seismicBlast')];
  const burn = fresh('[攻击前] 自身 10 级【烧伤】基础值 +1（最大 4）', '攻击前');
  burn.preconditions = [
    {
      ...newRow('preconditions', 'perN'),
      buff: 'burn',
      buffs: ['burn'],
      perNDim: 'intensity',
      stacks: 10,
      maxTimes: 4,
    },
  ];
  burn.effects = [{ ...newRow('effects', 'baseValue'), value: '+1' }];
  const total = fresh('[攻击前] 目标【破裂】+【烧伤】强度和 ≥ 6 → 骰数 +1', '攻击前');
  total.preconditions = [
    {
      ...newRow('preconditions', 'buffCompare'),
      target: 'target',
      buff: 'rupture',
      buffs: ['rupture', 'burn'],
      perNDim: 'intensity',
      stacks: 6,
    },
  ];
  total.effects = [{ ...newRow('effects', 'diceAdj'), value: '+1' }];
  const heal = fresh('[攻击后] 消耗 5 级【烧伤】回 1D10 生命，并清空【血斗本能】', '攻击后');
  heal.costs = [
    { ...newRow('costs', 'forced'), buff: 'burn', intensity: 5, stacks: 0 },
    { ...newRow('costs', 'forced'), buff: '血斗本能', consumeAll: true },
  ];
  heal.effects = [{ ...newRow('effects', 'hpAdj'), value: '+1D10', target: 'self' }];
  return [...DATA.bulletRules.map(toDraft), speed, action, hit, charge, power, burn, total, heal];
}
function restore() {
  try {
    const saved = JSON.parse(localStorage.getItem(previewKey));
    if (Array.isArray(saved)) return saved;
  } catch {}
  return samples();
}
function persist(library) {
  try {
    localStorage.setItem(previewKey, JSON.stringify(library));
    return true;
  } catch {
    return false;
  }
}
let clip;
const preview = {
  identity: { name: '次元斩', img: DATA.skills[0].icon, label: '基础技能', level: 'Lv.2', frame: DATA.frame },
  library: restore(),
  samples,
  copy: (draft) => (clip = structuredClone(draft)),
  paste: () => clip,
  async save(next) {
    const disk = persist(next);
    return { library: next, message: disk ? '规则已保存到本地' : '已保存到本次预览' };
  },
};
mountEditor(document, DATA, preview);
