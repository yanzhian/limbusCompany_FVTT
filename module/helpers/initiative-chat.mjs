// 先攻只在聊天栏里合并显示。原消息仍归各自的发送者所有，掷骰与战斗排序交给 Foundry。
const SYSTEM = "limbusCompany_FVTT";
const WINDOW_MS = 30_000;
const TAG = "lc-initiative-group";

function publicInitiative(message) {
  return (message.flags?.core?.initiativeRoll === true || message.flags?.[SYSTEM]?.speedInitiative)
    && !message.blind && !message.whisper?.length;
}

// 把发起时的场景、战斗和回合记在消息上，重登或翻看历史时不读取当前回合。
export function stampInitiative(message) {
  if (!publicInitiative(message)) return;
  const sceneId = message.speaker?.scene;
  // 角色卡写入当前战斗，追踪器可以正在查看另一场。
  const candidates = message.flags?.[SYSTEM]?.speedInitiative ? [game.combat] : [game.combats?.viewed, game.combat];
  const combat = candidates.find(c =>
    c && (!sceneId || !c.scene || (c.scene.id ?? c.scene) === sceneId));
  // 角色卡有时只有 actor，没有 token。只有唯一对应的参战者才能补齐 Token。
  const actor = message.speaker?.actor;
  const matches = actor && !message.speaker.token ? combat?.combatants?.filter(c => c.actorId === actor) : null;
  const token = matches?.length === 1 ? matches[0].tokenId : null;
  const tokenId = message.speaker?.token ?? token;
  const unit = tokenId && combat?.combatants?.find(c => c.tokenId === tokenId);
  const img = !unit?.hidden && unit?.actor?.img;
  message.updateSource({
    [`flags.${SYSTEM}.initiativeContext`]: {
      scene: sceneId ?? combat?.scene?.id ?? combat?.scene ?? game.scenes?.current?.id ?? "",
      combat: combat?.id ?? "", round: combat?.round ?? 0,
      ...(token ? { token } : {}), ...(img ? { img } : {}),
    },
  });
}

export function initiativeEntry(message) {
  if (!publicInitiative(message) || message.visible === false || message.isContentVisible === false) return null;
  const speaker = message.speaker ?? {};
  const flags = message.flags?.[SYSTEM];
  const context = flags?.initiativeContext;
  const token = speaker.token ?? context?.token;
  const speed = flags?.speedInitiative;
  const roll = message.rolls?.[0];
  const at = message.timestamp ?? message._stats?.createdTime;
  const value = speed?.total ?? roll?.total;
  if (!message.id || !Number.isFinite(at) || !Number.isFinite(value)) return null;
  // 追踪器开战前记作 0，开战后记作 1。首轮没有任何触发效果时也应合到同一张榜。
  const round = context?.combat && context.round === 0 ? 1 : context?.round;
  return {
    at, value, round, combat: context?.combat,
    img: context?.img ?? globalThis.game?.actors?.get?.(speaker.actor)?.img,
    scope: JSON.stringify([context?.scene ?? speaker.scene, context?.combat, round]),
    key: token ? "t:" + token : speaker.actor ? "a:" + speaker.actor : "m:" + message.id,
    name: message.alias || speaker.alias || "未知",
    formula: speed?.range ?? roll?.formula ?? "",
  };
}

// 每组从第一条计时，不能通过不断追加把 30 秒窗口滚成整个回合。
export function groupInitiatives(entries) {
  const current = new Map();
  const groups = [];
  for (const e of [...entries].sort((a, b) => a.at - b.at)) {
    let group = current.get(e.scope);
    if (!group || e.at - group[0].at > WINDOW_MS) {
      group = [];
      current.set(e.scope, group);
      groups.push(group);
    }
    group.push(e);
  }
  // 首轮即使只有一人，也保留与后续回合相同的速度榜。
  return groups.filter(group => group.length > 1 || (group[0].combat && group[0].round === 1));
}

