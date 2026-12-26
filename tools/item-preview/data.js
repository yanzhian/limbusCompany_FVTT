// 样例仅用于离线展示。所有图标都打包到文件内。
const art = {
  skill: 'asset:skill/次元斩.webp',
  defense: 'asset:skill/护卫.webp',
  ego: 'asset:skill/20109_e_cg.webp',
  rip: 'asset:skill/次元撕裂.webp',
  slash: 'asset:skill/连续次元斩.webp',
  flame: 'asset:skill/血炎乱舞.webp',
  equipment: 'asset:equipment/烙印工坊-晨炎.webp',
  coat: 'asset:equipment/黎明事务所-风衣.webp',
  consumable: 'asset:material/一碗鲜汤.webp',
  material: 'asset:material/布料.webp',
  container: 'asset:material/小型背包.webp',
  skillbook: 'asset:skillbook.webp',
  recipebook: 'asset:equipment/复仇账簿.webp',
  panic: 'asset:panice/Public_Panic.png',
  background: 'asset:background/黎明事务所.webp',
  water: 'asset:material/净水.webp',
  meat: 'asset:material/生肉.webp',
  bandage: 'asset:material/绷带.webp',
  rope: 'asset:material/绳索.webp',
  needle: 'asset:material/紧急恢复针剂.webp',
  herbs: 'asset:material/血药粉.webp',
  frame: 'asset:icons/Skill/Envy_lv2.webp',
  guardFrame: 'asset:icons/Skill/Gloom_lv2.webp',
  egoFrame: 'asset:icons/Skill/E.G.O.webp',
  charge: 'asset:icons/Buff_icon/充能.webp',
  rupture: 'asset:icons/Buff_icon/破裂.webp',
};
const trainArt = [
  'asset:icons/Base_icon/阶段等级3.webp',
  'asset:icons/Base_icon/阶段等级4.webp',
  'asset:icons/Base_icon/阶段等级5.webp',
];
const labels = {
  skill: '技能',
  equipment: '装备',
  consumable: '消耗品',
  material: '材料',
  container: '容器',
  skillbook: '技能书',
  recipebook: '配方表',
  background: '背景',
  panic: '恐慌',
};
const variants = {
  skill: [
    ['skill', '基础技能'],
    ['defense', '守备技能'],
    ['ego', 'E.G.O'],
  ],
  equipment: [
    ['equipment', '武器'],
    ['coat', '上装'],
  ],
};
const badge = (name, key) => '<b class="word"><img alt="" src="' + art[key] + '">' + name + '</b>';
const row = (trigger, line) => '<p><b class="trigger">[' + trigger + ']</b> ' + line + '</p>';
const charge = badge('充能', 'charge'),
  rupture = badge('破裂', 'rupture');
