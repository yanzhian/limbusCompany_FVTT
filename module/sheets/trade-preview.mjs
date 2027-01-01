import { TradeTable, TRADE_GOODS, TRADE_TYPES, sampleWallet, tradeGrid } from "../helpers/trade-preview.mjs";
import { sanityColors } from "../helpers/sanity.mjs";

const safeText = text => String(text).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;");
const tradeSymbol = kind => {
  const paths = {
    close:"M4 4L20 20M4 20L20 4", swap:"M2 9H21L15 3M22 15H3L9 21",
    locked:"M3 10H21V22H3ZM6 10V7A6 6 0 0 1 18 7V10", open:"M3 10H21V22H3ZM6 10V7A6 6 0 0 1 18 7",
    toggleArt:"M3 11A9 9 0 0 1 19 7L22 10M22 4V10H16M21 13A9 9 0 0 1 5 17L2 14M2 20V14H8",
    menu:"M12 3V4M12 11V12M12 19V20", check:"M3 13L9 19L21 5",
  };
  return `<svg class="tx-icon ${kind}" viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[kind]}"/></svg>`;
};
const statPct = (v, max) => max > 0 ? Math.max(0, Math.min(100, v * 100 / max)) : 0;
const tradeTags = {
  fire:["烙印工坊-晨炎","十字剑","烙印工坊"], pistol:["庄严哀悼","手枪","工坊"],
  blade:["W公司-次元刀","长刀","W公司"], dawn:["黎明事务所-风衣","防具","黎明事务所"],
  coat:["四协会-长袍","防具","四协会"], knife:["四协会-匕首","短剑","四协会"],
  gun:["食指-火铳","火铳","食指"], ear:["金苹果耳环","饰品","工坊"],
};

export class TradeWindow {
  constructor(root, asset = path => "systems/limbusCompany_FVTT/assets/" + path) {
    this.asset = asset;
    this.portrait = true;
    const dialog = this.dialog = document.createElement("dialog");
    dialog.className = "trade-ui";
    dialog.setAttribute("aria-label", "玩家交易");
    root.append(dialog);
    dialog.addEventListener("cancel", e => { e.preventDefault(); this.back(); });
    dialog.onkeydown = e => {
      e.stopPropagation();
      if (e.key === "Enter" && e.target.name === "amount") {
        e.preventDefault();
        this.q('[data-action="save"]').click();
      }
    };
    dialog.onclick = e => {
      const btn = e.target.closest("button");
      if (this.q(".tx-menu") && !btn?.closest(".tx-menu,[data-action=menu]")) this.q(".tx-menu").remove();
      if (e.target.matches(".tx-shade")) return this.dismiss();
      if (!btn || btn.disabled || this.busy) return;
      try { this.action(btn.dataset); }
      catch (error) { this.notice(error.message); }
    };
    dialog.ondblclick = e => {
      const item = e.target.closest('[data-action="select"][draggable=true]');
      if (item) this.offer(item.dataset.id);
    };
    dialog.ondragstart = e => {
      const item = e.target.closest("[draggable=true]");
      if (!item) return e.preventDefault();
      this.drag = item.dataset;
      e.dataTransfer.setData("text/plain", this.item(this.drag.id,this.drag.source).name);
      e.dataTransfer.effectAllowed = "move";
      this.q(this.drag.source === "mine" ? ".tx-bag" : ".tx-mine").classList.add("target");
    };
    dialog.ondragover = e => { if (this.drag && e.target.closest(".target")) e.preventDefault(); };
    dialog.ondragend = () => { this.drag = null; this.q(".target")?.classList.remove("target"); };
    dialog.ondrop = e => {
      e.preventDefault();
      if (!this.drag || !e.target.closest(".target")) return;
      const {id,source} = this.drag;
      dialog.ondragend();
      if (source !== "mine") return this.offer(id);
      if (this.table.stage === "claim") this.take(id);
      else this.change(id, 0);
    };
  }

  q = selector => this.dialog.querySelector(selector);
  name = index => safeText(this.people[index].name);
  icon = name => `<img class="tx-stat" src="${this.asset("icons/Base_icon/" + name + ".webp")}" draggable="false" alt="">`;
  eye = value => `<span class="tx-eyes">${this.icon("眼")}${value}</span>`;
  art = item => `<img class="tx-item" src="${safeText(item.img || this.asset(item.image))}" draggable="false" alt="">`;

