import { TradeTable, TRADE_GOODS, TRADE_TYPES, sampleWallet, tradeAllowed } from "../helpers/trade-preview.mjs";
import { autoPlace } from "../helpers/grid-layout.mjs";

const money = value => value.toLocaleString("zh-CN");
const tierNames = ["", "平装", "精良", "史诗", "艺术", "神话"];
const numerals = ["", "Ⅰ", "Ⅱ", "Ⅲ", "Ⅳ", "Ⅴ"];
const glyph = name => {
  const paths = {
    exchange: "M2 8H21L15 2M22 16H3L9 22", bag:"M3 10H21V22H3ZM6 10V6Q6 2 12 2T18 6V10M7 15H17M8 15V19",
    close:"M5 5L19 19M19 5L5 19", reset:"M4 3V9H10M4 9A9 9 0 1 1 4 16",
    check:"M3 13L9 19L21 5", add:"M4 12H20M12 4V20", arrow:"M3 12H21L14 5M21 12L14 19",
    search:"M17 10A7 7 0 1 1 3 10A7 7 0 1 1 17 10M15 15L22 22",
  };
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[name]}"/></svg>`;
};
const safeText = text => String(text).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;");
const hintMoney = value => `<i class="tr-eye" aria-hidden="true"></i>${money(value)}`;
const amountInput = (value, min, max) => `
  <div class="tr-step">
    <button data-action="minus" aria-label="减少">−</button>
    <input type="number" name="amount" step="1" min="${min}" max="${max}" value="${value}" aria-label="数值">
    <button data-action="plus" aria-label="增加">＋</button>
  </div>`;

export class OfflineTrade {
  // 人物只传入姓名与头像；示例背包和交易记录只留在当前页面内存中。
  constructor(root, asset = path => "systems/limbusCompany_FVTT/assets/" + path) {
    this.asset = asset;
    this.accounts = new Map();
    this.dialog = document.createElement("dialog");
    this.dialog.className = "trade-ui";
    this.dialog.setAttribute("aria-label", "玩家交易 · 离线模拟");
    root.append(this.dialog);
    this.dialog.addEventListener("cancel", e => { e.preventDefault(); this.close(); });
    this.dialog.onclick = e => {
      const btn = e.target.closest("button");
      if (!btn || btn.disabled) return;
      try { this.action(btn.dataset.action, btn.dataset); }
      catch (err) { this.notice(err.message); }
    };
    this.dialog.oninput = e => {
      if (e.target.name === "amount") this.previewAmount();
      if (e.target.name === "search") { this.search = e.target.value; this.filterBag(); }
    };
    this.dialog.onchange = e => {
      if (e.target.name === "filter") { this.filter = e.target.value; this.filterBag(); }
    };
    this.dialog.onkeydown = e => {
      if (e.key === "Enter" && e.target.name === "amount") {
        e.preventDefault();
        this.q('[data-action="save"]')?.click();
      }
      e.stopPropagation();
    };
    this.dialog.ondblclick = e => {
      const item = e.target.closest('[data-action="bag"]');
      if (item && !this.table.offers[this.side].has(item.dataset.id)) this.q('[data-action="save"]')?.click();
    };
  }

  q = selector => this.dialog.querySelector(selector);
  name = index => safeText(this.people[index].name);
  photo = id => `<span class="tr-face" data-face="${id}"></span>`;
  art = item => `<img src="${this.asset(item.image)}" draggable="false" alt="">`;

  open(left, right, sample = false) {
    if (this.dialog.open || left.id === right.id) return;
    this.people = [left, right];
    this.start(sample);
    this.dialog.showModal();
  }

  start(sample = false) {
    const wallets = this.people.map((person,i) => {
      if (!this.accounts.has(person.id)) this.accounts.set(person.id, sampleWallet(i));
      return this.accounts.get(person.id);
    });
    this.table = new TradeTable(...wallets);
    this.side = 0;
    this.filter = this.search = "";
    this.pick = null;
    this.receipt = null;
    if (sample) {
      this.table.put(0, "med", 2);
      this.table.put(1, "fire", 1);
      this.table.quote(1, "med", 90);
      this.pick = {owner:1, id:"fire"};
    }
    this.render();
  }

  close() {
    if (!this.table.closed) this.table.cancel();
    this.dialog.close();
    this.dialog.replaceChildren();
  }

  notice(text) {
    const box = this.q(".tr-note");
    if (box) box.textContent = text;
  }

