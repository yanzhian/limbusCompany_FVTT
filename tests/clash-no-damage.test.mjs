import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

globalThis.Application = class {};
globalThis.Item = class {};
globalThis.foundry = {
  abstract: { TypeDataModel: class {} },
  utils: {
    deepClone: structuredClone, randomID: () => crypto.randomUUID(),
    getProperty: (obj, path) => path.split('.').reduce((o, k) => o?.[k], obj),
  },
};
const { ClashManager: Clash } = await import('../module/helpers/clash.mjs');
const { ClashTotalFX: FX } = await import('../module/helpers/clash-total-fx.mjs');
const { ClashVFX: VFX } = await import('../module/helpers/clash-vfx.mjs');
const { ClashKnockback } = await import('../module/helpers/knockback.mjs');
const { createChoices } = await import('../module/activity-editor/choices.mjs');
const { activityCatalog } = await import('../module/activity-editor/catalog.mjs');
const { parseActivityJSON, toActivity, validateDraft } = await import('../module/activity-editor/rules.mjs');
const { newRow } = await import('../module/activity-editor/fields.mjs');
const { SinResourceHUD } = await import('../module/helpers/sin-resource-hud.mjs');

const json = readFileSync(new URL('../tools/activity-preview/bullet.json', import.meta.url), 'utf8');
const { pick } = createChoices({ ...activityCatalog(), skills: [] });
const rules = parseActivityJSON(json, pick).map((draft, i) => toActivity(draft, String(i)));

test('导入子弹示例、从零新建效果和校验时机', () => {
  assert.deepEqual(rules[0].effects, [{ type: 'noDamage' }]);
  const [draft] = parseActivityJSON(json, pick);
  draft.effects = [newRow('effects', 'noDamage')];
  assert.deepEqual(toActivity(draft, '0'), rules[0]);
  draft.trigger = '命中时';
  assert.equal(validateDraft(draft)[0], 'trigger');
  assert.throws(() => parseActivityJSON(JSON.stringify(draft), pick), /攻击前/);
});

test('逐次检查当前子弹、罪孽资源和场地资源，资源达到门槛时正常出手', async (t) => {
  const owner = { id: 'a', system: { buffs: [] } };
  const check = async (pre, blocked) => {
    const item = { system: { activities: [{ ...rules[0], preconditions: [pre] }] } };
    const ctx = { owner, _actMsgs: [] };
    await Clash._applyActivitiesAndEquip(item, '攻击前', ctx);
    assert.equal(!!ctx.noDamage, blocked);
    assert.equal(item.system.noDamage, undefined);
  };
  for (const [stacks, whenAdded, blocked] of [[0, '本回合', true], [1, '下回合', true], [1, '本回合', false]]) {
    owner.system.buffs = [{ type: 'bullet', stacks, whenAdded }];
    await check(rules[0].preconditions[0], blocked);
    assert.equal(owner.system.buffs[0].stacks, stacks);
  }
  let pool = 0;
  t.mock.method(SinResourceHUD, 'getSinValue', () => pool);
  t.mock.method(SinResourceHUD, 'getFieldResourceStacks', () => pool);
  for (pool of [0, 1, 2]) {
    await check({ type: 'sinResource', sinType: 'wrath', comparison: 'lt', value: 2 }, pool < 2);
    await check({ type: 'fieldResource', fieldName: '弹药', comparison: 'lt', stacks: 1 }, pool < 1);
  }
});