  invitation(i, waiting = false) {
    this.dialog.classList.remove("tx-map");
    this.dialog.innerHTML = `<section class="tx-invite">
      <div class="tx-inviter"><span></span><div><b>${this.name(i)}</b>
        <strong>${waiting ? "等待对方接受交易" : "向你发起了交易"}</strong></div></div>
      <div class="tx-buttons">${waiting ? "" : '<button data-action="accept">接受交易</button>'}<button data-action="close">取消</button></div>
    </section>`;
    this.q(".tx-inviter span").append(this.people[i].face());
  }

  back() {
    if (this.q(".tx-shade")) return this.dismiss();
    if (this.q(".tx-menu")) return this.q(".tx-menu").remove();
    this.close();
  }

  notice(text) {
    const el = this.q(".tx-error") || this.q(".tx-note");
    if (el) el.textContent = text;
  }

  action({action,id,source,index,value}) {
    const t = this.table, s = this.side;
    switch (action) {
      case "close": return this.close();
      case "menu": {
        if (this.q(".tx-menu")) return this.q(".tx-menu").remove();
        this.q(".tx-tools").insertAdjacentHTML("beforeend", `<div class="tx-menu">
          <button data-action="help">交易说明</button>
          <button data-action="close">${t.stage === "draft" ? "取消交易" : "返回队伍"}</button></div>`);
        return;
      }
      case "help": return this.popup("交易说明", `<p>${this.live ? "" : "切换顶部名字模拟双方操作。"}双击背包物品、拖入右侧交易栏，或选中后点「放入」。点击已放入的物品可改数量或移出。锁定可防止误改。</p>
        <p>双方各点一次「交易」，两栏内容互换。点击自己栏内的物品或眼即可取走。交换前关窗取消交易，交换后关窗可从同一队友的头像继续领取。</p>
        <p>${this.live ? "使用角色的真实物品和眼。关窗后可点击自己头像下的「领取」继续取走。" : "仅使用模拟物品和眼，刷新页面会重置。"}</p><button data-action="dismiss">知道了</button>`);
      case "portrait": {
        this.portrait = !this.portrait;
        this.dialog.classList.toggle("tx-map", !this.portrait);
        this.q('[data-action="portrait"]').setAttribute("aria-pressed",this.portrait);
        return;
      }
      case "lock":
        this.locked[s] = !this.locked[s];
        break;
      case "select":
        this.selection = {id,source};
        return this.details();
      case "offer": return this.offer(id);
      case "mine":
        if (t.stage === "claim") return this.take(id);
        if (this.editable()) this.edit(id, true);
        return;
      case "cash":
        if (this.editable()) this.edit(null);
        return;
      case "dismiss": return this.dismiss();
      case "preset": this.q("[name=amount]").value = value; return;
      case "plus": this.q("[name=amount]").stepUp(); return;
      case "minus": this.q("[name=amount]").stepDown(); return;
      case "remove": return this.change(this.editId, 0);
      case "save": {
        const input = this.q("[name=amount]");
        if (!input.value || !input.validity.valid || !Number.isSafeInteger(input.valueAsNumber))
          return this.notice(`请填写 ${input.min} 至 ${input.max} 的整数`);
        return this.change(this.editId, input.valueAsNumber);
      }
      case "take": return this.take(id);
      default: return;
    }
    this.render();
  }

  editable() {
    if (this.busy || this.table.stage !== "draft") return false;
    if (!this.locked[this.side]) return true;
    this.notice("交易栏已锁定，点击左上角的锁即可调整");
    return false;
  }

  offer(id) {
    if (!this.editable()) return;
    if (this.table.wallets[this.side].stock[id] === 1) return this.change(id,1);
    this.edit(id,false);
  }

  popup(title, content) {
    this.q(".tx-menu")?.remove();
    this.dialog.insertAdjacentHTML("beforeend", `<div class="tx-shade">
      <section class="tx-popup" role="dialog" aria-label="${title}"><strong>${title}</strong>${content}</section></div>`);
    this.q(".tx-board").inert = true;
    this.q(".tx-popup button").focus();
  }

  dismiss() {
    this.q(".tx-shade")?.remove();
    this.q(".tx-board").inert = false;
  }

