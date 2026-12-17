/** 全屏卡的显示数据。技能槽一直按物品 ID 处理，只有总览合并同名的基础技能。 */
export function groupSkills(basic, defense) {
  const groups = new Map();
  for (const slot of basic) {
    if (!slot.item) continue;
    const name = slot.item.name;
    if (!groups.has(name)) groups.set(name, { ...slot, count: 0 });
    groups.get(name).count++;
  }
  const result = [...groups.values()];
  if (defense.item) result.push({ ...defense, count: 1 });
  return result;
}

export function resistance(row) {
  const n = Number(String(row.value ?? 1).replace(/^[x×]/i, ""));
  const value = Number.isFinite(n) ? n : 1;
  const [text, style] =
    value <= 0.5
      ? ["抵抗", "lc-resist"]
      : value < 1
        ? ["耐性", "lc-tough"]
        : value >= 2
          ? ["致命", "lc-weak"]
          : value > 1
            ? ["脆弱", "lc-weak"]
            : ["一般", ""];
  return { ...row, value, text, style };
}

export const itemTypes = {
  upper: "上装",
  lower: "下装",
  weapon: "武器",
  accessory: "饰品",
  consumable: "消耗品",
  material: "材料",
  container: "容器",
  skillbook: "技能书",
  recipebook: "配方书",
  background: "背景",
};
export const skillTypes = { basic: "基础技能", defense: "守备技能", ego: "E.G.O" };
export const gradeName = (grade) => (grade === "TET" ? "TETH" : grade);
export const itemKind = (item) =>
  item.type === "equipment" ? item.system.subtype : item.type === "skill" ? item.system.type : item.type;

const counters = ["counter", "clashCounter"];
export const categoryKey = (sys) =>
  counters.includes(sys.category) ? sys.category + "-" + (sys.counterType || "slash") : sys.category;

export function categoryLabels(cfg) {
  const labels = { ...cfg.CATEGORY_LABELS_ZH };
  for (const key of counters) {
    for (const damage of ["slash", "blunt", "pierce"]) {
      labels[key + "-" + damage] = labels[key] + "-" + labels[damage];
    }
    delete labels[key];
  }
  return labels;
}

/** 只匹配技能卡 item-desc-block 使用的当前形态效果描述，不检查标签、名称或活动。 */
export function matchesFilter(item, filter) {
  const sys = item.system;
  if (filter.type && filter.type !== itemKind(item)) return false;
  if (filter.category && filter.category !== categoryKey(sys)) return false;
  if (filter.sin && filter.sin !== sys.sinType) return false;
  if (filter.rarity && filter.rarity !== sys.rarity) return false;
  if (!filter.keywords?.length) return true;
  const text = String(sys.effectDesc ?? "")
    .replace(/<[^>]*>/g, "")
    .replace(/\s|&nbsp;/g, "");
  return filter.keywords.every((word) => text.includes("【" + word + "】"));
}

export function filterGroups(group, cfg) {
  if (group === "bag") {
    return [
      [
        "type",
        "类型",
        4,
        Object.fromEntries(Object.entries(itemTypes).filter(([k]) => !["background", "recipebook"].includes(k))),
      ],
      ["rarity", "稀有度", 3, cfg.RARITY_LABELS, cfg.RARITY_COLORS],
    ];
  }
  const words = ["烧伤", "流血", "震颤", "破裂", "沉沦", "呼吸法", "充能"];
  const groups = [
    ["category", "分类", 3, categoryLabels(cfg)],
    ["sin", "罪孽", 4, cfg.SIN_LABELS_ZH, cfg.SIN_COLORS],
    ["keywords", "关键词", 4, Object.fromEntries(words.map((word) => [word, word]))],
  ];
  if (group !== "ego") groups.unshift(["type", "类型", 3, { basic: "基础技能", defense: "守备技能" }]);
  return groups;
}

export function editFields(actor, attributes) {
  const s = actor.system;
  return [
    ["name", "角色名", actor.name],
    ["system.level", "等级", s.level],
    ["system.xp.value", "经验值", s.xp.value],
    ["system.currency", "眼", s.currency],
    ["system.hp.value", "当前体力", s.hp.value],
    ["system.sanity.value", "理智值", s.sanity.value],
    ["system.ap.value", "行动值", s.ap.value],
    ...attributes.map((a) => ["system.attributes." + a.key, a.label, a.value]),
  ].map(([key, label, value]) => ({ key, label, value, type: key === "name" ? "text" : "number" }));
}

/** 只截短常驻栏的文字，悬浮卡和编辑器仍使用完整名称。 */
export function statusBadge(buff) {
  const label = Array.from(buff.name ?? "").slice(0, 5);
  return {
    ...buff,
    shortName: label.join(""),
    nameLength: Math.max(1, label.length),
    stackDigits: String(buff.stacks ?? 0).length,
    intensityDigits: String(buff.intensity ?? 0).length,
  };
}

/** 与伤害结算一样只读当前回合的护盾。先填空缺，触及右端后向左覆盖体力。 */
export function shieldMeter(system) {
  const buff = system.buffs?.find(b => b.type === "shield" && b.whenAdded !== "下回合");
  const value = buff?.stacks ?? 0;
  if (value <= 0) return null;
  const { value: hp, max } = system.hp;
  if (!(max > 0)) return { value, start: 0, width: 0 };
  const width = Math.min(value, max);
  const start = Math.min(Math.max(0, hp), max - width);
  return { value, start: start / max * 100, width: width / max * 100 };
}

/** 使用与 Actor 受伤判定相同的百分比和最大体力，包括震颤前移和已烧断的线。 */
export function chaosMarks(system) {
  const thresholds = system.chaosThresholds ?? system.getDefaultChaosThresholds?.() ?? [];
  return thresholds.map(({ percent, triggered }) => {
    const position = Math.min(100, Math.max(0, Number(percent) || 0));
    return { percent: position, triggered: !!triggered, hp: Math.floor(system.hp.max * position / 100) };
  });
}
