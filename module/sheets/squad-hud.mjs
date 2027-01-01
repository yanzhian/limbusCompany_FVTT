import { memberActions, positionActions } from "./squad-actions.mjs";
import { OfflineTrade } from "./trade-preview.mjs";
import { squadRoster, canShowStats, memberState, droppedActorId } from "../helpers/squad-roster.mjs";
import { squadFlow } from "../helpers/squad-vitals.mjs";
import { SquadTransition } from "../helpers/squad-motion.mjs";
import { attachReadySparkle, clearReadySparkles, readySkillIds } from "../helpers/ready-sparkle.mjs";
import { element, paintMember, statusIcon } from "./squad-view.mjs";

const SYSTEM = "limbusCompany_FVTT";
const key = (n) => "squadTeam" + n;
const saved = (n) => game.settings.get(SYSTEM, key(n)) ?? [];
const users = () => game.users.contents ?? Array.from(game.users.values());
const clamp = (n, max) => Math.max(8, Math.min(max, n));

export class SquadHUD {
  static instance = null;

  static init() {
    for (const team of [1, 2]) {
      game.settings.register(SYSTEM, key(team), {
        scope: "world",
        config: false,
        type: Array,
        default: [],
        onChange: () => this.instance?.schedule(),
      });
    }
    game.settings.register(SYSTEM, "squadHUD", {
      name: "队伍与玩家列表",
      hint: "在左下角显示在线角色，按 Z 展开或收起。关闭后使用原生玩家列表。",
      scope: "client",
      config: true,
      type: Boolean,
      default: true,
      requiresReload: true,
    });
    for (const [setting, name, value, range] of [
      ["squadScale", "队伍栏缩放（%）", 100, { min: 70, max: 140, step: 5 }],
      ["squadPitch", "队伍栏每行高度", 76, { min: 70, max: 94, step: 1 }],
      ["squadNames", "队伍栏显示玩家名", true],
      ["squadBuffs", "队伍栏显示状态图标", true],
    ]) {
      game.settings.register(SYSTEM, setting, {
        name,
        scope: "client",
        config: true,
        type: range ? Number : Boolean,
        default: value,
        ...(range ? { range } : {}),
        onChange: () => this.instance?.layout(),
      });
    }
  }

  static async ready() {
    if (this.instance || !game.settings.get(SYSTEM, "squadHUD")) return;
    const hud = new SquadHUD();
    this.instance = hud;
    try {
      await hud.mount();
    } catch (error) {
      hud.destroy();
      console.error("Limbus | 队伍栏加载失败", error);
      ui.notifications?.warn("队伍栏加载失败，已保留原生玩家列表。");
    }
  }

  static toggle(team) {
    this.instance?.toggle(team);
  }
  static onActorUpdate(actor) {
    const hud = this.instance;
    if (hud?.tracked.has(actor.id)) hud.schedule();
  }

  tracked = new Set();
  opened = { 1: true, 2: false };
  transitions = { 1: new SquadTransition(), 2: new SquadTransition() };
  events = new AbortController();
  hooks = [];
  panel = "";
  order = [];
  q = (id) => this.root.getElementById(id);
  box = (team) => this.q(team === 1 ? "roster" : "squad-two");
  list = (team) => this.q(team === 1 ? "members" : "others");

  async mount() {
    const render = foundry.applications?.handlebars?.renderTemplate ?? globalThis.renderTemplate;
    const html = await render("systems/" + SYSTEM + "/templates/squad-hud.hbs", { isGM: game.user.isGM });
    this.host = element("div");
    this.host.id = "lc-squad-hud";
    this.host.style.display = "none";
    this.root = this.host.attachShadow({ mode: "open" });
    this.root.innerHTML = html;
    const link = element("link");
    link.rel = "stylesheet";
    link.href = "systems/" + SYSTEM + "/styles/squad-hud.css?v=" + game.system.version;
    await new Promise((resolve, reject) => {
      link.onload = resolve;
      link.onerror = reject;
      this.root.prepend(link);
      document.body.append(this.host);
    });
    this.flow = squadFlow(this.root);
    this.bind();
    this.host.style.display = "";
    this.refresh();
  }

