import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.Application = class {};
globalThis.ActorSheet = class {};
globalThis.Item = class {};
globalThis.ItemSheet = class {};
globalThis.foundry = {
  abstract: { TypeDataModel: class {} },
  utils: {
    deepClone: structuredClone,
    randomID: () => crypto.randomUUID(),
    getProperty: (obj, path) => path.split('.').reduce((o, k) => o?.[k], obj),
  },
};
const { ClashManager: Clash } = await import('../module/helpers/clash.mjs');
const { SinResourceHUD: Resources } = await import('../module/helpers/sin-resource-hud.mjs');
const { activityStore, appendActivityJSON } = await import('../module/activity-editor/host.mjs');
const { toDraft, toActivity } = await import('../module/activity-editor/rules.mjs');
const { newRow } = await import('../module/activity-editor/fields.mjs');
const { LimbusItemSheet } = await import('../module/sheets/item-sheet.mjs');
const { activityCatalog } = await import('../module/activity-editor/catalog.mjs');
const { createChoices } = await import('../module/activity-editor/choices.mjs');

function actor(id, ap = 1) {
  return {
    id,
    name: id,
    type: 'character',
    isOwner: true,
    system: { ap: { value: ap }, hp: { value: 80 }, sanity: { value: 0 }, buffs: [] },
    items: [],
  };
}
const speed = {
  type: 'targetCompare',
  attrType: 'speed',
  comparison: 'gt',
  perEach: true,
  gapStep: 1,
  maxTimes: 4,
};
const ap = { type: 'targetCompare', attrType: 'ap', comparison: 'gt' };
const plus = { type: 'baseValue', target: 'self', value: '+1' };
const blast = { type: 'seismicBlast', target: 'target', value: 1 };
function rule(preconditions, effects, costs = [], trigger = '攻击前') {
  return {
    id: 'id',
    name: '规则',
    trigger,
    preconditions,
    effects,
    costs,
    limit: { type: 'unlimited', count: 0 },
  };
}
function skill(...activities) {
  return { id: 'skill', name: '技能', type: 'skill', system: { baseValue: 5, activities } };
}
function writes(t) {
  const updates = [];
  t.mock.method(Clash, '_safeDocUpdate', (doc, data) => updates.push(data));
  return updates;
}
test('从编辑器存入速度差规则，基础值按差值提高，上限 +4 且只改本次所用训练形态', async (t) => {
  const owner = actor('先手'),
    other = actor('目标');
  const updates = writes(t);
  const draft = toDraft(rule([], []));
  draft.preconditions.push({ ...newRow('preconditions', 'targetCompare'), perEach: true, maxTimes: 4 });
  draft.effects.push({ ...newRow('effects', 'baseValue'), value: '+1' });
  const act = toActivity(draft, 'id');
  assert.deepEqual(act.preconditions, [speed]);
  assert.deepEqual(act.effects, [plus]);
  const item = skill(act);
  Object.assign(item.system, { trainLevel: 3, trainForms: { lv3: { initialized: true, baseValue: 5 } } });
  const combatants = [
    { actor: owner, initiative: 0 },
    { actor: other, initiative: 2 },
  ];
  globalThis.game = { combat: { combatants } };
  for (const [initiative, bonus] of [
    [12, 4],
    [5, 3],
    [2, 0],
    [1, 0],
    [null, 0],
  ]) {
    combatants[0].initiative = initiative;
    updates.length = 0;
    await Clash._applyActivitiesAndEquip(item, '攻击前', { owner, other, _actMsgs: [] });
    if (!bonus) assert.deepEqual(updates, []);
    else
      assert.deepEqual(updates, [
        { 'flags.limbusCompany_FVTT.tempMods': { 'system.trainForms.lv3.baseValue': 5 } },
        { 'system.trainForms.lv3.baseValue': 5 + bonus },
      ]);
  }
});
test('比较可用 0 和负值；未投速度、目标缺失、自己和无理智 NPC 不参与', () => {
  const a = actor('a'),
    b = actor('b');
  globalThis.game = {
    combat: {
      combatants: [
        { actorId: 'a', initiative: 0 },
        { actorId: 'b', initiative: 5 },
      ],
    },
  };
  assert.equal(Clash._targetCompareTimes({ ...speed, comparison: 'lt', gapStep: 2 }, a, b), 2);
  assert.equal(Clash._targetCompareTimes({ ...speed, comparison: 'lt', gapStep: 6 }, a, b), 0);
  assert.equal(Clash._targetCompareTimes({ ...speed, comparison: 'gte' }, a, null), 0);
  assert.equal(Clash._targetCompareTimes({ ...ap, comparison: 'eq' }, a, a), 0);
  assert.equal(Clash._targetCompareTimes({ ...ap, comparison: 'eq' }, a, b), 1);
  assert.equal(Clash._targetCompareTimes({ ...ap, attrType: 'hp', comparison: 'lte' }, a, b), 1);
  b.system.sanity.value = -8;
  const san = { ...speed, attrType: 'sanity', gapStep: 3 };
  assert.equal(Clash._targetCompareTimes(san, a, b), 2);
  b.type = 'npc';
  b.flags = { limbusCompany_FVTT: { npcCreature: true } };
  assert.equal(Clash._targetCompareTimes(san, a, b), 0);
  game.combat.combatants[0].initiative = null;
  assert.equal(Clash._targetCompareTimes({ ...speed, comparison: 'lt' }, a, b), 0);
});
test('行动值高于目标使其震颤引爆，相等时不消耗资源', async (t) => {
  const owner = actor('a', 2),
    other = actor('b', 1);
  const calls = [];
  t.mock.method(Clash, 'seismicBlast', (actor, n) => {
    calls.push([actor.id, n]);
    return { blasts: n, msgs: [] };
  });
  const item = skill(rule([ap], [blast]));
  await Clash._applyActivities(item, '攻击前', { owner, other, _actMsgs: [] });
  other.system.ap.value = 2;
  await Clash._applyActivities(item, '攻击前', { owner, other, _actMsgs: [] });
  assert.deepEqual(calls, [['b', 1]]);
});
test('反应跳过空前置，防守方向攻击者比较，选择后只结算该规则一次，按上限记账', async (t) => {
  const owner = actor('防守', 2),
    other = actor('攻击', 1);
  const combatants = [
    { actor: owner, initiative: 9 },
    { actor: other, initiative: 2 },
  ];
  globalThis.game = { combat: { combatants } };
  globalThis.canvas = { tokens: { placeables: [{ actor: owner }] } };
  let prompts = 0;
  globalThis.Dialog = {
    confirm: () => {
      prompts++;
      return true;
    },
  };
  globalThis.ChatMessage = { getSpeaker: () => ({}) };
  const act = rule(
    [ap, speed],
    [blast, blast],
    [{ type: 'perStack', target: 'self', buff: 'charge', stacks: 2, maxTimes: 3, consumeAll: true }],
    '反应',
  );
  act.limit = { type: 'perTurn', count: 1 };
  owner.system.buffs = [{ type: 'charge', stacks: 9 }];
  owner.items = [skill(rule([], [blast], [], '反应'), act)];
  const updates = writes(t);
  const blasts = [],
    costs = [];
  t.mock.method(Clash, '_sendReactionCard', () => {});
  t.mock.method(Clash, '_reduceBuffStacks', (_, type, n) => costs.push([type, n]));
  t.mock.method(Clash, '_safeChatCreate', () => {});
  t.mock.method(Clash, 'seismicBlast', (target, n) => {
    blasts.push([target.id, n]);
    return { blasts: n, msgs: [] };
  });
  await Clash._checkAndOfferReactions({ attacker: other, defender: owner });
  assert.equal(prompts, 1);
  assert.deepEqual(blasts, [
    ['攻击', 3],
    ['攻击', 3],
  ]);
  assert.deepEqual(costs, [['charge', 9]]);
  assert.deepEqual(updates, [{ 'flags.limbusCompany_FVTT.turnFireCounts': { 技能_规则: 1 } }]);
});
test('非链接 NPC 共用 actorId，延迟反应仍使用各自 Token 的先攻和当前行动值', () => {
  const a = actor('npc', 3),
    b = actor('npc', 1);
  a.token = { id: 'a' };
  b.token = { id: 'b' };
  globalThis.canvas = {
    tokens: new Map([
      ['a', { actor: a }],
      ['b', { actor: b }],
    ]),
  };
  globalThis.game = {
    combat: {
      combatants: [
        { actorId: 'npc', tokenId: 'b', initiative: 1 },
        { actorId: 'npc', tokenId: 'a', initiative: 4 },
      ],
    },
  };
  Clash._armReactionCheck({ attacker: a, defender: b });
  const info = Clash._reactionActors(Clash._takeReactionCheck());
  assert.equal(info.attacker, a);
  assert.equal(info.defender, b);
  assert.equal(Clash._targetCompareTimes(speed, a, b), 3);
  assert.equal(Clash._targetCompareTimes(ap, a, b), 1);
});
test('按量消耗可扣光 BUFF 强度、场地、罪孽，余量和封顶部分不增加效果', async (t) => {
  const owner = actor('a');
  owner.system.buffs = [{ type: 'burn', intensity: 9 }];
  const spent = [];
  const updates = writes(t);
  t.mock.method(Clash, '_reduceBuffIntensity', (_, k, n) => spent.push(n));
  t.mock.method(Resources, 'getFieldResourceStacks', () => 1);
  t.mock.method(Resources, 'consumeFieldResourceStacks', (_, n) => spent.push(n));
  t.mock.method(Resources, 'getSinValue', () => 9);
  t.mock.method(Resources, 'consumeSins', ([row]) => spent.push(row.amount));
  const each = {
    type: 'perStack',
    target: 'self',
    buff: 'burn',
    perNDim: 'intensity',
    stacks: 2,
    consumeAll: true,
    maxTimes: 2,
  };
  for (const [cost, amount, bonus] of [
    [each, 9, 2],
    [{ ...each, consumeAll: false }, 4, 2],
    [{ type: 'perStack', target: 'field', fieldName: '血宴', stacks: 2, consumeAll: true }, 1, 0],
    [{ type: 'perStack', target: 'sin', sinType: 'wrath', value: 2, consumeAll: true }, 9, 4],
  ]) {
    updates.length = 0;
    await Clash._applyActivities(skill(rule([], [plus], [cost])), '攻击前', { owner, _actMsgs: [] });
    assert.equal(spent.shift(), amount);
    assert.equal(updates.at(-1)?.['system.baseValue'], bonus ? 5 + bonus : undefined);
  }
});
test('丢弃效果不阻断后续效果，仍跳过当前技能和新补位的技能', async (t) => {
  const owner = actor('a');
  const discard = { type: 'discard', target: 'self', discardMode: 'level', discardLevel: [2, 3] };
  const item = skill(rule([], [discard, discard, plus]));
  const next = skill();
  next.id = 'next';
  next.system.level = 2;
  const removed = skill(rule([], [plus], [], '丢弃时'));
  removed.id = 'card';
  removed.system.level = 3;
  owner.items = new Map([
    [item.id, item],
    [removed.id, removed],
    [next.id, next],
  ]);
  const slots = ['skill', 'card', 'next'];
  const discarded = [];
  owner.sheet = {
    async _discardCombatSkill(mode, level, current, indices) {
      const slotIndices = Clash._findDiscardSlots(
        owner,
        slots,
        { discardMode: mode, discardLevel: level },
        current,
        indices,
      );
      const discardedIds = slotIndices.map((i) => slots[i]);
      for (const i of [...slotIndices].reverse()) slots.splice(i, 1);
      discarded.push(...discardedIds);
      return { slotIndices, discardedIds };
    },
  };
  const updates = writes(t);
  await Clash._applyActivities(item, '攻击前', { owner, _currentItemId: 'skill', _actMsgs: [] });
  assert.deepEqual(discarded, ['card']);
  assert.equal(updates.filter((u) => u['system.baseValue'] === 6).length, 2);
  owner.sheet = undefined;
  updates.length = 0;
  await Clash._applyActivities(item, '攻击前', { owner, _actMsgs: [] });
  assert.equal(updates.at(-1)['system.baseValue'], 6);
  t.mock.method(console, 'warn', () => {});
  updates.length = 0;
  await Clash._applyActivities(skill(rule([], [plus], [discard])), '攻击前', { owner, _actMsgs: [] });
  assert.deepEqual(updates, []);
});
test('编辑旧规则时保留原始字段，变更来源清除旧 BUFF 值，随机池和多选可回读', () => {
  const raw = rule(
    [
      {
        type: 'buffCompare',
        target: 'self',
        buff: 'burn',
        buffs: ['burn', 'bleed'],
        comparison: 'gte',
        compareDim: 'intensity',
        stacks: 5,
      },
    ],
    [
      {
        type: 'randomBuff',
        buffPool: [{ buff: 'burn', intensity: 2, stacks: 1 }],
        count: 1,
        target: 'self',
        round: '本回合',
      },
      { type: 'noClashChg', noClashVal: false, durMode: 'permanent' },
    ],
    [
      {
        type: 'perStack',
        target: 'self',
        buff: 'burn',
        stacks: 2,
        perNDim: 'intensity',
        consumeAll: true,
        optionalMetadata: 9,
      },
      { type: 'random', randomPool: [{ buff: 'charge', amount: 3, dim: 'stacks' }] },
    ],
  );
  const draft = toDraft(raw);
  assert.deepEqual(toActivity(draft, raw.id), raw);
  assert.equal(draft.preconditions[0].perNDim, 'intensity');
  assert.equal(draft.effects[1].noClashVal, 'off');
  assert.equal(draft.effects[1].permanent, true);
  assert.equal(draft.costs[1].pool[0].count, 3);
  draft.costs[0].target = 'sin';
  draft.costs[0].sinType = 'pride';
  draft.costs[1].pool[0].count = 4;
  draft.effects[0].pool[0].stacks = 3;
  const changed = toActivity(draft, raw.id);
  assert.deepEqual(changed.costs[0], {
    type: 'perStack',
    target: 'sin',
    value: 2,
    sinType: 'pride',
    consumeAll: true,
    maxTimes: 0,
    optionalMetadata: 9,
  });
  assert.equal(changed.costs[1].randomPool[0].amount, 4);
  assert.equal(changed.effects[0].buffPool[0].stacks, 3);
});
test('编辑器按当前训练或侵蚀形态写入，另存新 ID，保护并发变更', async () => {
  for (const path of ['activities', 'trainForms.lv4.activities', 'corrode.activities']) {
    const sys = {
      type: path.startsWith('corrode') ? 'ego' : 'basic',
      trainLevel: 4,
      egoForm: 'corrode',
      activities: [],
      corrode: { activities: [] },
      trainForms: { lv4: { initialized: path.startsWith('train'), activities: [] } },
    };
    let writes = 0;
    const sheet = Object.create(LimbusItemSheet.prototype);
    const item = {
      type: 'skill',
      system: sys,
      toObject: () => ({ system: sys }),
      async update(values) {
        assert.deepEqual(Object.keys(values), ['system.' + path]);
        writes++;
        foundry.utils.getProperty(sys, path).splice(0, Infinity, ...values['system.' + path]);
        return item;
      },
    };
    Object.assign(sheet, { item, isEditable: true });
    const model = activityStore(sheet),
      draft = toDraft(rule([speed], [plus]));
    delete draft.id;
    await model.save([draft]);
    const id = model.library[0].id;
    assert.ok(id);
    await model.save([...model.library, structuredClone(draft)]);
    assert.notEqual(id, model.library[1].id);
    assert.equal(id, model.library[0].id);
    foundry.utils.getProperty(sys, path).push(rule([ap], [blast]));
    await assert.rejects(model.save([]), /已变更/);
    assert.equal(writes, 2);
  }
});
test('预览与 FVTT 使用同一份触发时机，比较值和无条件丢弃均可选', () => {
  const data = { ...activityCatalog(), skills: [] };
  const { opts } = createChoices(data);
  assert.deepEqual(opts.trigger.map((t) => t.key).sort(), [...data.triggers].sort());
  assert.ok(opts.preconditions.some((p) => p.key === 'targetCompare'));
  assert.ok(opts.effects.some((e) => e.key === 'discard'));
  assert.ok(opts.costs.some((e) => e.key === 'discard'));
});

