// 先攻、恐慌共用战报外框与角色栏。只接收已结算的数据，不读取或改写当前战斗。
export const escapeReportText = value => String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;").replaceAll('"', "&quot;");

export function reportCard(type, board, details) {
  const folds = details ? `<div class="lc-${type}-effects">${details}</div>` : "";
  return `<div class="lc-${type}-card"><div class="lc-${type}-board">${board}</div>${folds}</div>`;
}

export function reportHeading(type, title, count, round) {
  const label = round > 0 ? `<span class="lc-${type}-round">第 ${Number(round)} 回合</span>` : "";
  return `<div class="lc-${type}-heading"><b>${title}</b>
    <span>${type === "speed" && !count ? "等待先攻" : count + " 人"}</span>${label}</div>`;
}

export function reportPortrait(type, index, { name, img }) {
  const avatar = img ? `<img src="${escapeReportText(img)}" alt="">`
    : `<span class="lc-${type}-face">${escapeReportText(Array.from(name)[0] || "?")}</span>`;
  return `<span class="lc-${type}-rank">${index}</span>${avatar}`;
}

function panicDots({ fear = 0, resolve = 0 } = {}) {
  const group = (count, kind) => `<span class="pc-dot-grp is-${kind}">` + Array.from(
    { length: 3 }, (_, i) => `<span class="pc-dot${i < count ? " on" : ""}"></span>`
  ).join("") + "</span>";
  const text = `坚定 ${Number(resolve)}/3 · 恐惧 ${Number(fear)}/3`;
  return `<span class="lc-panic-dots" role="img" title="${text}" aria-label="${text}">
    ${group(resolve, "resolve")}${group(fear, "fear")}</span>`;
}

export function panicReport(rows, round, details) {
  // 同一角色可能先加点再触发。保留结算顺序与每次的计数，人数和序号按角色计算。
  const actors = new Map();
  const lines = rows.map(({ actor, kind, counters, label, note }) => {
    const key = actor.uuid || actor.id || actor;
    if (!actors.has(key)) actors.set(key, actors.size + 1);
    const name = escapeReportText(actor.name);
    const side = kind === "fear" ? "is-fear" : "is-resolve";
    return `<div class="lc-panic-row">
      ${reportPortrait("panic", actors.get(key), actor)}
      <div class="lc-panic-info">
        <b title="${name}">${name}</b>
        ${note ? `<span>${escapeReportText(note)}</span>` : ""}
      </div>
      <div class="lc-panic-result ${side}">
        <strong>${escapeReportText(label)}</strong>
        ${panicDots(counters)}
      </div>
    </div>`;
  }).join("");
  const heading = reportHeading("panic", "恐慌鉴定", actors.size, round);
  return reportCard("panic", heading + lines, details);
}