  bind() {
    for (const name of [
      "renderPlayerList",
      "renderPlayers",
      "renderSceneControls",
      "userConnected",
      "updateUser",
      "createUser",
      "deleteUser",
      "deleteActor",
      "createActor",
      "canvasReady",
      "canvasTearDown",
    ]) {
      this.hooks.push([name, Hooks.on(name, () => this.schedule())]);
    }
    const q = this.q;
    q("collapse").onclick = () => this.toggle(1);
    q("close-two").onclick = () => this.toggle(2);
    q("show-users").onclick = () => this.showPanel("players");
    if (q("manage")) q("manage").onclick = () => this.showPanel("manage");
    q("close-detail").onclick = () => this.showPanel("");
    this.actions = memberActions(() => this.useAction("sheet"), () => this.useAction("trade"));
    this.root.append(this.actions);
    q("roster").onscroll = () => {
      this.syncVisible();
      if (this.panel === "actions") this.positionPanel();
    };
    q("more").onclick = () => {
      const list = q("roster");
      list.scrollTop = list.scrollTop > this.pitch / 2 ? 0 : list.scrollHeight;
    };
    for (const team of [1, 2]) {
      this.list(team).onclick = (e) => {
        const row = e.target.closest(".member");
        if (!row) return;
        const face = team === 1 && (e.detail === 0 || e.target.closest(".portrait,.dial"));
        this.showPanel(face ? "actions" : "actor", row);
      };
    }
    if (game.user.isGM) this.bindGM();
    const opts = { signal: this.events.signal, capture: true };
    window.addEventListener("resize", () => this.layout(), opts);
    document.addEventListener(
      "keydown",
      (e) => {
        if (this.panel && e.key === "Escape") {
          this.showPanel("");
          e.stopPropagation();
        }
      },
      opts,
    );
    document.addEventListener(
      "pointerdown",
      (e) => {
        const path = e.composedPath();
        if (
          this.panel &&
          !path.includes(this.host) &&
          !path.includes(this.native) &&
          !e.target.closest?.("#context-menu")
        )
          this.showPanel("");
      },
      opts,
    );
    this.observer = new ResizeObserver(() => this.layout());
    // 底部 HUD 由选中 Token 决定是否挂载，且高度随战斗变化。
    this.mutations = new MutationObserver((records) => {
      if (records.some((r) => [...r.addedNodes, ...r.removedNodes].some((n) => n.id === "lc-bottom-hud")))
        this.layout();
    });
    this.mutations.observe(document.body, { childList: true });
  }

  schedule() {
    if (!this.flow || this.pending) return;
    this.pending = requestAnimationFrame(() => {
      this.pending = null;
      this.refresh();
    });
  }

  refresh() {
    const all = users();
    const first = squadRoster({
      users: all,
      actors: game.actors,
      viewer: game.user,
      saved: saved(1),
      previous: this.order,
    });
    this.order = first.map((e) => e.actor.id);
    const second = game.user.isGM
      ? [...new Set(saved(2))]
          .map((id) => game.actors.get(id))
          .filter((actor) => canShowStats(actor, game.user))
          .map((actor) => ({ actor }))
      : [];
    this.tracked = new Set([
      ...this.order,
      ...second.map((e) => e.actor.id),
      ...all.map((u) => u.character?.id ?? u.character),
    ]);
    this.q("online").textContent = all.filter((u) => u.active).length + "/" + all.length;
    this.syncNative();
    const additions = [this.updateRows(1, first), this.updateRows(2, second)];
    this.layout();
    for (const team of [1, 2]) {
      if (!this.opened[team]) continue;
      const added = additions[team - 1].filter((row) => !row.classList.contains("outside"));
      if (added.length) this.animate(team, added, true);
    }
    this.renderPanel();
  }

  updateRows(team, entries) {
    const list = this.list(team);
    const existing = new Map([...list.querySelectorAll(".member")].map((r) => [r.dataset.actorId, r]));
    const added = [];
    list.querySelector(".empty")?.remove();
    for (const [index, entry] of entries.entries()) {
      const state = memberState(entry);
      const row = existing.get(state.id) ?? this.q("member-template").content.firstElementChild.cloneNode(true);
      if (!existing.has(state.id)) added.push(row);
      existing.delete(state.id);
      const ready = readySkillIds(entry.actor).size > 0;
      const signature = JSON.stringify([state, ready]);
      if (row.signature !== signature) {
        paintMember(row, this.q("member-template"), state);
        row.signature = signature;
        row.state = state;
        row.ready = ready;
      }
      if (list.children[index] !== row) list.insertBefore(row, list.children[index] ?? null);
    }
    for (const row of existing.values()) row.remove();
    if (!entries.length)
      list.append(element("div", "empty", team === 1 ? "队伍 1 暂无可见的在线角色" : "拖入角色或 Token 加入队伍 2"));
    return added;
  }

  animate(team, rows, opening, complete) {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    return this.transitions[team].play(rows, opening, complete, reduced);
  }

