// 共享角色数据和战斗规则。玩家背包、交易及分配战利品仍然只面向 character。
export function isUnit(actor) {
  return actor?.type === "character" || actor?.type === "npc";
}