// 执行实际对抗、活动、扣弹和建卡流程。只替换 Foundry 文档、画布与动画等外部接口。
function battle(t, { bullets = 0, defense = 'slash', defRules = [], atkTotal = 10, defTotal = 4 } = {}) {
  function actor(id, category, activities) {
    const item = {
      id: id + '-skill', type: 'skill', name: id + '技能',
      system: { category, diceFormula: '1D12', weight: 3, activities },
    };
    return {
      id, name: id, type: 'character', items: new Map([[item.id, item]]), item,
      system: { ap: { value: 0 }, buffs: [], hp: { value: 80 }, sanity: { value: 0 } },
    };
  }
  const a = actor('攻', 'pierce', rules);
  const d = actor('守', defense, defRules);
  if (bullets) a.system.buffs.push({ type: 'bullet', stacks: bullets });
  const env = {
    game: { actors: new Map([[a.id, a], [d.id, d]]), user: { isGM: true, character: d }, settings: { get: () => false } },
    CONFIG: { LIMBUSCOMPANY: {} }, canvas: { ready: false },
    ChatMessage: { getSpeaker: () => ({}) },
  };
  Object.assign(globalThis, env);
  t.after(() => { for (const key of Object.keys(env)) delete globalThis[key]; });
  const noop = () => {};
  for (const name of ['broadcastFacing', 'broadcastPan', 'broadcastClash', 'broadcastReaction', 'broadcastBurst'])
    t.mock.method(VFX, name, noop);
  for (const name of ['_log', 'play', 'playSolo', 'damage']) t.mock.method(FX, name, noop);
  t.mock.method(FX, 'playSequence', async ({ order, onSideDone }) => {
    for (const side of order) await onSideDone(side);
  });
  t.mock.method(ClashKnockback, 'repel', noop);
  t.mock.method(Clash, '_safeDocUpdate', (doc, changes) => {
    if (changes['system.buffs']) doc.system.buffs = changes['system.buffs'];
  });
  const cards = [];
  t.mock.method(Clash, '_safeChatCreate', card => cards.push(card));
  t.mock.method(Clash, '_strikeVfx', noop);
  t.mock.method(Clash, '_applySanityFromClash', () => ({}));
  t.mock.method(Clash, 'runReactionCheck', noop);
  t.mock.method(Clash, '_dispatchTakeDamage');
  const events = t.mock.method(Clash, '_applyActivitiesAndEquip');
  const triggers = actor => events.mock.calls.filter(c => c.arguments[0] === actor.item).map(c => c.arguments[1]);
  const flags = {
    attackerId: a.id, targetActorId: d.id, itemId: a.item.id, itemName: a.item.name, category: 'pierce',
    rollTotal: atkTotal, formula: '1D12', weight: 3,
  };
  async function run() {
    if (defense === 'direct') await Clash.handleDirectTake(flags);
    else await Clash._sendResponseAndResolve(d, d.item, { total: defTotal }, '1D12', null, flags);
    const { content, flags: data } = cards.at(-1);
    return { content, ...data.limbusCompany_FVTT };
  }
  return { a, d, run, triggers };
}

test('空弹拼点胜利仍结算拼点与理智，无命中、暴击、受伤、扩散或伤害演出', async t => {
  const { a, d, run, triggers } = battle(t);
  a.system.buffs.push({ type: 'breathing', intensity: 20, stacks: 1 });
  const result = await run();
  assert.deepEqual(triggers(a), ['攻击前', '攻击时', '拼点时', '拼点胜利', '攻击后']);
  assert.ok(triggers(d).includes('拼点失败'));
  assert.equal(Clash._applySanityFromClash.mock.callCount(), 1);
  assert.equal(Clash._dispatchTakeDamage.mock.callCount(), 0);
  assert.equal(Clash._strikeVfx.mock.callCount(), 0);
  assert.equal(ClashKnockback.repel.mock.calls[0].arguments[0].onWallHit, null);
  assert.equal(FX.play.mock.calls[0].arguments[0].noDamage, true);
  assert.equal(FX.playSolo.mock.callCount(), 0);
  assert.equal(FX.damage.mock.callCount(), 0);
  assert.equal(result.damage, 0);
  assert.equal(result.weightSpread, null);
  assert.match(result.content, /本骰不造成伤害/);
  assert.doesNotMatch(result.content, /clash-btn-settle/);
  assert.equal(a.system.buffs[0].stacks, 1);
  assert.deepEqual(d.system.buffs, []);
});