function importSheet(existing = []) {
  const updates = [];
  const sheet = {
    isEditable: true,
    _actPath: 'system.corrode.activities',
    _actList: existing,
    item: {
      isOwner: true,
      async update(values) {
        updates.push(values);
        sheet._actList = values[sheet._actPath];
        return sheet.item;
      },
    },
  };
  return { sheet, updates };
}

test('物品卡快捷导入单条、数组和代码块，只追加当前形态并分配独立 ID', async () => {
  const old = { ...rule([], [plus]), legacy: true };
  const { sheet, updates } = importSheet([old]);
  const first = rule([speed], [plus]);
  const second = rule([ap], [blast]);
  assert.equal(await appendActivityJSON(sheet, JSON.stringify(first)), 1);
  assert.equal(await appendActivityJSON(sheet, JSON.stringify([first, second])), 2);
  const block = '```json\n' + JSON.stringify({ activities: [second] }) + '\n```';
  assert.equal(await appendActivityJSON(sheet, block), 1);
  assert.equal(updates.length, 3);
  for (const values of updates) assert.deepEqual(Object.keys(values), ['system.corrode.activities']);
  assert.equal(sheet._actList[0], old);
  assert.equal(new Set(sheet._actList.map((r) => r.id)).size, 5);
  assert.deepEqual(
    sheet._actList.map((r) => r.effects),
    [[plus], [plus], [plus], [blast], [blast]],
  );
  assert.deepEqual(sheet._actList[1].preconditions, [speed]);
});