  action(action, {id, index, value}) {
    const s = this.side, t = this.table;
    let added;
    switch (action) {
      case "close": return this.close();
      case "reset":
        t.cancel();
        this.people.forEach(p => this.accounts.delete(p.id));
        return this.start();
      case "again": return this.start();
      case "switch":
        if (Number(index) === s) return;
        this.side = Number(index);
        this.pick = null;
        this.filter = this.search = "";
        break;
      case "bag": case "line":
        this.pick = {owner:action === "bag" ? s : Number(index), id};
        return this.paintSelection(true);
      case "gift":
        this.pick = {owner:s, id:null};
        return this.paintSelection(true);
      case "minus": case "plus": case "preset": {
        const input = this.q('[name="amount"]');
        if (action === "preset") input.value = value;
        else if (action === "plus") input.stepUp();
        else input.stepDown();
        return this.previewAmount();
      }
      case "save": case "remove": {
        const {owner,id:key} = this.pick;
        const input = this.q('[name="amount"]');
        if (action === "save" && (!input.value || !input.validity.valid || !Number.isSafeInteger(input.valueAsNumber)))
          return this.notice("请输入范围内的整数。");
        const amount = action === "remove" ? 0 : input.valueAsNumber;
        if (!key) t.give(s, amount);
        else if (s === owner) {
          t.put(s, key, amount);
          if (amount) added = key;
        }
        else t.quote(s, key, amount);
        this.pick = null;
        break;
      }
      case "agree":
        if (t.accepted[s]) { t.accepted[s] = false; break; }
        {
          const before = t.wallets.map(w => w.eyes);
          if (t.agree(s)) this.receipt = before;
        }
        break;
      default: return;
    }
    this.render();
    if (added) this.q(`.mine .tr-row[data-id="${added}"]`)?.scrollIntoView({block:"nearest"});
  }

  offer(owner) {
    const t = this.table, mine = owner === this.side;
    const lines = [...t.offers[owner]].map(([id, {quantity,price}]) => {
      const item = TRADE_GOODS[id];
      return `<button class="tr-row" data-action="line" data-index="${owner}" data-id="${id}">
        <span class="tr-mini tier-${item.tier}">${this.art(item)}</span>
        <span class="tr-desc"><b>${item.name}</b><small>${TRADE_TYPES[item.type]} · 原价 ${money(item.cost)} 眼</small></span>
        <span class="tr-count">×${quantity}</span>
        <span class="tr-quote ${price === null ? "pending" : ""}">${price === null ?
          (mine ? "待对方报价" : "点击报价") : price === 0 ? "免费赠送" : hintMoney(price * quantity)}
          <small>${price === null ? "" : money(price) + " 眼 / 件"}</small></span>
        <span class="tr-next">›</span></button>`;
    }).join("");
    return `<section class="tr-offer ${mine ? "mine" : ""}">
      <div class="tr-person">${this.photo(owner)}<b>${this.name(owner)}</b>
        <span class="tr-state ${t.accepted[owner] ? "ok" : ""}">${t.accepted[owner] ? "已同意" : "未同意"}</span>
        ${mine ? `<button data-action="gift" class="tr-btn ${t.gifts[owner] ? "lit" : ""}">${t.gifts[owner] ? hintMoney(t.gifts[owner]) + " 眼" : glyph("add") + "放入眼"}</button>` :
          t.gifts[owner] ? `<span class="tr-given">另付 ${hintMoney(t.gifts[owner])} 眼</span>` : ""}
      </div>
      <div class="tr-lines">${lines || `<div class="tr-empty">${t.gifts[owner] ? "仅放入眼" : mine ? "从背包选择物品，或放入眼" : "等待对方放入物品"}</div>`}</div>
    </section>`;
  }