const samples = {
  skill: [
    '次元斩',
    'W公司/清扫组',
    '',
    row('使用时', '消耗 10 层' + charge + '，使本技能的基础值 +2。') +
      row('攻击前', '为自己添加 5 层' + charge + '。') +
      row('命中时', '为目标添加 1 层 2 级' + rupture + '。'),
  ],
  defense: [
    '守护者',
    '黎明事务所/守备',
    '',
    row('使用时', '获得 5 层护盾。') + row('拼点胜利', '下回合获得 1 层强壮。'),
  ],
  ego: [
    '次元撕裂',
    'W公司/空间切割',
    '',
    row('攻击前', '消耗 5 层' + charge + '，攻击容量 +1。') +
      row('命中时', '为目标添加 2 层' + rupture + '。'),
  ],
  equipment: [
    '烙印工坊·晨炎',
    '烙印工坊/黎明事务所',
    '十字剑',
    row('激活', '为武器点火，本回合获得 1 层强壮。') + row('命中时', '为目标添加 2 级烧伤。'),
  ],
  coat: [
    '黎明事务所·风衣',
    '黎明事务所/收尾人',
    '风衣',
    row('回合开始时', '若体力低于一半，获得 2 层护盾。'),
  ],
  consumable: [
    '一碗鲜汤',
    '料理/恢复',
    '食物',
    row('激活', '恢复 15 点体力和 5 点理智。') + '<p>碗沿还冒着热气。趁热喝吧。</p>',
  ],
  material: [
    '布料',
    '纤维/加工材料',
    '纺织材料',
    '<p>裁成方块的粗布，边角还留着浅浅的折痕。</p><p>可在营地制作绷带、绳索和小型背包。</p>',
  ],
  container: ['小型背包', '随身收纳', '背包', ''],
  skillbook: ['清扫组实战手册', 'W公司/清扫组', '技能书', ''],
  recipebook: ['外勤补给手册', '营地/加工', '基础配方', ''],
  panic: [
    '溃逃',
    '恐慌/失控',
    '陷入恐慌',
    row('恐慌触发时', '清空全部行动值。') + row('回合结束时', '解除恐慌，理智恢复至 0。'),
  ],
  background: [
    '黎明事务所',
    '烙印工坊/黎明事务所',
    '收尾人 · 事务所',
    '<p>黎明事务所的收尾人擅长使用烙印工坊打造的武器。</p><p>剑刃上的火光在夜色中划出一道金线。</p><p>新人第一次出勤前，先要学会控制武器的温度。练习结束后，记得检查剑柄的隔热层，换掉烧焦的绷带。</p><p>事务所的灯常常亮到深夜。推门进去，桌上总会留一碗热汤。</p>',
  ],
};
function itemRef(key, name, id = key) {
  return { id, uuid: id, item: { name, img: art[key] } };
}
const ingredients = (...list) => list.map(([key, name, quantity]) => ({ name, img: art[key], quantity }));
const recipe = (key, outputName, name, mats) => ({
  id: key,
  outputImg: art[key],
  outputName,
  outputQuantity: 1,
  name,
  ingredients: mats,
});
function sampleData(key, type) {
  const [name, tags, category, effect] = samples[key];
  const isEgo = key === 'ego',
    isDefense = key === 'defense',
    isWeapon = key === 'equipment';
  const system = {
    tags: tags.split('/'),
    effect,
    description: effect,
    category,
    quantity: 4,
    stackable: type === 'consumable',
    stackLimit: type === 'consumable' ? 12 : null,
    reusable: type === 'consumable',
    infinite: type === 'consumable',
    capacity: { w: type === 'container' ? 2 : 1, h: isWeapon ? 3 : type === 'container' ? 2 : 1 },
    cost: { equipment: 1650, coat: 870, material: 25, consumable: 120, container: 380 }[key] ?? 520,
    rarity: type === 'material' ? 'common' : type === 'equipment' ? 'artistic' : 'epic',
    subtype: isWeapon ? 'weapon' : 'upper',
    rangeType: 'melee',
    range: 1,
    atkAdj: 4,
    defAdj: 2,
    speedAdj: 1,
    stellarCost: 3,
    resistanceAdj: { slash: 'x0.5', blunt: 'x1.0', pierce: 'x2.0' },
    type: isEgo ? 'ego' : isDefense ? 'defense' : 'basic',
    sinType: isDefense ? 'gloom' : isEgo ? 'lust' : 'envy',
    level: 2,
    diceType: 'normal',
    // 基础技能样例展示标记最多的状态，守备和 E.G.O 可对照没有标记的布局。
    noEquip: key === 'skill',
    coverDefense: key === 'skill',
    noClash: key === 'skill',
    duality: key === 'skill',
    egoDiceRating: 'HE',
    subtitle: '黎明事务所 · 新人收尾人',
    panicType: 'panic',
    gridSize: { width: 5, height: 4 },
    vfxProjects: [{ id: 'v1', name: '次元切割' }],
  };
  const names =
    {
      skill: ['充能强化', '使用时', '蓄力', '攻击前', '空间裂隙', '命中时'],
      defense: ['护盾', '使用时'],
      ego: ['空间裂隙', '命中时'],
      equipment: ['点火', '激活', '灼烧', '命中时'],
      coat: ['紧急防御', '回合开始时'],
      consumable: ['补给', '激活'],
      panic: ['行动中止', '恐慌触发时'],
    }[key] || [];
  const activities = [];
  for (let i = 0; i < names.length; i += 2) activities.push({ name: names[i], trigger: names[i + 1] });
  const recipes = [
    recipe('bandage', '绷带', '制作绷带', ingredients(['material', '布料', 2], ['herbs', '血药粉', 1])),
    recipe('rope', '绳索', '编织绳索', ingredients(['material', '布料', 3])),
    recipe('consumable', '一碗鲜汤', '炖汤', ingredients(['water', '净水', 1], ['meat', '生肉', 1])),
  ];
  const slotData = [
    ['skill', '次元斩'],
    ['slash', '连续次元斩'],
    ['rip', '次元撕裂'],
    ['defense', '守护者'],
  ];
  const stored = [
    ['bandage', '绷带'],
    ['water', '净水'],
    ['consumable', '一碗鲜汤'],
    ['rope', '绳索'],
    ['needle', '紧急恢复针剂'],
  ];
  return {
    item: { name, img: art[key], id: ('preview' + key).padEnd(16, '0').slice(0, 16) },
    system,
    typeLabel: labels[type],
    isEditable: true,
    isConsumable: type === 'consumable',
    isWeapon,
    isUpper: key === 'coat',
    subtypeLabel: isWeapon ? '武器' : '上装',
    rangeTypeLabel: '近战',
    rangeFt: '5 ft',
    subtypes: { weapon: '武器', upper: '上装', lower: '下装', accessory: '饰品' },
    config,
    resistanceValues: config.RESISTANCE_VALUES,
    isDefense,
    isEgo,
    form: {
      category: isDefense ? 'block' : 'slash',
      weight: 1,
      effectDesc: effect,
      sanityCost: 15,
      indiscriminate: key === 'skill',
    },
    egoFormLabel: '觉醒',
    isCorrode: false,
    showTrainLevel: !isEgo,
    trainLevel: 3,
    trainIsBase: true,
    trainNumeral: 'Ⅲ',
    trainIcon: trainArt[0],
    trainLevels: [3, 4, 5],
    trainMulti: true,
    fp: 'system.',
    fpCat: 'system.',
    fpDice: 'system.',
    fpDescTarget: 'system.effectDesc',
    skillSinTypes: config.SIN_LABELS_ZH,
    sinColor: config.SIN_COLORS[system.sinType],
    attackCategories: { slash: '斩击', blunt: '打击', pierce: '突刺' },
    defenseCategories: { block: '防御', dodge: '闪避', counter: '反击' },
    skillFrame: art[isEgo ? 'egoFrame' : isDefense ? 'guardFrame' : 'frame'],
    diceFormulaDisplay: isDefense ? '1D6+2' : isEgo ? '2D6+8' : '1D4+6',
    formSpreadMode: 'chain',
    formSpreadRange: 1,
    sinCosts: [
      { sinType: 'wrath', amount: 2 },
      { sinType: 'envy', amount: 4 },
    ],
    egoResChanges: [{ sinType: 'wrath', multiplier: 'x0.5' }],
    vfxOptions: [
      { name: '选择特效模板', id: '' },
      { name: '交叉斩击', id: 'cross' },
      { name: '炎刃', id: 'fire' },
    ],
    activities,
    recipes,
    skillSlots: slotData.map(([k, n], idx) => ({ ...itemRef(k, n), idx, sinColor: '#644495' })),
    skillBookUsed: 4,
    skillBookMax: 16,
    startingItems: [itemRef('equipment', '晨炎'), itemRef('coat', '风衣'), itemRef('container', '小型背包')],
    levelRewards: [{ id: 'lv3', level: 3, items: [itemRef('skillbook', '实战手册')] }],
    panicTypeLabel: '陷入恐慌',
    panicTypes: { panic: '陷入恐慌', lowMorale: '士气低落' },
    containerAvail: 15,
    containerMax: 20,
    gridSizeLabel: '5 × 4',
    gridCols: 5,
    gridRows: 4,
    allCells: Array.from({ length: 20 }, (_, i) => ({
      col: (i % 5) + 1,
      row: 1 + Math.floor(i / 5),
      x: i % 5,
      y: Math.floor(i / 5),
      occupied: i < 5,
    })),
    placedItems: stored.map(([k, n], idx) => ({
      ...itemRef(k, n),
      idx,
      show: true,
      rarity: 'fine',
      col: idx + 1,
      row: 1,
      w: 1,
      h: 1,
    })),
  };
}