test('快捷导入整批校验，报出规则位置，失败时不写入', async () => {
  const existing = rule([], [plus]);
  const { sheet, updates } = importSheet([existing]);
  for (const [text, error] of [
    [' ', /没有可导入/],
    ['{', /JSON 格式错误/],
    ['[]', /没有找到效果条目/],
    [JSON.stringify([existing, null]), /第 2 条规则.*规则对象/],
    [JSON.stringify([existing, rule([], [plus], [], '反应')]), /第 2 条规则.*前置条件/],
    [JSON.stringify([existing, rule([], [])]), /第 2 条规则.*效果/],
    [JSON.stringify([existing, rule([], [plus, null])]), /第 2 条规则.*效果字段/],
    [JSON.stringify([existing, rule([], [plus, { type: 'unknown' }])]), /第 2 条规则.*第 2 项效果类型未知/],
  ]) {
    await assert.rejects(appendActivityJSON(sheet, text), error);
  }
  assert.deepEqual(updates, []);
  assert.deepEqual(sheet._actList, [existing]);
});

test('只读物品及失去所有权的物品拒绝快捷导入', async () => {
  const { sheet, updates } = importSheet();
  const text = JSON.stringify(rule([speed], [plus]));
  sheet.isEditable = false;
  await assert.rejects(appendActivityJSON(sheet, text), /只可查看/);
  sheet.isEditable = true;
  sheet.item.isOwner = false;
  await assert.rejects(appendActivityJSON(sheet, text), /只可查看/);
  assert.deepEqual(updates, []);
});