  render() {
    const t = this.table, s = this.side;
    if (this.receipt) return this.complete();
    const scroll = [...this.dialog.querySelectorAll(".tr-lines")].map(el => el.scrollTop);
    const {pending, delta, after, ready, problem} = t.balance();
    const owe = s ? delta : -delta;
    const waiting = pending[0] + pending[1];
    this.message = problem || (pending[s] ? `点击对方的物品报价，还有 ${pending[s]} 项`
      : waiting ? "切换到对方，给物品报价"
      : t.accepted[s] ? "等待另一方同意，切换操作方继续"
      : t.accepted[1 - s] ? "对方已同意，确认后立即成交" : "双方同意后成交，改动将取消双方同意");
    const sideButton = i => `<button data-action="switch" data-index="${i}" aria-pressed="${i === s}">${this.photo(i)}<span>${this.name(i)}</span></button>`;
    this.dialog.innerHTML = `<div class="tr-window">
      <div class="tr-top">
        <div class="tr-title">${glyph("exchange")} 玩家交易 <small>离线模拟</small></div>
        <div class="tr-switch"><span>切换操作方</span>${sideButton(0)}${sideButton(1)}</div>
        <div class="tr-actions"><button data-action="reset" title="重置双方的模拟背包和眼" aria-label="重置示例">${glyph("reset")}</button>
          <button data-action="close" title="关闭交易" aria-label="关闭交易">${glyph("close")}</button></div>
      </div>
      <div class="tr-body">
        <div class="tr-left">
          <div class="tr-heading">${glyph("exchange")} 交易栏 <small>物品由接收方报价</small></div>
          ${this.offer(0)}${this.offer(1)}
        </div>
        <div class="tr-right">
          <div class="tr-heading">${glyph("bag")} <b>${this.name(s)}的背包</b><span class="tr-cash">${hintMoney(t.wallets[s].eyes)} 眼</span></div>
          <div class="tr-filters">
            <label>${glyph("search")}<input name="search" type="search" placeholder="搜索背包" aria-label="搜索背包"></label>
            <select name="filter" aria-label="物品分类"><option value="">全部物品</option>${Object.entries(TRADE_TYPES).map(([id,name])=>`<option value="${id}">${name}</option>`).join("")}</select>
          </div>
          <div class="tr-stock"><div class="tr-bag" aria-label="背包物品"></div><div class="tr-editor"></div></div>
        </div>
      </div>
      <div class="tr-bottom">
        <div class="tr-sum"><div>${waiting ? "等待报价" : owe > 0 ? "应付" : owe < 0 ? "应收" : "差额"} <b>${waiting ? "—" : hintMoney(Math.abs(owe)) + " 眼"}</b></div>
          <small>预计余额　${waiting ? "—" : money(after[s]) + " 眼"}</small></div>
        <span class="tr-note" role="status">${this.message}</span>
        <button class="tr-btn" data-action="close">取消交易</button>
        <button class="tr-btn lit" data-action="agree" ${ready ? "" : "disabled"}>${glyph("check")}${t.accepted[s] ? "撤回同意" : "同意交易"}</button>
      </div></div>`;
    this.paintFaces();
    this.q('[name="filter"]').value = this.filter;
    this.q('[name="search"]').value = this.search;
    this.paintBag();
    if (!this.pick) {
      const other = 1 - s;
      const next = [...t.offers[other]].find(([, l]) => l.price === null);
      const own = this.q(".tr-tile:not(.placed)")?.dataset.id;
      this.pick = next ? {owner:other, id:next[0]} : {owner:s, id:own || null};
    }
    this.paintSelection();
    this.dialog.querySelectorAll(".tr-lines").forEach((el,i) => { el.scrollTop = scroll[i] || 0; });
    if (this.pick.owner !== s) this.q('.tr-row[aria-pressed="true"]')?.scrollIntoView({block:"nearest"});
  }

  paintFaces() {
    for (const node of this.dialog.querySelectorAll("[data-face]"))
      node.append(this.people[Number(node.dataset.face)].face());
  }

  filterBag() {
    this.paintBag();
    if (this.pick.owner !== this.side || !this.pick.id || this.q('.tr-tile[aria-pressed="true"]')) return;
    this.pick = {owner:this.side, id:this.q(".tr-tile")?.dataset.id ?? null};
    this.paintSelection();
  }

  paintBag() {
    const stock = this.table.wallets[this.side].stock;
    const placed = [];
    const tiles = [];
    for (const [id,count] of Object.entries(stock)) {
      const item = TRADE_GOODS[id];
      if (!tradeAllowed(item) || this.filter && item.type !== this.filter ||
          !item.name.includes(this.search.trim())) continue;
      const pos = autoPlace(placed, item.w, item.h, 5, 100, {allowRotate:false});
      placed.push(pos);
      const offered = this.table.offers[this.side].get(id)?.quantity ?? 0;
      tiles.push(`<button data-id="${id}" data-action="bag" title="${item.name} · ${TRADE_TYPES[item.type]} · 原价 ${money(item.cost)} 眼 · 持有 ${count}"
        aria-label="${item.name} ×${count}" class="tr-tile tier-${item.tier} ${offered ? "placed" : ""}"
        style="grid-area:${pos.y+1}/${pos.x+1}/span ${pos.h}/span ${pos.w}">
        ${this.art(item)}<small>${numerals[item.tier]}${item.w > 1 ? " "+item.name : ""}</small>
        ${offered ? '<i>✓</i>' : ""}${count>1 ? `<b>×${count}</b>` : ""}</button>`);
    }
    this.q(".tr-bag").innerHTML = tiles.length ? tiles.join("") : '<span class="tr-empty">没有匹配的物品</span>';
    this.mark();
  }