  toggle(team) {
    if (!this.flow || (team === 2 && !game.user.isGM)) return;
    const box = this.box(team);
    const opening = (this.opened[team] = !this.opened[team]);
    this.transitions[team].cancel();
    if (team === 1) {
      this.q("collapse").setAttribute("aria-expanded", opening);
      this.q("collapse").title = (opening ? "收起" : "展开") + "队伍 1 (Z)";
    }
    if (!opening && box.contains(this.anchor)) this.showPanel("");
    box.classList.toggle("leaving", !opening);
    if (opening) {
      box.hidden = false;
      this.layout();
      if (team === 1) {
        box.scrollTop = box.scrollHeight;
        this.syncVisible();
      }
    }
    const rows = this.list(team).querySelectorAll(".member:not(.outside)");
    this.animate(team, rows, opening, () => {
      if (!this.opened[team]) box.hidden = true;
      this.layout();
    });
  }

  layout() {
    const q = this.q,
      dock = q("players"),
      list = q("roster");
    const atBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 2;
    const get = (key) => game.settings.get(SYSTEM, key);
    const width = 324;
    const pitch = (this.pitch = get("squadPitch") || 76);
    const scale = Math.min((get("squadScale") || 100) / 100, (innerWidth - 12) / width);
    dock.style.setProperty("--pitch", pitch + "px");
    for (const area of [dock, this.box(2)]) {
      area.classList.toggle("no-names", get("squadNames") === false);
      area.classList.toggle("no-buffs", get("squadBuffs") === false);
    }
    const base = document.getElementById("lc-bottom-hud")?.shadowRoot?.getElementById("base");
    const hotbar = document.getElementById("hotbar");
    if (this.base !== base || this.hotbar !== hotbar) {
      this.observer.disconnect();
      this.base = base;
      this.hotbar = hotbar;
      if (base) this.observer.observe(base);
      if (hotbar) this.observer.observe(hotbar);
    }
    let bottom = 6;
    for (const bar of [base, hotbar]) {
      const rect = bar?.getBoundingClientRect();
      if (rect?.height && rect.top > innerHeight / 2 && rect.left < 6 + width * scale)
        bottom = Math.max(bottom, innerHeight - rect.top + 7);
    }
    dock.style.setProperty("--dock", bottom + "px");
    dock.style.setProperty("--zoom", scale);
    // 左栏的容器可能占满整屏高度。仅为实际显示的场景工具预留纵向空间。
    let top = 12;
    for (const tool of document.querySelectorAll("#scene-controls button, #controls .scene-control, #controls .control-tool")) {
      const rect = tool.getBoundingClientRect();
      if (rect.height && rect.right > 0 && rect.left < 6 + width * scale) top = Math.max(top, rect.bottom + 6);
    }
    const room = (innerHeight - bottom - top) / scale - 62;
    const count = Math.max(1, Math.floor((this.order.length * pitch > room ? room - 30 : room) / pitch));
    dock.style.setProperty("--room", count * pitch + 17 + "px");
    this.host.style.setProperty("--secondary-zoom", Math.max(0.5, (innerWidth - 70) / 315));
    if (atBottom) list.scrollTop = list.scrollHeight;
    const second = this.box(2);
    if (!second.hidden) {
      second.style.top = clamp(second.offsetTop, innerHeight - second.offsetHeight - 10) + "px";
      if (second.style.left)
        second.style.left = clamp(second.offsetLeft, innerWidth - second.offsetWidth - 10) + "px";
    }
    this.syncVisible();
    this.positionPanel();
  }

  syncVisible() {
    const list = this.q("roster");
    const end = list.scrollHeight - list.clientHeight;
    list.classList.toggle("overflow", end > 1);
    const top = list.scrollTop + 10,
      bottom = list.scrollTop + list.clientHeight - 7;
    for (const row of this.list(1).querySelectorAll(".member")) {
      const outside = row.offsetTop + row.offsetHeight <= top || row.offsetTop >= bottom;
      row.classList.toggle("outside", end > 1 && outside);
    }
    const more = this.q("more"),
      above = Math.round(list.scrollTop / this.pitch);
    more.hidden = list.hidden || end < 2;
    more.textContent = above ? "▲　上方还有 " + above + " 人" : "▼　回到队尾";
    for (const row of this.root.querySelectorAll(".member")) {
      if (!row.ready) continue;
      if (row.closest("[hidden],.outside")) clearReadySparkles(row);
      else attachReadySparkle(row.querySelector(".squad-avatar"));
    }
    this.flow.refresh();
  }

