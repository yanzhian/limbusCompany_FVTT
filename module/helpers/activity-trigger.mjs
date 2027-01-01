// 存档、剪贴板和 GM 委托可能使用旧名称。只转换时机字段，不改规则名或原始物品。
export function normalizeActivityTrigger(trigger) {
  if (trigger === '激活') return '使用时';
  if (trigger === '拼点成功') return '拼点胜利';
  return trigger;
}
