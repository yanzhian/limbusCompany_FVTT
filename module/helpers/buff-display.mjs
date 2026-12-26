import { LIMBUSCOMPANY } from "../config.mjs";
import { CustomBuffRegistry, normalizeBuffType } from "./custom-buffs.mjs";

// 资源使用中文文件名，不能随客户端翻译或 HUD 的五字缩写变化。
const standard = new Map(Object.entries({
  strong: "强壮", weak: "虚弱", endure: "忍耐", breach: "破绽",
  swift: "迅捷", bind: "束缚", guard: "守护", fragile: "易损",
  clashPowerUp: "拼点威力提升", clashPowerDown: "拼点威力降低",
  atkLevelUp: "攻击等级提升", atkLevelDown: "攻击等级降低",
  defLevelUp: "防御等级提升", defLevelDown: "防御等级降低",
  burn: "烧伤", bleed: "流血", tremor: "震颤", rupture: "破裂",
  sinking: "沉沦", breathing: "呼吸法", charge: "充能", panic: "陷入恐慌",
}));
for (const [i, type] of LIMBUSCOMPANY.CHAOS_TYPES.entries()) {
  standard.set(type, LIMBUSCOMPANY.CHAOS_NAMES[i]);
}
for (const { up, down } of Object.values(LIMBUSCOMPANY.COND_POWER_BUFFS)) {
  standard.set(up, LIMBUSCOMPANY.BUFF_TYPES[up]);
  standard.set(down, LIMBUSCOMPANY.BUFF_TYPES[down]);
}
const byLabel = new Map(Array.from(standard, ([type, label]) => [label, type]));
const base = "systems/limbusCompany_FVTT/assets/icons/Buff_icon/";
const fileAliases = new Map([["子弹", "弹药"], ["怨恨纹身", "仇怨纹身"]]);

// 仅规范化查图用的名字，保留 + 和中点的语义，不改存档或把 + 解成空格。
function iconName(input) {
  let name = String(input ?? "").trim();
  if (name.includes("%")) {
    try { name = decodeURIComponent(name); } catch { /* 名字本身可以含有 % */ }
  }
  return name.normalize("NFC").replace(/\s*([+＋·・･•∙⋅‧])\s*/gu,
    (_, mark) => mark === "+" || mark === "＋" ? "+" : "·");
}

/** 简介、悬浮卡和快捷栏共用。既能传 type / 中文名，也能直接传旧的 BUFF 记录。 */
export function resolveBuffMeta(value) {
  const buff = typeof value === "string" ? { name: value } : value ?? {};
  const key = iconName(buff.type);
  const name = iconName(buff.name) || key;
  let type = key && key !== "custom" ? key : name;
  // 旧存档可能仍用 chaos 作为 type，等级只出现在名字中。
  if (type === "chaos" && LIMBUSCOMPANY.CHAOS_NAMES.includes(name)) type = name;
  type = byLabel.get(type) ?? type;
  if (!standard.has(type) && !CustomBuffRegistry.has(type)) {
    type = byLabel.get(name) ?? normalizeBuffType(type, name);
  }
  const handler = CustomBuffRegistry.get(type);
  const cfg = globalThis.CONFIG?.LIMBUSCOMPANY ?? LIMBUSCOMPANY;
  const label = standard.get(type) ?? handler?.label ?? (type === "lowMorale" ? "士气低落" : name);
  const file = fileAliases.get(label) ?? label;
  const path = standard.has(type) ? "" : "Custom_buffs/";
  // 系统路径可能来自旧版或缺失（再次装填、升级混乱）。保留玩家另外指定的图标。
  const saved = String(buff.icon ?? "").trim();
  let icon = saved;
  if (!saved || saved.includes(base)) {
    icon = file && !/[\\/]/.test(file) ? base + path + encodeURIComponent(file) + ".webp" : "";
  }
  return {
    type, label, icon,
    description: handler?.description ?? cfg.BUFF_DESCRIPTIONS?.[type] ??
      (standard.has(type) ? "" : "计数 BUFF：仅记录层数，无独立效果逻辑"),
  };
}

/** 自定义计数状态允许没有配图。保留名称、数值和悬浮交互。 */
export function hideMissingBuffIcons(root) {
  for (const img of root.querySelectorAll("img[data-buff-icon]")) {
    const hide = () => { img.hidden = true; };
    if (img.complete && !img.naturalWidth) hide();
    else img.addEventListener("error", hide, { once: true });
  }
}