  edit(id, placed) {
    this.editId = id;
    const t = this.table, s = this.side, wallet = t.wallets[s];
    const max = id ? wallet.stock[id] ?? 0 : wallet.eyes;
    const current = id ? t.trays[s].get(id) ?? 0 : t.eyes[s];
    const initial = !id || placed ? current : Math.min(max, current + 1);
    this.popup(id ? safeText(this.item(id,placed ? "mine" : "bag").name) : "放入眼", `
      <div class="tx-limit">栏内${id ? "数量" : "金额"} <span>持有 ${max}${id ? " 件" : " 眼"}</span></div>
      <div class="tx-step"><button data-action="minus" aria-label="减少">−</button>
        <input type="number" name="amount" aria-label="放入数量" min="0" max="${max}" step="1" value="${initial}">
        <button data-action="plus" aria-label="增加">＋</button></div>
      <div class="tx-limit">
        ${current ? '<button data-action="remove">全部移出</button>' : '<span></span>'}
        <button data-action="preset" data-value="${max}">全部放入</button>
      </div><span class="tx-error" role="status"></span>
      <div class="tx-buttons"><button data-action="save">确定</button><button data-action="dismiss">取消</button></div>`);
    this.q("[name=amount]").select();
  }

  grid(source, layout) {
    const t = this.table;
    const canDrag = (source === "mine" && t.stage === "claim") ||
      (source !== "other" && t.stage === "draft" && !this.locked[this.side]);
    const action = source === "mine" ? "mine" : "select";
    const cells = layout.map(({id, count, x, y, w, h}) => {
      const item = this.item(id,source);
      const label = safeText(item.name) + " ×" + count;
      return `<button data-action="${action}" data-source="${source}" data-id="${safeText(id)}" draggable="${canDrag}"
        class="tx-tile tx-tier-${item.tier}" title="${label}" aria-label="${label}"
        style="grid-area:${y+1}/${x+1}/span ${h}/span ${w}">
        ${this.art(item)}${w > 1 ? `<small>${safeText(item.name)}</small>` : ""}
        ${count > 1 ? `<b>×${count}</b>` : ""}</button>`;
    });
    return `<div class="tx-grid tx-${source}" aria-label="${({mine:"我的交易栏",other:"对方交易栏",bag:"我的背包"})[source]}">${cells.join("")}</div>`;
  }

  tray(i) {
    const t = this.table, mine = this.side === i;
    const edit = t.stage === "draft";
    const header = !mine ? (edit ? "另付眼" : "对方收到") :
      edit ? '<button class="tx-bevel" data-action="cash">＋ 放入眼</button>' :
      t.eyes[i] ? '<button class="tx-bevel" data-action="take" data-id="eyes">取走眼</button>' : "我方收到";
    return `<section class="tx-tray">
      <div class="tx-value">${header}${this.eye(t.eyes[i])}</div>
      ${this.grid(mine ? "mine" : "other", t.layout[i])}</section>`;
  }

  exchange() {
    const t = this.table, s = this.side, other = 1-s;
    let action, label, state, note;
    const empty = !t.has(s) && !t.has(other);
    if (t.stage === "draft") {
      action = "agree";
      label = t.accepted[s] ? "撤回交易" : "交易";
      state = t.accepted[other] ? "对方已确认" : "对方未确认";
      note = t.accepted[s] ? (this.live ? "已确认，等待对方交易" : "已确认，切换到" + this.name(other) + "完成交易") :
        this.locked[s] ? "我的交易栏已锁定，点击左上角的锁可解锁" :
        t.accepted[other] ? "对方已确认，点击交易后双方互换" :
        "左侧为对方，右侧为自己　·　双击或拖入物品";
    } else if (t.stage === "claim") {
      const own = t.has(s);
      action = own ? "take" : this.live ? "close" : "switch";
      label = own ? "全部取走" : this.live ? "返回队伍" : "切换玩家";
      state = t.has(other) ? "对方待取" : "对方已取走";
      note = own ? "交换成功，点击右侧物品和眼取走，或全部取走" : this.live ? "已取完，对方可以独立领取" : "已取完，切换到" + this.name(other) + "领取";
    } else {
      action = this.live ? "close" : "again"; label = this.live ? "返回队伍" : "再次交易"; state = "交易完成"; note = "双方均已取走，物品和眼已收入背包";
    }
    return `<div class="tx-market">
      ${this.tray(other)}
      <div class="tx-center">
        <span class="${t.accepted[other] ? "ok" : ""}">${state}</span>
        <button class="tx-bevel" data-action="${action}" data-index="${other}" ${empty && action === "agree" ? "disabled" : ""}>${label}</button>
        ${tradeSymbol(t.stage === "done" ? "check" : "swap")}
      </div>
      ${this.tray(s)}
      <div class="tx-note" role="status">${note}</div>
    </div>`;
  }

