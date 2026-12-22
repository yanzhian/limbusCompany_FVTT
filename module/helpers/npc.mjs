import { isUnit } from "./actor-types.mjs";
import { newObservation, observe, observationRanks, physicalTypes, finalRank } from "./observation.mjs";
import { LIMBUSCOMPANY as config } from "../config.mjs";

const SYSTEM = "limbusCompany_FVTT";
const sheetId = SYSTEM + ".LimbusFullscreenNPCSheet";
const flag = (actor, key) => actor?.flags?.[SYSTEM]?.[key];
export const npcTypes = [...physicalTypes, ...config.SINS];

export function isNPC(actor) {
  if (actor?.type === "npc") return true;
  // 兼容此前使用全屏 NPC 模板的 character，保留已有 Actor 和 Token 的引用。
  if (actor?.type !== "character") return false;
  const picked = actor.flags?.core?.sheetClass ?? actor.getFlag?.("core", "sheetClass");
  if (picked) return picked === sheetId;
  return globalThis.game?.settings?.get?.("core", "sheetClasses")?.Actor?.character === sheetId;
}

export const isCreature = (actor) => !!flag(actor, "npcCreature") && isNPC(actor);
export const isRemains = (actor) => actor?.system?.hp?.value <= 0 && isNPC(actor);
export const isLoot = (actor) => actor?.type === "loot" || isRemains(actor);

export function observationState(actor) {
  const saved = flag(actor, "npcObservation") ?? newObservation();
  const hits = flag(actor, "npcHits");
  const known = [...new Set([...saved.known, ...npcTypes.filter((key) => hits?.[key])])];
  return { nonRational: isCreature(actor), observation: { level: saved.level, known } };
}

// 类型分键写入，跟随本次实际扣血的文档更新，受击不会覆盖并发的感知等级。
export function damagePatch(actor, hp, category, sinType) {
  const patch = { "system.hp.value": hp };
  if (!isCreature(actor) || hp >= actor.system.hp.value) return patch;
  for (const key of [category, sinType]) {
    if (npcTypes.includes(key)) patch["flags." + SYSTEM + ".npcHits." + key] = true;
  }
  return patch;
}

export function npcClues(actor) {
  const entries = new Map(
    npcTypes.map((key) => [key, (config.SIN_LABELS_ZH[key] ?? config.CATEGORY_LABELS_ZH[key]) + "抗性"]),
  );
  for (const item of actor.items.contents) {
    if (item.type === "equipment" || item.type === "skill") entries.set(item.id, item.name);
  }
  return entries;
}

export function resetObservation(actor) {
  return actor.update({
    ["flags." + SYSTEM + ".npcObservation"]: newObservation(),
    ["flags." + SYSTEM + ".-=npcHits"]: null,
  });
}

// 只接受新建的鉴定结果卡，由当前主 GM 按角色串行处理。骰子动画和窗口重绘均不产生第二次鉴定。
const pending = new Map();
export function applyObservation(message) {
  const check = message.flags?.[SYSTEM]?.npcCheck;
  if (
    !check ||
    !game.user.isGM ||
    (game.users.activeGM ?? game.users.find((u) => u.isGM && u.active))?.id !== game.user.id
  )
    return;
  const actor = game.actors.get(check.actorId);
  const user = message.author;
  const observer = game.actors.get(message.speaker?.actor);
  if (
    !user?.active ||
    !isCreature(actor) ||
    !isUnit(observer) ||
    (!user.isGM && observer === actor) ||
    !observer.testUserPermission(user, "OWNER")
  )
    return;
  if (
    !Number.isInteger(check.heads) ||
    !Number.isInteger(check.difficulty) ||
    check.difficulty < 1 ||
    check.difficulty > 8 ||
    check.heads <= check.difficulty
  )
    return;
  const task = (pending.get(actor.id) ?? Promise.resolve())
    .then(async () => {
      if (!isCreature(actor) || isRemains(actor)) return;
      const state = observationState(actor);
      if (state.observation.level >= finalRank) return;
      const entries = npcClues(actor);
      const keys = observe(state, true, entries.keys(), check.target);
      const { level } = state.observation;
      await actor.setFlag(SYSTEM, "npcObservation", state.observation);
      const info =
        level === finalRank || !keys.length ? "已公开全部抗性、装备和技能" : "揭露　" + entries.get(keys[0]);
      const text = actor.name + "　观察等级 " + observationRanks[level] + "　·　" + info;
      await ChatMessage.create({ speaker: message.speaker, content: foundry.utils.escapeHTML(text) });
    })
    .catch((error) => {
      console.error("NPC 观察失败", error);
      ui.notifications.error("无法更新 NPC 观察等级。");
    })
    .finally(() => {
      if (pending.get(actor.id) === task) pending.delete(actor.id);
    });
  pending.set(actor.id, task);
  return task;
}