export function speedOrder(group, order = []) {
  // 同一 Token 重掷时保留最后一次。共享角色的两个未链接 Token 各占一行。
  const latest = new Map(group.map(e => [e.key, e]));
  const rank = new Map(order.map((key, i) => [key, i]));
  return [...latest.values()].sort((a, b) => b.value - a.value ||
    (rank.get(a.key) ?? order.length) - (rank.get(b.key) ?? order.length));
}

// 只换算系统默认的单骰加减式。第三方改写的骰式保留原文。
function speedRange(formula) {
  const m = /^1d(\d+)(?:\+(-?\d+)|(-\d+))?$/i.exec(String(formula).replace(/\s+/g, ""));
  if (!m) return formula;
  const mod = Number(m[2] ?? m[3] ?? 0);
  return `${1+mod}–${Number(m[1])+mod}`;
}

const escape = value => String(value).replaceAll("&","&amp;").replaceAll("<","&lt;")
  .replaceAll(">","&gt;").replaceAll('"',"&quot;");

function leaderboard(rows, round) {
  const label = round > 0 ? `<span class="lc-speed-round">第 ${Number(round)} 回合</span>` : "";
  const lines = rows.map(({ name, img, formula = "", value }, i) => {
    const avatar = img ? `<img src="${escape(img)}" alt="">` : `<span class="lc-speed-face">${escape(Array.from(name)[0] || "?")}</span>`;
    return `<div class="lc-speed-row">
      <span class="lc-speed-rank">${i+1}</span>${avatar}
      <b title="${escape(name)}">${escape(name)}</b>
      <span class="lc-speed-range" title="${escape(formula)}">${escape(speedRange(formula))}</span>
      <strong>${escape(value)}</strong>
    </div>`;
  }).join("");
  return `<div class="lc-speed-heading"><b>先攻速度</b>
    <span>${rows.length ? rows.length + " 人" : "等待先攻"}</span>${label}</div>${lines}`;
}

// 首回合只在各客户端并入可见的公开骰，绝不把 GM 看到的私骰或隐藏参战者写入公共报告。
export function initiativeReport(round, rows, endFold = "", startFold = "") {
  const details = endFold || startFold ? `<div class="lc-speed-effects">${endFold}${startFold}</div>` : "";
  return `<div class="lc-speed-card"><div class="lc-speed-board">${leaderboard(rows, round)}</div>${details}</div>`;
}

export function openingContext(combat) {
  return {
    combat: combat.id, scene: combat.scene?.id ?? combat.scene ?? game.scenes?.current?.id ?? "",
    order: (combat.turns ?? []).filter(c => !c.hidden).map(c => c.tokenId ? "t:" + c.tokenId : "a:" + c.actorId),
  };
}

function openingEntry(message) {
  const opening = message?.flags?.[SYSTEM]?.initiativeOpening;
  if (!opening?.combat || message.author?.isGM === false || message.blind || message.whisper?.length ||
      message.visible === false || message.isContentVisible === false) return null;
  return {
    combat: opening.combat, scene: opening.scene,
    order: Array.isArray(opening.order) ? opening.order : [],
    at: message.timestamp ?? message._stats?.createdTime,
  };
}

// 按第一颗骰的时间分组，回合效果本身不另起或延长 30 秒窗口。
export function linkOpeningReports(entries, openings) {
  const links = new Map(openings.map(o => [JSON.stringify([o.scene, o.combat, 1]), o]));
  const groups = groupInitiatives(entries);
  const attached = new Map();
  for (const group of groups) {
    const opening = links.get(group[0].scope);
    if (!opening) continue;
    // 多批骰时，取开战前最后一批或开战后第一批，后续重掷独立显示。
    if (!attached.has(opening) || group[0].at <= opening.at) attached.set(opening, group);
  }
  const used = new Set(attached.values());
  return { attached, groups: groups.filter(group => !used.has(group)) };
}

const pending = new WeakSet();
function schedule(list) {
  if (!list || pending.has(list)) return;
  pending.add(list);
  queueMicrotask(() => {
    pending.delete(list);
    if (list.isConnected) refresh(list);
  });
}