test('拼点成功只在命中时扣最后一发，施加 5 级流血，下一次空弹', async t => {
  const { a, d, run, triggers } = battle(t, { bullets: 1 });
  const result = await run();
  assert.ok(result.damage > 0);
  assert.equal(result.weightSpread.weight, 3);
  assert.match(result.content, /添加 5 级【流血】/);
  assert.doesNotMatch(result.content, /添加 0 层 bleed/);
  assert.deepEqual(triggers(a), ['攻击前', '攻击时', '拼点时', '拼点胜利', '命中时', '攻击后']);
  assert.equal(Clash._getBuff(a, 'bullet'), null);
  assert.equal(Clash._getBuff(d, 'bleed').intensity, 5);
  d.system.buffs = [];
  assert.equal((await run()).damage, 0);
  assert.deepEqual(d.system.buffs, []);
});

test('拼点失败不扣子弹，对方可以正常命中', async t => {
  const { a, d, run, triggers } = battle(t, { bullets: 1, defTotal: 20 });
  assert.ok((await run()).damage > 0);
  assert.ok(triggers(d).includes('命中时'));
  assert.ok(!triggers(a).includes('命中时'));
  assert.equal(Clash._getBuff(a, 'bullet').stacks, 1);
});

test('闪避成功不扣弹', async t => {
  const { a, run } = battle(t, { bullets: 1, defense: 'dodge', defTotal: 10 });
  assert.equal((await run()).damage, 0);
  assert.equal(Clash._getBuff(a, 'bullet').stacks, 1);
});

for (const defense of ['direct', 'block', 'dodge']) {
  test('空弹跳过命中与伤害 — ' + defense, async t => {
    const { a, d, run, triggers } = battle(t, { defense });
    const result = await run();
    assert.equal(result.damage, 0);
    assert.doesNotMatch(result.content, /clash-btn-settle|clash-btn-apply-damage/);
    assert.ok(!triggers(a).includes('命中时'));
    assert.ok(triggers(a).includes('攻击后'));
    assert.equal(FX.damage.mock.callCount(), 0);
    assert.equal(Clash._strikeVfx.mock.callCount(), 0);
    if (defense === 'block') assert.equal(Clash._getBuff(d, 'shield').stacks, 4);
  });
}

test('空弹不阻止对方反击，也不让本骰触发承受', async t => {
  const { a, d, run, triggers } = battle(t, { defense: 'counter' });
  const result = await run();
  assert.equal(result.damageToDefActor, 0);
  assert.equal(result.damageToAtkActor, 4);
  assert.ok(!triggers(a).includes('命中时') && triggers(d).includes('命中时'));
  const apply = t.mock.method(Clash, '_applyAndSendTake', () => ({}));
  await Clash.handleApplyDamage(d.id, 0, [], a.id, result.hitDef);
  assert.equal(apply.mock.callCount(), 0);
});

test('被守护减免到 0 的正常命中仍会扣弹并添加流血', async t => {
  const { a, d, run, triggers } = battle(t, { defense: 'direct', bullets: 2 });
  d.system.buffs.push({ type: 'guard', stacks: 30 });
  const result = await run();
  assert.equal(result.damage, 0);
  assert.match(result.content, /clash-btn-settle/);
  assert.ok(triggers(a).includes('命中时'));
  assert.equal(Clash._getBuff(a, 'bullet').stacks, 1);
  assert.equal(Clash._getBuff(d, 'bleed').intensity, 5);
});

test('空弹的一方落败，不触发自己的不可摧毁反击，对方的命中照常结算', async t => {
  const { a, d, run, triggers } = battle(t, { defTotal: 20 });
  a.item.system.diceType = 'unbreakable';
  const result = await run();
  assert.ok(result.damage > 0);
  assert.equal(result.unbreakable, null);
  assert.ok(triggers(d).includes('命中时'));
  assert.ok(!triggers(a).includes('命中时'));
});

