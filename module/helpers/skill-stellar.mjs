// 同一张衍生技能可同时出现在多个槽位，星芒按各槽最初装备的技能计算。
const SYSTEM = "limbusCompany_FVTT";
const ORIGINS = "skillCostOrigins";
const TEMP = "tempSkillConverts";
const records = (actor, key) => actor.getFlag?.(SYSTEM, key) ?? [];
const sameSlot = (a, b) => a?.kind === b.kind &&
  (b.kind === "basic" ? a.idx === b.idx : b.kind !== "ego" || a.grade === b.grade);

export function skillSlotId(actor, slot) {
  const skills = actor.system.skills;
  if (slot.kind === "basic") return skills.basic[slot.idx];
  if (slot.kind === "ego") return skills.ego[slot.grade];
  if (slot.kind === "defense") return skills.defense;
}

// 旧永久转换没有来源记录。仅在衍生卡禁止直接装备且能唯一确定来源时恢复。
function legacySource(actor, slot, item) {
  if (!item?.system?.noEquip || !item.name) return;
  const candidates = actor.items.filter(i => i.type === "skill" && !i.system.noEquip &&
    i.system.type === slot.kind && (slot.kind !== "ego" || i.system.egoDiceRating === slot.grade) &&
    i.system.activities?.some(a => (a.effects ?? [a.effect]).some(e =>
      e?.type === "relatedSkillConvert" && e.relSkillName?.trim() === item.name)));
  if (candidates.length === 1) return candidates[0];
}

function origin(actor, slot, id) {
  const saved = records(actor, ORIGINS).find(r => sameSlot(r.slot, slot) && r.to === id);
  let from = saved?.from ?? id;
  if (!saved) {
    // 兼容旧存档中仍在生效的临时转换，按槽倒推多层转换。
    const history = records(actor, TEMP);
    for (let i = history.length - 1; i >= 0; i--) {
      const r = history[i];
      if (r.to === from && sameSlot(r.slot ?? actor.findSkillSlot(r.to), slot)) from = r.from;
    }
    from = legacySource(actor, slot, actor.items.get(from))?.id ?? from;
  }
  const cost = actor.items.get(from)?.getStellarCost?.() ?? saved?.cost ?? 0;
  return { from, cost };
}

export function skillSlotCost(actor, slot, id = skillSlotId(actor, slot)) {
  return id && actor.items.get(id) ? origin(actor, slot, id).cost : 0;
}

// 转换与来源记录一次写入，保证刷新、重新登录和 GM 代写都看到同一份预算。
export function conversionCostPatch(actor, slots, to) {
  const next = records(actor, ORIGINS).filter(r => !slots.some(slot => sameSlot(r.slot, slot)));
  for (const slot of slots) {
    const id = skillSlotId(actor, slot);
    if (!id) continue;
    const { from, cost } = origin(actor, slot, id);
    if (from !== to) next.push({ slot, from, to, cost });
  }
  return { [`flags.${SYSTEM}.${ORIGINS}`]: next };
}

// 手动卸下或替换时一并取消该槽的还原任务；换位时两种记录都随技能移动。
export function moveConversionPatch(actor, slot, swap = null) {
  const patch = {};
  for (const key of [ORIGINS, TEMP]) {
    const list = records(actor, key);
    if (!list.length) continue;
    const next = [];
    let changed = false;
    for (const r of list) {
      const at = r.slot ?? actor.findSkillSlot(r.to);
      if (sameSlot(at, slot)) {
        changed = true;
        if (swap) next.push({ ...r, slot: swap });
      } else if (swap && sameSlot(at, swap)) {
        changed = true;
        next.push({ ...r, slot });
      } else next.push(r);
    }
    if (changed) patch[`flags.${SYSTEM}.${key}`] = next;
  }
  return patch;
}