test('旧激活与使用时在角色卡、快捷栏和 GM 委托中各执行一次，不触发命中效果', async (t) => {
  const { LimbusActorSheet } = await import('../module/sheets/actor-sheet.mjs');
  const { QuickActionHUD } = await import('../module/sheets/quick-action-hud.mjs');
  const owner = actor('使用者');
  const effect = (buff) => ({ type: 'addBuff', target: 'self', buff, intensity: 0, stacks: 1 });
  const legacy = { name: '[激活] 充能', trigger: '激活', effect: effect('charge') };
  const item = skill(
    legacy,
    rule([], [effect('payload')], [], '使用时'),
    rule([], [effect('burn')], [], '命中时'),
  );
  item.type = 'equipment';
  owner.items = new Map([[item.id, item]]);
  const oldGame = globalThis.game;
  t.after(() => {
    globalThis.game = oldGame;
  });
  globalThis.game = { user: { isGM: true }, actors: new Map([[owner.id, owner]]) };
  const buffs = [];
  t.mock.method(Clash, '_addBuff', (_, key) => buffs.push(key));
  const cards = t.mock.method(Clash, '_sendActivateCard', () => {});
  await LimbusActorSheet.prototype._activateItem.call({ actor: owner }, item);
  await QuickActionHUD.prototype._activateItem.call({ _actor: owner }, item);
  await Clash.handleSocketMsg({
    type: 'activityActivate',
    actorId: owner.id,
    itemId: item.id,
    trigger: '激活',
  });
  assert.deepEqual(buffs, ['charge', 'payload', 'charge', 'payload', 'charge', 'payload']);
  assert.equal(cards.mock.callCount(), 3);
  assert.equal(legacy.trigger, '激活');
});