  // 保留核心持有的节点、玩家右键菜单、延迟与 FPS。核心重绘时只更新折叠状态。
  releaseNative() {
    if (!this.native) return;
    this.native.classList.remove("lc-native-players", "lc-players-folded");
    for (const name of ["--lc-players-left", "--lc-players-bottom"]) this.native.style.removeProperty(name);
    this.native = null;
  }

  syncNative() {
    const app = document.getElementById("players") ?? ui.players?.element;
    const native = app instanceof HTMLElement ? app : app?.[0];
    if (native !== this.native) {
      this.releaseNative();
      if (native instanceof HTMLElement && native.isConnected && native !== document.body) {
        this.native = native;
        native.classList.add("lc-native-players");
      }
    }
    this.native?.classList.toggle("lc-players-folded", this.panel !== "players");
  }

  showPanel(name, anchor = null) {
    const same = name === this.panel && anchor === this.anchor;
    this.anchor?.setAttribute("aria-pressed", false);
    this.panel = same ? "" : name;
    this.anchor = same ? null : anchor;
    this.anchor?.setAttribute("aria-pressed", true);
    this.q("show-users").setAttribute("aria-expanded", this.panel === "players");
    this.q("manage")?.setAttribute("aria-expanded", this.panel === "manage");
    this.syncNative();
    this.renderPanel();
  }

  useAction(kind) {
    const actor = game.actors.get(this.anchor?.dataset.actorId);
    this.showPanel("");
    if (!canShowStats(actor, game.user)) return;
    if (kind === "sheet") return actor.sheet.render(true);
    const self = game.user.character;
    if (self?.id === actor.id) return;
    const profile = (a) => ({
      id: a?.id ?? "local", name: a?.name ?? game.user.name,
      stats: {
        hp: Number(a?.system?.hp?.value) || 0, max: Number(a?.system?.hp?.max) || 0,
        san: a?.hasSanity === false ? null : Number(a?.system?.sanity?.value) || 0,
        level: Number(a?.system?.level) || 1, xp: Number(a?.system?.xp?.value) || 0,
        next: Number(a?.system?.xp?.next) || 0, origin: a?.system?.background?.name || "离线交易 · 模拟背包",
      },
      face() {
        const img = element("img");
        img.alt = "";
        img.src = a?.img || game.user.avatar || "icons/svg/mystery-man.svg";
        return img;
      },
    });
    this.trade ??= new OfflineTrade(this.root);
    this.trade.open(profile(self), profile(actor));
  }

  positionPanel() {
    if (this.panel === "actions") {
      if (!this.anchor?.isConnected || this.anchor.classList.contains("outside")) return this.showPanel("");
      return positionActions(this.actions, this.anchor);
    }
    const native = this.panel === "players" && this.native;
    const panel = native || this.q("detail");
    if (!this.panel || panel.hidden) return;
    const dock = this.q("players").getBoundingClientRect();
    const fits = dock.right + (native ? 340 : panel.offsetWidth) + 24 <= innerWidth;
    const left = fits ? dock.right + 12 : 10;
    const bottom = fits
      ? innerHeight - dock.bottom
      : innerHeight - this.q("collapse").getBoundingClientRect().top + 12;
    if (native) {
      panel.style.setProperty("--lc-players-left", left + "px");
      panel.style.setProperty("--lc-players-bottom", bottom + "px");
    } else {
      panel.style.left = left + "px";
      panel.style.bottom = bottom + "px";
      panel.style.maxHeight = Math.max(80, innerHeight - bottom - 10) + "px";
    }
  }