  stats() {
    const s = this.side, p = this.people[s];
    const {hp, max, san, level, xp, next, origin} = p.stats;
    return `<div class="tx-character">
      <svg class="tx-frame" viewBox="0 0 1000 380" preserveAspectRatio="none" aria-hidden="true"><path d="M0 1H953L999 47V347L967 379H0"/></svg>
      <div class="tx-bio"><span>${safeText(origin)}</span><strong>${this.name(s)}</strong></div>
      <div class="tx-vitals">
        <div><div class="tx-level">LV<b>${level}</b><small><em>${xp}</em>/${next}</small></div>
          <div class="tx-bar"><i style="width:${statPct(xp,next)}%"></i></div></div>
        <div><div>${this.icon("Health")}体力<small><em>${hp}</em>/${max}</small></div>
          <div class="tx-bar life"><i style="width:${statPct(hp,max)}%"></i></div></div>
        <div>${this.icon("Sanity")}理智值<b style="background:${sanityColors(san).bg}">${san ?? "—"}</b></div>
      </div>
    </div>`;
  }

  inventory() {
    const s = this.side, t = this.table;
    const worn = t.worn(s), first = worn.find(Boolean);
    const layout = t.bagLayout ?? tradeGrid(t.bag(s));
    this.selection = first ? {source:"gear",id:first} : {source:"bag",id:layout[0]?.id};
    const equipped = Array.from({length:9}, (_,i) => {
      const id = worn[i], item = this.item(id,"gear");
      if (!item) return "<span></span>";
      return `<button data-action="select" data-source="gear" data-id="${safeText(id)}" title="${safeText(item.name)}" aria-label="${safeText(item.name)}"
        draggable="${t.stage === "draft" && !this.locked[s]}">${this.art(item)}</button>`;
    }).join("");
    const money = t.wallets[s].eyes - (t.stage === "draft" ? t.eyes[s] : 0);
    const space = layout.reduce((n, tile) => n + tile.w * tile.h, 0);
    return `<div class="tx-inventory">
      <svg class="tx-frame" viewBox="0 0 1000 600" preserveAspectRatio="none" aria-hidden="true"><path d="M999 0V570L970 599H0"/></svg>
      ${this.grid("bag",layout)}
      <div class="tx-rack"><div class="tx-slots" aria-label="装备栏">${equipped}</div><div class="tx-detail"></div></div>
    </div>
    <div class="tx-wallet"><span title="可用眼">${this.eye(money)}</span>
      <span title="星光">${this.icon("Starlight")}${t.stellar?.current ?? 26}<em>/${t.stellar?.max ?? 26}</em></span>
      <span title="已用背包格数">${this.icon("bag")}${space}</span></div>`;
  }

  details() {
    const {id,source} = this.selection;
    const box = this.q(".tx-detail"), item = this.item(id,source);
    for (const btn of this.dialog.querySelectorAll('[data-action="select"]'))
      btn.setAttribute("aria-pressed", btn.dataset.id === id && btn.dataset.source === source);
    if (!item) { box.textContent = "背包为空"; return; }
    const [name, kind, tag] = (!this.live && tradeTags[id]) || [safeText(item.name), "", ""];
    const canEdit = source !== "other" && this.table.stage === "draft";
    box.innerHTML = `<div><strong>${name}</strong>
      <small>${TRADE_TYPES[item.type]} <em>${kind}</em></small>
      <div>${tag ? `<span>${tag}</span>` : ""}<span>${({gear:"已装备",bag:"背包",other:"对方交易栏"})[source]}</span></div></div>
      ${canEdit ? `<div class="tx-acts"><button data-action="offer" data-id="${safeText(id)}">放入</button>
        ${item.type === "equipment" ? `<button data-action="equip" data-id="${safeText(id)}">${source === "gear" ? "卸下" : "装备"}</button>` : ""}</div>` : ""}`;
  }