test('防守方空弹时赢得拼点也不会命中', async t => {
  const { a, d, run, triggers } = battle(t, { bullets: 1, defRules: rules, defTotal: 20 });
  const result = await run();
  assert.equal(result.damage, 0);
  assert.ok(triggers(d).includes('拼点胜利'));
  assert.ok(!triggers(d).includes('命中时'));
  assert.equal(Clash._getBuff(a, 'bullet').stacks, 1);
});

test('双方反击均无子弹时不留下待结算的伤害', async t => {
  const { run } = battle(t, { defense: 'counter', defRules: rules });
  const result = await run();
  assert.doesNotMatch(result.content, /clash-btn-settle/);
  assert.equal(result.damageToDefActor, 0);
  assert.equal(result.damageToAtkActor, 0);
  assert.equal(FX.damage.mock.callCount(), 0);
});

test('无子弹时可正常发动攻击时与拼点胜利效果，跳过装备的命中效果', async t => {
  const { a, d, run } = battle(t);
  const buff = (trigger, type) => ({
    trigger, effects: [{ type: 'addBuff', target: 'self', buff: type, stacks: 1 }],
  });
  a.system.equipment = { slot0: 'gear' };
  a.items.set('gear', { id: 'gear', type: 'equipment', system: { activities: [
    buff('攻击时', 'charge'), buff('拼点胜利', 'shield'), buff('命中时', 'strong'),
  ] } });
  const result = await run();
  assert.equal(result.damage, 0);
  assert.deepEqual(a.system.buffs.map(b => b.type), ['charge', 'shield']);
  assert.deepEqual(d.system.buffs, []);
});

// 在真实首击流程中模拟击退，检查聊天卡仍保存击退前的轴线和这次命中的骰点。
for (const defense of ['direct', 'slash', 'dodge', 'block', 'counter', 'clashCounter']) {
  test('定向扩散固定首击位置与骰点，出手不贴近 — ' + defense, async t => {
    const counterWin = defense === 'clashCounter';
    const { a, d, run } = battle(t, { bullets: 1, defense, defTotal: counterWin ? 12 : 4 });
    if (counterWin) d.system.ap.value = 1; // 避免「无币 -3」让 12 点输给 10 点。
    Object.assign(a.item.system, {spreadMode:'line', spreadRange:3});
    Object.assign(d.item.system, {spreadMode:'cone', spreadRange:4, type:'defense', counterType:'slash'});
    game.settings.get = (_,key) => key === 'knockbackMode';
    const tokens = [a,d].map((actor,i)=>({actor,id:actor.id,center:{x:200*i,y:5},document:{level:'1'}}));
    Object.assign(canvas,{ready:true, grid:{size:100}, tokens:{placeables:tokens}, scene:{id:'scene'}});
    const approach = t.mock.method(ClashKnockback, 'approach', () => {});
    ClashKnockback.repel.mock.mockImplementation(({loser,stationary}) => {
      assert.equal(stationary, true);
      tokens.find(t=>t.actor===loser).center.x += 100;
    });
    const card = await run();
    assert.equal(approach.mock.callCount(), 0);
    const shot = defense === 'counter' ? card.spreadToDef : card.weightSpread;
    assert.equal(shot?.spreadMode, counterWin ? 'cone' : 'line');
    assert.equal(shot.rollTotal, counterWin ? 12 : 10);
    assert.equal(shot.spreadAim.x, counterWin ? 0 : 200);
    assert.equal(shot.spreadAim.ux, counterWin ? -1 : 1);
    assert.equal(shot.spreadAim.sceneId, 'scene');
    if (defense === 'counter') {
      assert.equal(card.spreadToAtk.spreadMode, 'cone');
      assert.equal(card.spreadToAtk.rollTotal, 4);
      assert.equal(card.spreadToAtk.spreadAim.ux, -1);
    }
  });
}