  mark() {
    for (const btn of this.dialog.querySelectorAll("[data-id]")) {
      const owner = btn.dataset.index ?? this.side;
      btn.setAttribute("aria-pressed", this.pick?.id === btn.dataset.id && this.pick.owner === Number(owner));
    }
  }

  paintSelection(focus = false) {
    this.mark();
    const s = this.side, {owner,id} = this.pick;
    const item = TRADE_GOODS[id];
    const line = this.table.offers[owner].get(id);
    const quote = s !== owner;
    const stock = item ? this.table.wallets[s].stock[id] : this.table.wallets[s].eyes;
    const preset = (value,label) => `<button data-action="preset" data-value="${value}">${label}</button>`;
    const max = quote ? Math.floor(Number.MAX_SAFE_INTEGER / line.quantity) : stock;
    const value = quote ? line.price ?? item.cost : item ? line?.quantity ?? 1 : this.table.gifts[s];
    const label = quote ? "报价单价（眼）" : item ? "放入数量" : "另付金额（眼）";
    const submit = quote ? (line.price == null ? "提交报价" : "修改报价")
      : item ? (line ? "修改数量" : "放入交易栏") : "确认金额";
    this.q(".tr-editor").innerHTML = `
      <div class="tr-art tier-${item?.tier || 4}">${item ? this.art(item) : '<i class="tr-eye"></i>'}</div>
      <b class="tr-item-name">${item?.name ?? "放入眼"}</b>
      <div class="tr-sub">${item ? TRADE_TYPES[item.type] + " · " + tierNames[item.tier] : "额外给付，独立于物品报价"}</div>
      <div class="tr-ref">${item ? "原价 " + hintMoney(item.cost) + " 眼" : "最多 " + money(stock) + " 眼"}</div>
      <div class="tr-unit">${label} <span>${quote ? "×"+line.quantity : item ? "持有 "+stock : ""}</span></div>
      ${amountInput(value, item && !quote ? 1 : 0, max)}
      <div class="tr-presets">${quote ? preset(item.cost,"按原价") + preset(0,"免费赠送")
        : preset(+!!item, item ? "单件" : "清零") + preset(stock,"全部")}</div>
      <div class="tr-subtotal"></div>
      <button class="tr-btn lit" data-action="save">${submit}</button>
      ${!quote && line ? '<button class="tr-remove" data-action="remove">移出交易栏</button>' : ""}`;
    this.previewAmount();
    if (focus) this.q(".tr-editor").scrollIntoView({block:"nearest"});
  }

  previewAmount() {
    const input = this.q('[name="amount"]');
    const {id,owner} = this.pick;
    const quote = owner !== this.side;
    const n = input.valueAsNumber;
    const total = quote ? n * this.table.offers[owner].get(id).quantity : n * (TRADE_GOODS[id]?.cost ?? 1);
    const valid = input.validity.valid && Number.isSafeInteger(total);
    // 改价尚未提交时不能误按旧报价成交。重新选择物品则放弃草稿。
    const dirty = input.value !== input.defaultValue;
    this.q('[data-action="agree"]').disabled = dirty || !this.table.balance().ready;
    this.notice(dirty ? "请先提交修改，重新选择物品可放弃修改" : this.message);
    this.q('[data-action="save"]').disabled = !valid;
    this.q(".tr-subtotal").textContent = !valid ? "请输入有效的整数" : quote && n === 0
      ? "免费赠送 · 0 眼" : (quote ? "报价合计 " : id ? "原价合计 " : "另付 ") + money(total) + " 眼";
  }

  complete() {
    const t = this.table;
    this.dialog.innerHTML = `<div class="tr-done">
      <div class="tr-stamp">${glyph("check")}</div>
      <b>交易完成</b><p>双方已同意，模拟背包与余额已更新</p>
      ${this.people.map((p,i)=>`<div class="tr-receipt">
        <div>${this.photo(i)}<b>${this.name(i)}</b><span>${money(this.receipt[i])} ${glyph("arrow")} ${hintMoney(t.wallets[i].eyes)} 眼</span></div>
        <small>收到　${[...t.offers[1-i]].map(([id,line]) => TRADE_GOODS[id].name + " ×" + line.quantity +
          (line.price === 0 ? "（赠送）" : "（"+money(line.price * line.quantity)+" 眼）")).concat(t.gifts[1-i] ? [money(t.gifts[1-i])+" 眼"] : []).join("、") || "无物品"}</small>
        </div>`).join("")}
      <div class="tr-end"><button class="tr-btn" data-action="close">返回队伍</button>
        <button class="tr-btn lit" data-action="again">继续交易</button></div>
    </div>`;
    this.paintFaces();
  }
}