test('激活和使用时共用次数检查与实际执行限制，混合时仍有可用规则就不拦截', async (t) => {
  const owner = actor('使用者');
  const updates = writes(t);
  for (const [type, flag] of [
    ['perTurn', 'turnFireCounts'],
    ['perEncounter', 'encounterFireCounts'],
  ]) {
    const old = rule([], [plus], [], '激活');
    old.limit = { type, count: 1 };
    const item = skill(old);
    owner.getFlag = (_, key) => (key === flag ? { 技能_规则: 1 } : {});
    const result = Clash._checkAllActivitiesBlocked(item, '使用时', owner);
    assert.equal(result.blocked, true);
    assert.equal(result.reasons.length, 1);
    await Clash._applyActivities(item, '使用时', { owner, _actMsgs: [] });
    old.trigger = '使用时';
    assert.equal(Clash._checkAllActivitiesBlocked(item, '激活', owner).blocked, true);
    item.system.activities.push(rule([], [plus], [], '激活'));
    assert.equal(Clash._checkAllActivitiesBlocked(item, '使用时', owner).blocked, false);
  }
  assert.deepEqual(updates, []);
});

test('旧激活规则可直接编辑和批量导入，保留原名及未编辑的存档，拒绝未知时机', async () => {
  const original = { ...rule([], [plus], [], '激活'), name: '[激活] 载荷分发' };
  const { sheet, updates } = importSheet([original]);
  const store = activityStore(sheet);
  assert.equal(store.library[0].trigger, '使用时');
  assert.equal(updates.length, 0);
  const { label } = createChoices({ ...activityCatalog(), skills: [] });
  assert.equal(label('trigger', store.library[0].trigger), '激活');
  assert.equal(toDraft({ trigger: '拼点成功' }).trigger, '拼点胜利');
  assert.equal(
    await appendActivityJSON(sheet, JSON.stringify([original, rule([], [plus], [], '使用时')])),
    2,
  );
  assert.equal(sheet._actList[0], original);
  assert.equal(original.trigger, '激活');
  assert.deepEqual(
    sheet._actList.slice(1).map((a) => a.trigger),
    ['使用时', '使用时'],
  );
  assert.equal(sheet._actList[1].name, original.name);
  await assert.rejects(
    appendActivityJSON(sheet, JSON.stringify({ ...original, trigger: '未激活' })),
    /未知的触发时机/,
  );
  assert.equal(updates.length, 1);
});
