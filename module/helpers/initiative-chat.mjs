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
  message.updateSource({
    [`flags.${SYSTEM}.initiativeContext`]: {
      scene: sceneId ?? combat?.scene?.id ?? combat?.scene ?? game.scenes?.current?.id ?? "",
      combat: combat?.id ?? "", round: combat?.round ?? 0,
      ...(token ? { token } : {}),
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
  return {
    at, value,
    scope: JSON.stringify([context?.scene ?? speaker.scene, context?.combat, context?.round]),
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
  return groups.filter(group => group.length > 1);
}

export function speedOrder(group) {
  // 同一 Token 重掷时保留最后一次。共享角色的两个未链接 Token 各占一行。
  const latest = new Map(group.map(e => [e.key, e]));
  return [...latest.values()].sort((a, b) => b.value - a.value);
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
  const entries = [];
  for (const node of nodes) {
    const root = node.parentElement;
    // Dice So Nice 等模组可能等动画结束后才让原骰卡可见。
    if (!node.entry || root.hidden || root.style.display === "none"
      || node.dice?.hidden || node.dice?.style.display === "none") continue;
    entries.push({ ...node.entry, node });
  }
  const grouped = new Set();
  for (const group of groupInitiatives(entries)) {
    const host = group.at(-1).node;
    const open = group.some(e => e.node.dataset.mode === "open");
    for (const {node} of group) {
      grouped.add(node);
      if (node !== host) node.member(open);
    }
    host.show(group, open);
  }
  for (const node of nodes) if (!grouped.has(node)) node.member(true);
}

function cell(tag, text) {
  const el = document.createElement(tag);
  el.textContent = text;
  return el;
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
      if (!this.entry) {
        const message = game.messages?.get(root.dataset.messageId);
        if (message) this.entry = initiativeEntry(message);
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

    member(open) {
      this.group = null;
      if (open) delete this.dataset.mode;
      else this.dataset.mode = "member";
      if (this.firstChild) this.replaceChildren();
    }

    show(group, open) {
      const same = this.group?.length === group.length && group.every((e, i) => this.group[i].node === e.node);
      this.group = group;
      const mode = open ? "open" : "summary";
      if (same && this.dataset.mode === mode) return;
      this.dataset.mode = mode;

      const rows = speedOrder(group);
      const header = cell("button", "");
      header.type = "button";
      header.setAttribute("aria-expanded", String(open));
      header.append(cell("strong", "先攻速度"), cell("span", `${rows.length} 人`),
        cell("span", open ? "合并先攻 ▴" : `原记录 (${group.length}) ▾`));
      header.addEventListener("click", () => {
        for (const e of this.group) if (e.node !== this) e.node.member(!open);
        this.show(this.group, !open);
        this.firstChild.focus({ preventScroll: true });
      });
      this.replaceChildren(header);
      if (open) return;
      for (const row of rows) {
        const line = cell("div", "");
        const name = cell("b", row.name);
        name.title = row.name;
        line.append(name, cell("span", row.formula), cell("strong", row.value));
        this.append(line);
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
  if (!entry) return;
  registerGroup();
  const marker = document.createElement(TAG);
  marker.entry = entry;
  root.append(marker);
}