  render() {
    const s = this.side, other = this.people[1-s], t = this.table;
    this.dialog.classList.toggle("tx-map", !this.portrait);
    const oldBag = this.q(".tx-bag");
    const sameSide = this.live || this.q('.tx-switch [aria-pressed=true]')?.dataset.index === String(s);
    const previous = sameSide ? oldBag?.scrollTop ?? 0 : 0;
    const switcher = this.people.map((p,i) => `<button data-action="switch" title="切换到此玩家" data-index="${i}" aria-pressed="${i === s}">
      ${t.stage === "draft" && t.accepted[i] ? tradeSymbol("check") : ""}${this.name(i)}</button>`).join("");
    this.dialog.innerHTML = `<div class="tx-board">
      <div class="tx-left">
        <div class="tx-scene">
          <div class="tx-picture"></div>
          <strong>${this.name(1-s)}</strong>
        </div>
        <div class="tx-tools">
          <button class="tx-bevel" data-action="close" title="关闭交易" aria-label="关闭交易">${tradeSymbol("close")}</button>
          <button class="tx-bevel" data-action="lock" title="锁定我的交易栏" aria-label="锁定我的交易栏"
            aria-pressed="${this.locked[s]}" ${t.stage !== "draft" ? "disabled" : ""}>${tradeSymbol(this.locked[s] ? "locked" : "open")}</button>
          <button class="tx-bevel" data-action="portrait" title="切换立绘" aria-label="切换立绘" aria-pressed="${this.portrait}">${tradeSymbol("toggleArt")}</button>
          <button class="tx-bevel" data-action="menu" title="更多选项" aria-label="更多选项">${tradeSymbol("menu")}</button>
        </div>
        ${this.live ? "" : `<div class="tx-switch"><span>离线模拟</span>${switcher}</div>`}
        ${this.exchange()}
      </div>
      <div class="tx-right">${this.stats()}${this.inventory()}</div>
    </div>`;
    const picture = this.q(".tx-picture");
    picture.append(other.portrait?.() ?? other.face());
    this.q(".tx-bag").scrollTop = previous;
    this.details();
  }
}

// 独立示例专用。联机窗口不创建示例账户，也没有切换操作方的入口。
export class OfflineTrade extends TradeWindow {
  item(id) { return TRADE_GOODS[id]; }
  accounts = new Map();
  pending = new Map();

  action(data) {
    const {action,index,id} = data, s = this.side, t = this.table;
    switch (action) {
      case "accept": case "again": return this.start();
      case "switch":
        if (s === Number(index)) return;
        this.side = Number(index);
        break;
      case "equip":
        if (this.editable()) t.toggleGear(s,id);
        break;
      case "agree":
        if (t.accepted[s]) t.withdraw(s);
        else if (t.agree(s)) this.pending.set(this.key, t);
        break;
      default: return super.action(data);
    }
    this.render();
  }

  open(left, right, sample = false) {
    if (this.dialog.open || left.id === right.id) return;
    this.people = [left,right];
    this.sample = sample;
    this.side = 0;
    this.table = null;
    this.key = JSON.stringify([left.id,right.id].sort());
    const pending = this.pending.get(this.key);
    if (pending) {
      this.table = pending;
      if (pending.wallets[1] === this.accounts.get(left.id)) {
        this.people.reverse();
        this.side = 1;
      }
      this.locked = [false,false];
      this.render();
    } else {
      this.invitation(1);
    }
    this.dialog.showModal();
  }

  start() {
    const wallets = this.people.map((person,i) => {
      if (!this.accounts.has(person.id)) this.accounts.set(person.id, sampleWallet(i));
      return this.accounts.get(person.id);
    });
    this.table = new TradeTable(...wallets);
    this.locked = [false,false];
    if (this.sample) {
      this.table.put(0,"med",2);
      this.table.put(0,"knife",1);
      this.table.put(1,"coat",1);
      this.table.put(1,"watch",1);
      this.table.give(0,160);
      this.table.give(1,360);
      this.sample = false;
    }
    this.render();
  }

  close() {
    if (this.table?.stage === "draft") this.table.cancel();
    this.dialog.close();
    this.dialog.replaceChildren();
    this.drag = null;
  }

  change(id, quantity) {
    if (!this.editable()) return;
    try {
      if (id) this.table.put(this.side, id, quantity);
      else this.table.give(this.side, quantity);
      this.render();
    } catch (err) { this.notice(err.message); }
  }

  take(id) {
    this.table.take(this.side,id);
    if (this.table.stage === "done") this.pending.delete(this.key);
    this.render();
  }
}
