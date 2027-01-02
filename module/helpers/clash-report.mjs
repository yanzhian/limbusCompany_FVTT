// 对抗战报只排版已经算出的快照。胜负、伤害、骰式均由 ClashManager 提供。
import { escapeReportText as esc } from "./chat-report.mjs";

const icon = name => {
  const cls = name === "sword" || name === "duel" ? `cr-${name}` : `fa-solid fa-${name}`;
  return `<i class="${cls}" aria-hidden="true"></i>`;
};
const picture = (src, cls) => `<img class="cr-${cls}" src="${esc(src || "icons/svg/mystery-man.svg")}" alt="">`;
const label = (name, cls) => `<span class="cr-${cls}" title="${esc(name)}">${esc(name)}</span>`;
const button = (cls, symbol, text) =>
  `<button type="button" class="${cls}">${icon(symbol)}${text}</button>`;

// 系统生成的记录包含数值强调和换行。角色名、物品名及自定义说明不能插入操作控件。
function line(value) {
  return esc(value ?? "").replace(/&lt;(\/?(?:strong|b|em|i)|br\s*\/?)&gt;/gi, "<$1>")
    .replace(/&lt;span style=&quot;color:(#[\da-f]{6});?&quot;&gt;/gi, '<span style="color:$1">')
    .replaceAll("&lt;/span&gt;", "</span>");
}

function card(type, title, symbol, status, content, state = "good") {
  const take = type === "take" ? " limbus-take-card" : "";
  return `<div class="limbus-clash-card lc-report${take}" data-clash-type="${type}">
    <div class="cr-cap"><strong>${icon(symbol)}${esc(title)}</strong>
      <span class="cr-status cr-${state}">${esc(status)}</span></div>
    ${content}</div>`;
}

function person(actor) {
  return `<span class="cr-person">${picture(actor?.img, "avatar")}${label(actor?.name || "未知角色", "name")}</span>`;
}

function direction(actor, target, locked = false) {
  return `<div class="cr-pair">${person(actor)}<span class="cr-arrow"></span>
    ${locked ? `<span class="cr-lock" title="仅指定目标可以回应">${icon("lock")}仅限</span>` : ""}
    <span class="cr-target">${target ? person(target) : "未指定目标"}</span></div>`;
}

function art({ img, frame }) {
  const cls = !frame ? "plain" : frame.endsWith("/E.G.O.webp") ? "ego" : "framed";
  return `<span class="cr-art cr-${cls}">${picture(img, "skill")}${frame ? picture(frame, "frame") : ""}</span>`;
}

function move(skill, damage) {
  const { name, category, categoryIcon, formula } = skill;
  return `<div class="cr-move">${art(skill)}
    <div class="cr-info"><b>${esc(name)}</b><div class="cr-meta">
      ${categoryIcon ? picture(categoryIcon, "cat") : ""}${esc(category)}
      <span class="cr-formula">${esc(formula)}</span></div></div>
    ${damage == null ? "" : `<div class="cr-total">伤害<b>${esc(damage)}</b></div>`}</div>`;
}

function fold(title, subtitle, body) {
  return `<details class="cr-fold"><summary><span>${title}</span>
    <span>${subtitle} ${icon("chevron-down")}</span></summary><div class="cr-details">${body}</div></details>`;
}

const entry = (key, value) =>
  `<div class="cr-entry"><span>${esc(key)}</span><div>${line(value)}</div></div>`;

export function skillEffects(manual, activities) {
  const rows = activities.filter(a => a.text);
  if (!manual && !rows.length) return "";
  return fold("技能效果", `${rows.length + (manual ? 1 : 0)} 项`,
    (manual ? entry("说明", manual) : "") + rows.map(a => entry(a.trigger, a.text)).join(""));
}

export function requestReport({ actor, target, skill, effects, response = false, noClash = false, locked = false }) {
  const content = direction(actor, target, locked) + move(skill);
  if (response) return card("response", "进行对抗", "shield-halved", "已回应", content + effects);
  const hint = noClash ? '<div class="cr-note">无法拼点 · 仅可承受，不能援护防御</div>' : "";
  const actions = `<div class="cr-actions">
    ${noClash ? "" : button("clash-btn-clash", "duel", "对抗")}
    ${button("clash-btn-take", "shield-halved", "承受")}</div>`;
  return card("initiate", "发起对抗", "sword", "待回应", content + hint + actions + effects, "wait");
}

// 发起后可能援护换人，最后一骰也可能转换技能。显示实际参与者和结算使用的公式。
function side(actor, skill, total, win) {
  return `<div class="cr-side${win ? " cr-win" : ""}">
    <div class="cr-actor">${win ? icon("crown") : ""}${label(actor?.name || "?", "name")}</div>
    ${art(skill)}${label(skill.name, "skill-name")}
    <div class="cr-sum${String(total).length >= 4 ? " cr-long" : ""}">${esc(total)}</div>${label(skill.formula, "formula")}</div>`;
}

function board({ actor, target, skill, defense, atkTotal, defTotal, atkWins }) {
  const sign = atkTotal === defTotal ? "=" : atkTotal > defTotal ? "&gt;" : "&lt;";
  return `<div class="cr-arena${atkWins ? " cr-reverse" : ""}">
    ${side(actor, skill, atkTotal, atkWins)}
    <div class="cr-vs"><span>VS</span><b>${sign}</b></div>
    ${side(target, defense, defTotal, !atkWins)}</div>`;
}

function score(rows, actor, target) {
  if (!rows) return "";
  const cell = (n, signed) => {
    if (n == null) return "—";
    if (!signed || !Number(n)) return esc(n);
    return n > 0 ? `<span class="cr-blue">+${esc(n)}</span>` : `<span class="cr-red">${esc(n)}</span>`;
  };
  const row = (key, a, b, signed = false) => `<div class="cr-grid">
    <b>${cell(a, signed)}</b><span>${key}</span><b>${cell(b, signed)}</b></div>`;
  return row("对比", actor?.name, target?.name) + row("等级", rows.atkLv, rows.defLv)
    + row("骰掷", rows.atkRoll ?? rows.roll, rows.defRoll)
    + row("等差", rows.atkLvBonus ?? rows.lvBonus, rows.defLvBonus, true)
    + row("加成", rows.atkMod ?? rows.mod, rows.defMod, true)
    + (rows.comboBonus ? row("连击", rows.comboSide === "atk" ? rows.comboBonus : null,
      rows.comboSide === "def" ? rows.comboBonus : null, true) : "");
}

export function groupTriggers(messages, order) {
  const groups = new Map();
  for (const { trigger, msgs, ownerName, itemName } of messages ?? []) {
    if (!msgs?.length) continue;
    const src = [ownerName !== itemName && ownerName, itemName].filter(Boolean).join(" · ");
    if (!groups.has(trigger)) groups.set(trigger, []);
    for (const m of msgs) groups.get(trigger).push({ m, src });
  }
  const rank = name => order.includes(name) ? order.indexOf(name) : order.length;
  return [...groups].sort(([a], [b]) => rank(a) - rank(b));
}

function eventPanel(groups) {
  let n = 0;
  const body = groups.map(([trigger, rows], i) => {
    // 只合并相邻的同一来源，保留中途交错触发的顺序。
    const blocks = [];
    for (const { src, m } of rows) {
      if (blocks.at(-1)?.src !== src) blocks.push({ src, messages: [] });
      blocks.at(-1).messages.push(m);
    }
    const content = blocks.map(({ src, messages }) => `<div class="cr-log">
      ${src ? `<small>${esc(src)}${messages.length > 1 ? " ×" + messages.length : ""}</small>` : ""}
      ${messages.map(m => `<div><span>${String(++n).padStart(2,"0")}</span><div>${line(m)}</div></div>`).join("")}</div>`).join("");
    return `<details class="cr-phase"${i === 0 || groups.length <= 2 ? " open" : ""}>
      <summary>${esc(trigger || "效果")}<small>${rows.length} 条</small>${icon("chevron-down")}</summary>${content}</details>`;
  }).join("");
  return { count: n, body };
}

function notes(lines) {
  return (lines ?? []).map(value => `<div class="cr-note">${line(value)}</div>`).join("");
}

function inspection({ scoreRows, actor, target, calcNotes, counter, groups, sanity }) {
  const calc = score(scoreRows, actor, target) + notes(calcNotes)
    + (counter ? entry("不可摧毁", `${counter.itemName} → ${counter.targetActor?.name ?? "?"}${counter.breatheCrit ? " · 暴击" : ""}`)
      + notes(counter.calcNotes) : "");
  const events = eventPanel(groups);
  const tabs = [["计算过程", calc], [`触发 <b>${events.count}</b>`, events.body], ["理智", notes(sanity)]]
    .filter(([, body]) => body);
  if (!tabs.length) return "";
  return `<div class="cr-inspect"><div class="cr-tabs">
    ${tabs.map(([title]) => `<button type="button" aria-expanded="false">${title}${icon("chevron-down")}</button>`).join("")}</div>
    ${tabs.map(([, body]) => `<div class="cr-panel">${body}</div>`).join("")}</div>`;
}

export function attackReport(data) {
  const { type, title, actor, target, skill, damage, outcomes, noTake, noDamage } = data;
  const direct = type === "direct-take";
  const main = direct ? direction(actor, target) + move(skill, damage) : board(data);
  const summary = (outcomes ?? []).map(({ label, name, amount, shield, counter }) =>
    `<div class="cr-outcome${shield ? " cr-blue" : ""}">
      ${icon(shield ? "shield-halved" : counter ? "reply" : "sword")}<b title="${esc(name)}">${esc(name)}</b><small>${esc(label)}</small>
      <strong>${esc(amount)}</strong></div>`).join("");
  const take = type === "block" ? "clash-btn-apply-damage" : "clash-btn-settle";
  // 公共消息只创建一次，在各客户端渲染时按查看者身份显示重掷。
  const actions = (noTake ? "" : button(take, "check", "结算结果"))
    + (type === "block" ? "" : button("clash-btn-redo", "rotate-left", "重掷"));
  return card(type, title, direct ? "sword" : "duel", noTake ? "已判定" : "待结算",
    main + (summary ? `<div class="cr-outcomes">${summary}</div>` : "")
    + (noDamage ? `<div class="cr-note cr-good">${esc(noDamage)}</div>` : "")
    + (actions ? `<div class="cr-actions">${actions}</div>` : "")
    + inspection(data), noTake ? "good" : "wait");
}

// damage 已扣除护盾。用结算当时记录的吸收值还原原始伤害，不能从血量差反推。
export function takeReport({ actor, oldHp, newHp, maxHp, shield = 0, triggers, hits, title = "承受结算" }) {
  const loss = oldHp - newHp;
  const pct = hp => Math.min(100, Math.max(0, hp / Math.max(1, maxHp) * 100)).toFixed(2);
  const ticks = (actor?.system?.chaosThresholds ?? []).map(t =>
    `<i class="${t.triggered ? "cr-spent" : ""}" style="left:${Math.max(0, Math.min(100, Number(t.percent) || 0))}%"></i>`).join("");
  const life = `<div class="cr-life">${person(actor)}
    <span>体力 <b>${loss > 0 ? "−" : loss < 0 ? "+" : ""}${Math.abs(loss)}</b></span></div>
    <div class="cr-hp"><span>${oldHp}${shield ? `<span class="cr-blue">${icon("shield-halved")}+${shield}</span>` : ""}</span>
      <span class="cr-arrow"></span><b>${newHp} <small>/ ${maxHp}</small></b></div>
    <div class="cr-bar" title="斜纹为实际损失，刻度为混乱阈值">
      <span style="width:${pct(oldHp)}%"></span><b style="width:${pct(newHp)}%"></b>${ticks}</div>`;
  const sums = { 主伤: 0, 追加: 0, 破裂: 0, 流血: 0, 沉沦: 0, 护盾: 0 };
  const sources = new Set();
  const calc = [];
  for (const hit of hits) {
    const { damage = 0, absorbed = 0, ruptureDmg = 0, sinkingGloomDmg = 0, bleed = 0 } = hit;
    sums[hit.extra ? "追加" : "主伤"] += damage + absorbed;
    sums.破裂 += ruptureDmg;
    sums.流血 += bleed;
    sums.沉沦 += sinkingGloomDmg;
    sums.护盾 += absorbed;
    if (hit.source) sources.add(hit.source);
    calc.push(...(hit.calcNotes ?? []));
  }
  const total = sums.主伤 + sums.追加 + sums.破裂 + sums.流血 + sums.沉沦 - sums.护盾;
  const raw = Object.entries(sums).filter(([, value]) => value).map(([key, n]) => {
    const marker = key === "护盾" ? icon("shield-halved")
      : key === "破裂" ? picture("systems/limbusCompany_FVTT/assets/icons/Buff_icon/破裂.webp", "cat") : "";
    return `<span class="${key === "护盾" ? "cr-blue" : ""}">${marker}${key}
      <b>${key === "主伤" ? "" : key === "护盾" ? "−" : "+"}${n}</b></span>`;
  }).join("");
  const details = (sources.size ? entry("伤害来源", [...sources].join("、")) : "")
    + triggers.map(({ k, v }) => entry(k === "承受" ? "主伤" : k, v)).join("") + notes(calc)
    + entry("体力变化", `${oldHp} → ${newHp}${total !== loss ? "（实际变化 " + (newHp - oldHp) + "）" : ""}`);
  return card("take", title, "heart-crack", newHp <= 0 ? "体力归零" : "已结算",
    life + (raw ? `<div class="cr-raw">${raw}</div>` : "") + fold("伤害明细", `合计 ${total} 点`, details),
    newHp <= 0 ? "down" : "good");
}

function togglePanel(button) {
  const tabs = button.parentElement;
  const panels = tabs.parentElement.querySelectorAll(".cr-panel");
  const expand = button.getAttribute("aria-expanded") !== "true";
  Array.from(tabs.children).forEach((node, i) => {
    const active = expand && node === button;
    node.setAttribute("aria-expanded", String(active));
    panels[i]?.classList.toggle("cr-open", active);
  });
}

function status(report, text, state) {
  const tag = report.querySelector(".cr-status");
  tag.textContent = text;
  tag.className = "cr-status cr-" + state;
}

function linkResult(report, ids, settled) {
  status(report, settled ? "已结算" : "已回应", "good");
  const actions = report.querySelector(".cr-actions");
  if (!actions) return;
  const view = document.createElement("button");
  view.type = "button";
  view.className = "cr-view";
  view.textContent = settled ? "✓ 已结算 · 查看结果" : "查看判定";
  actions.replaceChildren(view);
  // 只跳到当前用户可见的原消息，不复制聊天 HTML 或再执行一次结算。
  view.addEventListener("click", () => {
    const list = report.closest(".chat-message")?.parentElement ?? document;
    const matches = [...list.querySelectorAll(".chat-message")].filter(node =>
      ids.includes(node.dataset.messageId ?? node.dataset.entryId ?? node.dataset.documentId) && node.querySelector(".lc-report"));
    if (!matches.length) {
      ui.notifications.info("关联战报未在这个聊天窗口中加载，或已被删除。");
      return;
    }
    matches[0].scrollIntoView({ block: "center" });
    for (const node of matches) node.animate?.([{ filter: "brightness(1.7)" }, { filter: "none" }], 900);
  });
}

const running = new Set();
const completed = new WeakMap();

export function bindClashReport(message, root, onClick) {
  const report = root.querySelector?.(".limbus-clash-card.lc-report");
  if (!report || !report.querySelector(".cr-cap")) return null; // 历史卡片继续使用原来的事件入口。
  onClick(".lc-report .cr-tabs button", event => togglePanel(event.currentTarget));
  const flags = message.flags?.limbusCompany_FVTT ?? {};
  const ids = flags.receiptIds ?? completed.get(message);
  if (ids) linkResult(report, ids, true);
  else if (flags.resultId) linkResult(report, [flags.resultId], false);
  else if (flags.type === "clash-initiate") {
    const target = flags.targetActorId ? game.actors.get(flags.targetActorId) : null;
    const targetNode = report.querySelector(".cr-target");
    if (flags.coveredForId && target && targetNode) targetNode.innerHTML = person(target);
    const actorId = game.user.character?.id;
    if (!game.user.isGM && actorId && report.querySelector(".cr-actions") && (actorId === flags.attackerId ||
        (flags.targetActorId && flags.targetActorId !== actorId))) {
      status(report, "不可回应", "locked");
      report.querySelector(".cr-actions").textContent = flags.targetActorId
        ? `仅${target?.name || "指定目标"}可${flags.noClash ? "承受" : "对抗或承受"}` : "等待其他角色回应";
    }
  }
  report.classList.toggle("cr-gm", !!game.user.isGM);
  return report;
}

// chatClicks 负责单个按钮。两个聊天窗口或重绘后的按钮可能指向同一条消息。
export async function settleReport(report, message, action, save) {
  if (!report) return action(() => {});
  if (running.has(message.id) || completed.has(message) || message.flags?.limbusCompany_FVTT?.receiptIds) return;
  running.add(message.id);
  report.classList.add("cr-busy");
  // 伤害记账后立即关联战报，后续反应、追击或扩散失败不应重新开放扣血按钮。
  const record = async takes => {
    if (!takes?.size) return;
    const ids = [...takes.values()].map(rec => rec.receiptId).filter(Boolean);
    completed.set(message, ids);
    linkResult(report, ids, true);
    try {
      await save(ids);
    } catch (error) {
      console.warn("承受已结算，无法保存战报关联", error);
      ui.notifications.warn("伤害已结算，聊天卡状态未同步，请勿重复结算。");
    }
  };
  try {
    await action(record);
  } finally {
    running.delete(message.id);
    report.classList.remove("cr-busy");
  }
}
