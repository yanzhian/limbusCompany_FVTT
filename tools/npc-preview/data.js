Handlebars.registerHelper('eq', (a, b) => a === b);
Handlebars.registerHelper('chaosLinePos', (n) => n + '%');
const trainLevelIcon = (level) => art['阶段等级' + level];
const ranks = ['ZAYIN', 'TET', 'HE', 'WAW', 'ALEPH'];
const categories = ['', 'weapon', 'upper', 'accessory', 'consumable', 'material', 'container'];
const attributes = ['力量', '敏捷', '体质', '智力', '感知', '魅力'];
const keys = ['str', 'agi', 'con', 'int', 'per', 'cha'];
const effects = ['攻击等级提升', '迅捷', '充能', '烧伤', '流血', '破裂'];
CATALOG.cap = ['W公司-充能帽', 3, 1, 1, 2, '充能帽'];
ART.cap = art.cap;
const techniques = [
  ['空间切割', 'slash', 'pride', '1d6+4', 2],
  ['次元斩', 'slash', 'envy', '1d8+5', 3],
  ['充能突刺', 'pierce', 'gloom', '1d6+3', 2],
  ['清扫作业', 'blunt', 'wrath', '1d4+6', 1],
  ['越轨', 'dodge', 'pride', '1d8+4', 1, 'defense'],
  ['后撤反击', 'counter', 'wrath', '1d6+4', 2, 'defense'],
  ['紧急制动', 'block', 'sloth', '1d6+3', 1, 'defense'],
  ['超载', 'blunt', 'envy', '2d4+2', 2],
  ['瞬步', 'slash', 'lust', '1d6+2', 1],
  ['月下残影', 'slash', 'gloom', '2d8+6', 4, 'ego', 'HE'],
  ['破茧', 'pierce', 'pride', '2d6+4', 3, 'ego', 'ZAYIN'],
];
function sampleNPC() {
  const items = pieces([
    ['coat', 0, 0],
    ['blade', 2, 0],
    ['cap', 3, 0],
    ['stim', 4, 0, 2],
    [
      'pack',
      3,
      1,
      1,
      pieces([
        ['band', 0, 0, 3],
        ['cell', 1, 0, 2],
      ]),
    ],
    ['heal', 0, 3, 3],
    ['wire', 1, 3, 4],
    ['water', 3, 3, 2],
  ]);
  // 刀竖放。已穿戴的装备只保存槽号，不再加入一份物品。
  Object.assign(items[1], { w: 1, h: 4, rotated: true });
  [3, 1, 5].forEach((slot, i) => equip(items, items[i], slot));
  return {
    name: '不二',
    nonRational: true,
    observation: newObservation(),
    origin: 'W公司 - 2级清扫组成员',
    items,
    system: {
      level: 8,
      xp: { value: 107, next: 88 },
      currency: 3311,
      hp: { value: 86, max: 86 },
      ap: { value: 3 },
      sanity: { value: 0 },
      learnPoints: 3,
      attributes: { str: 5, agi: 7, con: 5, int: 4, per: 6, cha: 3 },
    },
    panic: { fear: 0, resolve: 1 },
    resist: [0.5, 2, 1, 1, 1, 1, 1],
    buffs: [
      { name: effects[0], stacks: 1, intensity: 0 },
      { name: effects[1], stacks: 1, intensity: 0 },
    ],
    slots: ['s0', 's0', 's0', 's1', 's1', 's2', 's4', null, null, 's9', null, null],
    levels: techniques.map(() => 1),
  };
}
function itemDoc(p) {
  const d = info(p.key);
  return {
    id: p.id,
    uuid: p.id,
    img: ART[p.key],
    name: d.image.split('/').pop().slice(0, -5),
    type: d.type <= 3 ? 'equipment' : categories[d.type],
    system: {
      subtype: categories[d.type],
      quantity: p.q,
      rarity: Object.keys(config.RARITY_LABELS)[d.tier - 1],
      category: { blade: '次元刀', coat: '稳定甲', cap: '头饰' }[p.key] ?? '',
      tags: d.type <= 3 ? ['清扫组', 'W公司'] : [d.name],
    },
    piece: p,
  };
}
function skillDocs(npc) {
  return techniques.map(([name, category, sinType, diceFormula, cost, type = 'basic', egoDiceRating], i) => {
    const id = 's' + i,
      img =
        art[
          i < 7
            ? '60px-102160' + (i + 1)
            : i < 9
              ? '60px-105080' + (i - 6)
              : i === 9
                ? '20509_e_cg'
                : '400px-21207_e_cg'
        ];
    const keyword = ['充能', '破裂', '充能', '震颤', '呼吸法', '流血', '充能', '震颤', '烧伤', '沉沦', '破裂'][i];
    return {
      id,
      uuid: id,
      name,
      img,
      type: 'skill',
      getStellarCost: () => cost,
      system: {
        category,
        sinType,
        diceFormula,
        type,
        egoDiceRating,
        level: Math.min(3, cost),
        trainLevel: npc.levels[i],
        weight: type === 'ego' ? 3 : 1,
        tags: ['W公司', keyword],
        effectDesc: '【' + keyword + '】',
      },
    };
  });
}
function context(npc, page) {
  const { system, items, slots, nonRational } = npc;
  const bagItems = items.map(itemDoc),
    skills = skillDocs(npc);
  const docs = [...bagItems, ...skills];
  const actor = {
    name: npc.name,
    system,
    img: art.token,
    items: { contents: docs, get: (id) => docs.find((d) => d.id === id) },
  };
  const equipmentGrid = Array.from({ length: 9 }, (_, slotIndex) => {
    const item = bagItems.find((d) => d.piece.slot === slotIndex);
    return { item, slotIndex, itemId: item?.id };
  });
  const rack = slots.map((id, i) => {
    const item = actor.items.get(id);
    const sin = item?.system.sinType;
    const key = sin ? sin[0].toUpperCase() + sin.slice(1) + '_lv' + item.system.level : 'Normalsin';
    return {
      item,
      itemId: id,
      slotIndex: i,
      frameImg: art[key],
      grade: ranks[i - 7],
      gradeName: gradeName(ranks[i - 7]),
    };
  });
  const basicSkills = rack.slice(0, 6),
    defenseSkill = rack[6],
    egoSkills = rack.slice(7);
  const attrs = attributes.map((label, i) => ({ label, key: keys[i], value: system.attributes[keys[i]] }));
  const dots = (side) => [1, 2, 3].map((index) => ({ index, lit: npc.panic[side] >= index }));
  const rows = rowsFor(items);
  const hpFill = (system.hp.value / system.hp.max) * 100;
  const sinResistances = config.SINS.map((key, i) => ({
    label: config.SIN_LABELS_ZH[key],
    key,
    field: 'resist.' + i,
    icon: config.SIN_ICON_PATHS[key],
    value: npc.resist[i],
  }));
  return {
    actor,
    system,
    config,
    attributes: attrs,
    fields: editFields(actor, attrs).filter((f) => !nonRational || f.key !== 'system.sanity.value'),
    isEditable: true,
    sinResistances: sinResistances.filter((row) => disclosed(npc, row.key)),
    resistanceValues: [0.5, 0.75, 1, 1.5, 2],
    sins: sinResistances.map(resistance),
    physical: physicalTypes.map((key, i) =>
      resistance({
        key,
        label: config.CATEGORY_LABELS_ZH[key],
        icon: config.CATEGORY_ICON_PATHS[key],
        value: [2, 0.5, 1][i],
      }),
    ),
    atkTotal: 15,
    defTotal: 5,
    speedDisplay: { min: 14, max: 19 },
    buffs: npc.buffs.map((b, id) => statusBadge({ ...b, id, icon: art[b.name], whenAdded: '本回合' })),
    apCoins: [1, 2, 3].map((index) => ({ index, active: system.ap.value >= index })),
    backgroundLabel: nonRational ? '观察等级 ' + observationRanks[npc.observation.level] : npc.origin,
    sanityColor: sanityColors(system.sanity.value).bg,
    hpFill,
    xpFill: Math.min(100, (100 * system.xp.value) / system.xp.next),
    canAdvance: system.xp.value >= system.xp.next,
    chaosMarks: [20, 50, 80].map((percent) => ({
      percent,
      hp: Math.floor((system.hp.max * percent) / 100),
      triggered: hpFill <= percent,
    })),
    sheetPage: page,
    sheetPages: (nonRational ? ['总览', '物品', '技能'] : ['总览', '物品', '技能', '恐慌']).map((label, i) => ({
      number: i + 1,
      label,
      active: page === i + 1,
    })),
    gear: equipmentGrid.filter((s) => s.item),
    equipmentGrid,
    bagItems,
    bagGrid: {
      cells: Array.from({ length: rows * 5 }, (_, i) => ({
        x: i % 5,
        y: Math.floor(i / 5),
        col: (i % 5) + 1,
        row: Math.floor(i / 5) + 1,
      })),
      tiles: bagItems.map((d) => ({
        ...d.piece,
        col: d.piece.x + 1,
        row: d.piece.y + 1,
        uuid: d.uuid,
        name: d.name,
        rarity: d.system.rarity,
        isContainer: d.type === 'container',
      })),
    },
    basicSkills,
    defenseSkill,
    egoSkills,
    hasEgo: true,
    grouped: groupSkills(basicSkills, defenseSkill),
    footerStellarVal:
      docs.filter((d) => slots.includes(d.id)).reduce((n, d) => n + d.getStellarCost(), 0) +
      items.filter((p) => p.worn).length,
    footerStellarMax: 38,
    inventoryUsed: totalCells(items),
    inventoryMax: 40,
    canTrain: system.learnPoints > 0,
    panicCounters: npc.panic,
    canEditPanicCounters: true,
    fearDots: dots('fear').reverse(),
    resolveDots: dots('resolve'),
    panic: {
      img: art.panic,
      name: '恐慌',
      text: npc.panicText || '陷入恐慌时，本回合无法行动。回合结束后解除该状态。',
    },
  };
}
