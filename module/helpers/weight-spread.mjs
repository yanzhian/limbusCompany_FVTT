import { sameLevel } from "./scene-level.mjs";

// 技能卡、CSV 和聊天卡使用相同的键。旧卡没填扩散类型时仍用链式。
export const SPREAD_MODES = {
  chain: { label: "链式扩散", hint: "从上一个目标继续寻找敌人，不重复命中" },
  spray: { label: "广域乱射", hint: "在首个目标附近随机抽取，每发重掷，可重复命中" },
  line:  { label: "直线穿透", shape: "宽 1 格", hint: "从首个目标向后直线延伸，宽 1 格。原地随机命中不同目标，沿用首击骰点" },
  cone:  { label: "扇形扩散", shape: "60°", hint: "从首个目标向后展开 60° 扇形。原地随机命中不同目标，沿用首击骰点" },
};

export function spreadKey(value) {
  return Object.hasOwn(SPREAD_MODES, value) ? value : "chain";
}

export function isDirectional(mode) {
  return mode === "line" || mode === "cone";
}

// 仅保存可序列化的数值和场景标识。聊天卡可能在击退、换人或换楼层后才结算。
export function captureSpreadAim(source, first, board) {
  if (!source?.center || !first?.center || !sameLevel(source, first)) return null;
  const { x, y } = first.center;
  const dx = x - source.center.x, dy = y - source.center.y;
  const length = Math.hypot(dx, dy);
  if (!Number.isFinite(length) || !length) return null;
  const level = first.document?.level ?? source.document?.level ?? board?.level;
  return {
    x, y, ux: dx / length, uy: dy / length,
    grid: board?.grid?.size ?? 100, sceneId: board?.scene?.id ?? null,
    level: typeof level === "string" ? level : level?.id ?? null,
  };
}

// 以首个目标的中心为原点，按 Token 中心判断。沿用 N 格 = N×5+2.5 ft 的外边界。
// 前向投影须为正，侧向投影用来判定半宽或半角，任意朝向都不必取整。
export function inDirectedSpread(aim, token, mode, range) {
  if (!aim || !token?.center || !sameLevel(aim, token)) return false;
  const dx = (token.center.x - aim.x) / aim.grid;
  const dy = (token.center.y - aim.y) / aim.grid;
  const forward = dx * aim.ux + dy * aim.uy;
  const lateral = Math.abs(dx * aim.uy - dy * aim.ux);
  const eps = 1e-8;
  if (!(forward > eps)) return false;
  const reach = range + 0.5;
  if (mode === "line") return forward <= reach + eps && lateral <= 0.5 + eps;
  return mode === "cone" && Math.hypot(dx, dy) <= reach + eps && lateral * Math.sqrt(3) <= forward + eps;
}
