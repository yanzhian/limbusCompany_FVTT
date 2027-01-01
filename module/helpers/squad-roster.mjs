// 在线成员只用于显示。战斗、战利品继续读取由 GM 明确编辑的世界编队。
import { resolveBuffMeta } from "./buff-display.mjs";
import { clampSanity } from "./sanity.mjs";

export function canShowStats(actor, viewer) {
  if (!actor || actor.type !== "character" || !viewer) return false;
  return !!(viewer.isGM || actor.testUserPermission?.(viewer, "OBSERVER") || actor.isOwner);
}

export function squadRoster({ users, actors, viewer, saved = [], previous = [] }) {
  const assigned = new Set();
  const entries = new Map();
  for (const user of users) {
    const id = user.character?.id ?? user.character;
    if (!id) continue;
    assigned.add(id);
    if (!user.active) continue;
    const actor = actors.get(id);
    if (!canShowStats(actor, viewer)) continue;
    const entry = entries.get(id) ?? { actor, users: [] };
    entry.users.push(user);
    entries.set(id, entry);
  }
  // 保留 GM 跟踪未绑定角色的入口。已绑定玩家下线时，只在编成中保留记录。
  if (viewer?.isGM) {
    for (const id of saved) {
      const actor = actors.get(id);
      if (!assigned.has(id) && canShowStats(actor, viewer)) entries.set(id, { actor, users: [] });
    }
  }
  const order = new Set([...previous, ...saved, ...entries.keys()]);
  return [...order].filter((id) => entries.has(id)).map((id) => entries.get(id));
}

export function memberState({ actor, users = [] }) {
  const sys = actor.system;
  const hp = Math.round(Number(sys.hp?.value) || 0);
  const max = Math.max(1, Number(sys.hp?.max) || 1);
  const thresholds = (sys.chaosThresholds ?? [])
    .map((t) => ({
      percent: Math.min(100, Math.max(0, Number(t.percent) || 0)),
      triggered: !!t.triggered,
    }))
    .sort((a, b) => b.percent - a.percent);
  const buffs = (sys.buffs ?? [])
    .filter((b) => b && (b.type || b.name) && b.whenAdded !== "下回合")
    .map((b) => {
      const meta = resolveBuffMeta(b);
      return {
        label: meta.label || b.name || b.type,
        icon: meta.icon,
        stacks: Number(b.stacks) || 0,
        intensity: Number(b.intensity) || 0,
      };
    });
  return {
    id: actor.id,
    name: actor.name,
    img: actor.img,
    hp,
    max,
    thresholds,
    buffs,
    san: actor.hasSanity === false ? null : clampSanity(sys.sanity?.value),
    ap: Math.max(0, Math.trunc(Number(sys.ap?.value) || 0)),
    user: users.map((u) => u.name).join("、"),
    color: String(users[0]?.color ?? "#edcda3"),
  };
}

export function droppedActorId(data, board) {
  if (!data) return null;
  if (data.type === "Actor") return data.id ?? /^Actor\.([^.]+)$/.exec(data.uuid)?.[1] ?? null;
  if (data.type !== "Token") return null;
  const id = data.tokenId ?? data.id ?? data.uuid?.split(".").at(-1);
  return board?.tokens?.get(id)?.actor?.id ?? null;
}