function refresh(list) {
  const nodes = list.querySelectorAll(`:scope > .chat-message > ${TAG}`);
  const entries = [], openings = [];
  const members = new Set();
  for (const node of nodes) {
    const root = node.parentElement;
    const hidden = root.hidden || root.style.display === "none";
    if (node.opening) {
      if (!hidden && root.querySelector(".lc-speed-board")) openings.push({ ...node.opening, node });
      continue;
    }
    if (!node.entry) continue;
    // Dice So Nice 可能只隐藏骰子部分。等动画结束再显示整条消息，避免闪出空白标题。
    if (hidden || node.dice?.hidden || node.dice?.style.display === "none") {
      members.add(node);
      continue;
    }
    entries.push({ ...node.entry, node });
  }
  const { attached, groups } = linkOpeningReports(entries, openings);
  for (const opening of openings) {
    const group = attached.get(opening) ?? [];
    opening.node.show(group, 1);
    for (const e of group) members.add(e.node);
  }
  const hosts = new Set();
  for (const group of groups) {
    const host = group.at(-1).node;
    hosts.add(host);
    for (const e of group) if (e.node !== host) members.add(e.node);
    host.show(group, group[0].combat ? group[0].round : 0);
  }
  for (const node of nodes) {
    if (node.opening || hosts.has(node)) continue;
    node.group = null;
    if (members.has(node)) node.dataset.mode = "member";
    else delete node.dataset.mode;
    if (node.firstChild) node.replaceChildren();
  }
}

// 渲染钩子执行时消息尚未插入列表。用元素生命周期处理插入、回看、重绘和删除，
// 主聊天栏与弹出窗口分别分组，无需监听整个页面或修改、删除任何聊天文档。
function registerGroup() {
  if (customElements.get(TAG)) return;
  customElements.define(TAG, class extends HTMLElement {
    connectedCallback() {
      const root = this.parentElement;
      if (!root?.matches(".chat-message")) return;
      // 弹出聊天窗口可能会克隆节点，克隆的节点没有内存中的 entry。
      if (!this.entry && !this.opening) {
        const message = game.messages?.get(root.dataset.messageId);
        if (message) {
          this.entry = initiativeEntry(message);
          this.opening = openingEntry(message);
        }
      }
      this.list = root.parentElement;
      this.dice = root.querySelector(".dice-roll");
      this.observer = new MutationObserver(() => schedule(this.list));
      const options = { attributes: true, attributeFilter: ["style", "hidden"] };
      this.observer.observe(root, options);
      if (this.dice) this.observer.observe(this.dice, options);
      schedule(this.list);
    }

    disconnectedCallback() {
      this.observer?.disconnect();
      schedule(this.list);
      this.list = this.group = this.dice = this.observer = null;
    }

    show(group, round) {
      if (this.group?.length === group.length && group.every((e, i) => this.group[i].node === e.node)) return;
      this.group = group;
      const rows = speedOrder(group, this.opening?.order);
      if (this.opening) {
        // 只更新排行榜，不替换已经绑定点击或已展开的效果明细。
        const board = this.parentElement.querySelector(".lc-speed-board");
        if (board) board.innerHTML = leaderboard(rows, round);
      } else {
        this.dataset.mode = "summary";
        this.innerHTML = initiativeReport(round, rows);
      }
    }
  });
}

export function renderInitiative(message, root) {
  // 普通掷骰可能使用完全相同的公式，只按核心标记识别先攻。
  const speed = message.flags?.core?.initiativeRoll === true && message.isContentVisible !== false;
  root?.classList?.toggle("lc-speed-roll", speed);
  if (!root?.matches?.(".chat-message")) return;
  root.querySelector(`:scope > ${TAG}`)?.remove();
  const entry = initiativeEntry(message);
  const opening = openingEntry(message);
  if (!entry && !opening) return;
  registerGroup();
  const marker = document.createElement(TAG);
  marker.entry = entry;
  marker.opening = opening;
  root.append(marker);
}