  renderPanel() {
    const panel = this.q("detail"),
      info = this.q("info"),
      title = this.q("caption");
    this.actions.hidden = this.panel !== "actions";
    if (!this.actions.hidden) {
      const actor = game.actors.get(this.anchor?.dataset.actorId);
      if (!canShowStats(actor, game.user)) return this.showPanel("");
      this.actions.lastElementChild.disabled = game.user.character?.id === actor.id;
    }
    panel.hidden = !this.panel || this.panel === "actions" || !!(this.panel === "players" && this.native);
    if (panel.hidden) return this.positionPanel();
    const savedScroll = info.parentNode.scrollTop;
    info.replaceChildren();
    const action = (label, fn, style = "reset") => {
      const button = element("button", style, label);
      button.onclick = fn;
      return button;
    };
    const line = (label, suffix) => {
      const el = element("div", "line");
      el.append(element("span", "label", label), suffix);
      return el;
    };
    if (this.panel === "actor") {
      if (!this.anchor?.isConnected) return this.showPanel("");
      const state = this.anchor.state;
      const actor = game.actors.get(state.id);
      if (!canShowStats(actor, game.user)) return this.showPanel("");
      title.textContent = state.name;
      if (state.user) info.append(element("div", "footnote", state.user));
      info.append(line("体力", state.hp + " / " + state.max));
      if (state.san != null) info.append(line("理智", String(state.san)));
      info.append(line("行动值", String(state.ap)));
      for (const buff of state.buffs) {
        const text = [buff.intensity && buff.intensity + " 级", buff.stacks && buff.stacks + " 层"]
          .filter(Boolean)
          .join("　");
        const row = line(buff.label, element("small", "", text));
        row.prepend(statusIcon(buff));
        info.append(row);
      }
      info.append(
        action("打开角色卡", () => {
          if (canShowStats(actor, game.user)) actor.sheet.render(true);
          this.showPanel("");
        }),
      );
    } else if (this.panel === "manage" && game.user.isGM) {
      title.textContent = "GM 编队";
      info.append(element("p", "footnote", "拖入角色或 Token 编辑编队。上线显示不改变战斗与战利品分组。"));
      for (const team of [1, 2]) {
        const group = element("div", "team");
        group.dataset.team = team;
        group.append(element("strong", "", "队伍 " + team + "　·　" + saved(team).length + " 人"));
        for (const id of saved(team)) {
          const actor = game.actors.get(id);
          group.append(
            line(
              actor?.name ?? "已删除角色",
              action("移除", () => this.edit(team, id, false), "remove"),
            ),
          );
        }
        info.append(group);
      }
      info.append(action("切换队伍 2（X）", () => this.toggle(2)));
    } else if (this.panel === "players") {
      // 核心名单尚未挂载时仍可查看在线情况。
      title.textContent = "玩家列表";
      for (const user of users()) info.append(line(user.name, element("small", "", user.active ? "在线" : "离线")));
    }
    this.positionPanel();
    panel.scrollTop = savedScroll;
  }

  async edit(team, id, add) {
    if (!game.user.isGM) return;
    const ids = saved(team);
    if (add === ids.includes(id)) return;
    await game.settings.set(SYSTEM, key(team), add ? [...ids, id] : ids.filter((existing) => existing !== id));
    this.schedule();
  }

  bindGM() {
    const panel = this.box(2);
    const header = panel.querySelector("header");
    header.onpointerdown = (event) => {
      if (event.button !== 0 || event.target.closest("button")) return;
      header.setPointerCapture(event.pointerId);
      const x = event.clientX - panel.offsetLeft,
        y = event.clientY - panel.offsetTop;
      header.onpointermove = (e) => {
        panel.style.left = clamp(e.clientX - x, innerWidth - panel.offsetWidth - 10) + "px";
        panel.style.top = clamp(e.clientY - y, innerHeight - panel.offsetHeight - 10) + "px";
      };
    };
    header.onlostpointercapture = () => {
      header.onpointermove = null;
    };
    const target = (e) => e.target.closest("[data-team],#players,#squad-two");
    this.root.addEventListener("dragover", (e) => {
      if (!target(e)) return;
      e.preventDefault();
      e.stopPropagation();
      target(e).classList.add("dropping");
    });
    this.root.addEventListener("dragleave", (e) => {
      if (!target(e)?.contains(e.relatedTarget)) target(e)?.classList.remove("dropping");
    });
    this.root.addEventListener("drop", (e) => {
      const area = target(e);
      if (!area) return;
      e.preventDefault();
      e.stopPropagation();
      area.classList.remove("dropping");
      let data;
      try {
        data = JSON.parse(e.dataTransfer.getData("text/plain"));
      } catch {
        return;
      }
      const id = droppedActorId(data, globalThis.canvas);
      if (!id || game.actors.get(id)?.type !== "character") {
        ui.notifications.warn("只能将当前世界的玩家角色加入小队。");
        return;
      }
      const team = Number(area.dataset.team) || (area === panel ? 2 : 1);
      this.edit(team, id, true);
    });
  }

  destroy() {
    if (this.trade?.dialog.open) this.trade.close();
    this.events.abort();
    for (const [hook, id] of this.hooks) Hooks.off(hook, id);
    this.observer?.disconnect();
    this.mutations?.disconnect();
    cancelAnimationFrame(this.pending);
    for (const transition of Object.values(this.transitions)) transition.cancel();
    this.flow?.stop();
    this.releaseNative();
    this.host?.remove();
    if (SquadHUD.instance === this) SquadHUD.instance = null;
  }
}
