// 观察信息用稳定的条目 ID 保存，同一装备或技能在多个位置共用一条记录。
export const observationRanks = ['', 'Ⅰ', 'Ⅱ', 'Ⅲ', 'Ⅳ'];
export const finalRank = observationRanks.length - 1;
export const physicalTypes = ['slash', 'blunt', 'pierce'];

export function newObservation() {
  return { level: 1, known: [] };
}

export function disclosed(npc, id) {
  return !npc.nonRational || npc.observation.level === finalRank || npc.observation.known.includes(id);
}

export function revealDamage(npc, loss, types, allowed) {
  if (!npc.nonRational || !(loss > 0)) return [];
  const found = [...new Set(types)].filter((key) => allowed.includes(key) && !disclosed(npc, key));
  npc.observation.known.push(...found);
  return found;
}

// 鉴定使用已有掷骰结果。只在未公开条目中选取，满级也自动包括之后新增的装备。
export function observe(npc, success, ids, target = null, random = Math.random) {
  if (!npc.nonRational || !success || npc.observation.level >= finalRank) return [];
  const remaining = [...new Set(ids)].filter((key) => !disclosed(npc, key));
  npc.observation.level++;
  if (npc.observation.level === finalRank) return remaining;
  if (!remaining.length) return [];
  const id = remaining.includes(target) ? target : remaining[Math.floor(random() * remaining.length)];
  npc.observation.known.push(id);
  return [id];
}
