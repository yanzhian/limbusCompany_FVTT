// 只在打开时判断，不在渲染、换页或扣血时创建掉落。
export function panelOnOpen(npc) {
  return npc.system.hp.value <= 0 ? 'loot' : 'character';
}

// 与离线商人相同，装备槽是引用。容器内容已挂在 inside，不额外展平。
export function openRemains(npc, base, arrange) {
  if (panelOnOpen(npc) !== 'loot') throw Error('角色仍存活');
  if (npc.loot) return npc.loot;
  const cols = 12;
  const items = arrange(npc.items, cols).map(({ slot, ...p }) => ({ ...p, worn: false, known: false }));
  npc.loot = {
    ...base,
    items,
    cols,
    rows: Math.max(5, ...items.map((p) => p.y + p.h)),
    title: npc.name + ' · 战利品',
    coins: npc.system.currency,
  };
  npc.items = [];
  npc.system.currency = 0;
  return npc.loot;
}
