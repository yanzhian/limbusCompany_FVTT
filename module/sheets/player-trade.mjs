import { TradeWindow } from "./trade-preview.mjs";
import { tradeInventory } from "../helpers/trade-inventory.mjs";
import { tradeSize } from "../helpers/trade-position.mjs";
import { TRADE_SYSTEM as SYSTEM, TradeGM, primaryDealer, tradeSetting } from "../helpers/player-trade.mjs";
import { isPrimaryGM } from "../helpers/foundry-compat.mjs";

const REQUEST = "playerTradeRequest", REPLY = "playerTradeReply";
const notify = text => ui.notifications.warn(foundry.utils.escapeHTML(String(text)));
const active = state => ["invite","draft"].includes(state?.stage);
const channel = (key, data) => game.user.setFlag(SYSTEM,key,JSON.stringify(data));
const token = () => foundry.utils.randomID();
const number = v => Number.isFinite(Number(v)) ? Number(v) : 0;

function profile(actor, name) {
  const sys = actor?.system;
  const uuid = sys?.background?.uuid;
  const background = uuid?.startsWith("Actor.") ? actor.items.get(uuid.split(".").pop()) : null;
  return {
    name: actor?.name || name,
    stats: {
      hp:number(sys?.hp?.value),max:number(sys?.hp?.max),
      san:actor?.hasSanity === false ? null : number(sys?.sanity?.value),
      level:number(sys?.level),xp:number(sys?.xp?.value),next:number(sys?.xp?.next),
      origin:background?.system?.subtitle || background?.name || sys?.background?.name || "玩家交易",
    },
    face() {
      const img = document.createElement("img");
      img.alt = "";
      img.draggable = false;
      img.src = actor?.img || "icons/svg/mystery-man.svg";
      return img;
    },
  };
}

export class PlayerTradeWindow extends TradeWindow {
  live = true;
  locked = [false,false];

  request(op, data = {}) {
    if (this.busy) return;
    const gm = primaryDealer();
    if (!gm) return notify("交易需要一名 GM 在线。");
    const nonce = token();
    this.busy = nonce;
    this.dialog.classList.add("tx-wait");
    this.timer = setTimeout(() => {
      this.hide();
      notify("未收到交易回应。请重新打开交易核对状态。");
    },12000);
    // 接受者、角色、物品快照、金额结算均由主 GM 根据发出更新的用户核定。
    channel(REQUEST,{op,gm:gm.id,token:nonce,id:this.state?.id,version:this.state?.version,...data})
      .catch(err => {
        if (this.busy !== nonce) return;
        this.release();
        this.notice(err.message);
        notify(err.message);
      });
  }

  release() {
    clearTimeout(this.timer);
    this.busy = null;
    this.placement?.source.classList.remove("tx-held");
    this.placement?.preview.remove();
    this.placement = null;
    this.dialog.classList.remove("tx-wait");
  }

  receive({state,closed,message,error,request}) {
    const reply = !!request && request === this.busy;
    if (reply) this.release();
    if (error) {
      if (reply && !state && this.state && error.startsWith("交易已结束")) this.hide();
      if (reply && !state) this.notice(error);
      notify(error);
    }
    if (closed && this.state?.id === closed) {
      this.hide();
      if (message && !reply) ui.notifications.info(message);
    }
    if (!state) return;
    const i = state.users.indexOf(game.user.id);
    if (i < 0 || state.actors[i] !== game.user.character?.id) return;
    const same = state.id === this.state?.id;
    // 刷新会移除正在捕获指针的物品。拖动期间只保存对方最新的草稿，取消和结算立即处理。
    if (same && !reply && state.stage === "draft" && this.drag) {
      this.drag.pending = state;
      return;
    }
    const input = same && !reply && state.stage === "draft" && this.q("[name=amount]");
    const editing = input && {item:this.editId, value:input.value, target:this.editTarget,
      start:input.selectionStart, end:input.selectionEnd};
    // 不因对方的后续领取而重开已关窗口或覆盖另一笔交易。
    if (!same && !reply && state.stage !== "invite") return;
    if (!same) this.locked = [false,false];
    this.side = i;
    this.state = state;
    this.refresh();
    if (!this.state) return;
    if (error) this.notice(error);
    if (!this.dialog.open) this.dialog.showModal();
    // 对方同时放入物品时，保留我方尚未提交的数量。
    if (editing && (!editing.item || this.view.goods[editing.item])) {
      this.edit(editing.item,this.table.trays[i].has(editing.item),editing.target);
      const field = this.q("[name=amount]");
      field.value = editing.value;
      field.setSelectionRange(editing.start,editing.end);
    }
  }

  endDrag() {
    const pending = this.drag?.pending;
    super.endDrag();
    if (pending && this.state?.stage === "draft" && this.state.id === pending.id) this.receive({state:pending});
  }

  refresh() {
    const state = this.state, side = this.side;
    if (!state) return;
    this.people = state.actors.map((id,i) => profile(game.actors.get(id),state.names[i]));
    if (state.stage === "invite") return this.invitation(1-side,side === 0);
    const me = this.actor = game.actors.get(state.actors[side]);
    if (!me || me.id !== game.user.character?.id || !me.isOwner) return this.hide();
    const view = this.view = tradeInventory(me,state,side);
    this.table = {
      ...state,
      has:i => state.layout[i].length || state.eyes[i] > 0,
      trays:state.layout.map(tiles => new Map(tiles.map(p => [p.id,p.count]))),
      wallets:{[side]:view}, worn:() => view.worn, bagLayout:view.layout,
      stellar:me.checkStellarCost(null),
    };
    this.render();
  }

  item(id,source) {
    if (source === "mine" || source === "other") {
      const i = source === "mine" ? this.side : 1-this.side;
      return this.state.layout[i].find(tile => tile.id === id)?.meta;
    }
    return this.view.goods[id];
  }

  action(data) {
    switch (data.action) {
      case "accept": return this.request("accept");
      case "agree": return this.request(this.state.accepted[this.side] ? "withdraw" : "agree");
      case "equip": return void this.gear(data.id).catch(err => notify(err.message));
      default: return super.action(data);
    }
  }

  async gear(id) {
    if (!this.editable()) return;
    const actor = this.actor, state = this.state;
    const worn = Array.from({length:9},(_,i) => actor.system.equipment?.["slot"+i]);
    const slot = worn.indexOf(id);
    if (slot >= 0) await actor.unequipFromGrid(slot);
    else {
      const free = worn.findIndex(v => !v);
      if (free < 0) return notify("请先卸下一件装备。");
      await actor.equipToGrid(id,free);
    }
    if (this.state === state) this.refresh();
  }

  change(item,count,target) {
    if (!this.editable()) return;
    if (item === null) this.request("eyes",{eyes:count});
    else this.request("edit",{item,count,target});
    // 等待主 GM 时把单件和栏内换位停在落点，避免物品先闪回原格。只改显示，不改草稿。
    if (!target || !count || !this.busy || this.q(".tx-shade")) return;
    const source = this.q(`[data-move=true][data-id="${CSS.escape(item)}"]`);
    if (!source) return;
    const {w,h} = tradeSize(this.item(item,source.dataset.source),target.rotated);
    const preview = source.cloneNode(true);
    preview.inert = true;
    preview.classList.add("tx-tile","tx-pending");
    preview.dataset.rotated = target.rotated;
    preview.style.gridArea = `${target.y+1}/${target.x+1}/span ${h}/span ${w}`;
    this.q(".tx-mine").append(preview);
    source.classList.add("tx-held");
    this.placement = {source,preview};
  }

  take(item = "all") { this.request("take",{item}); }

  close() {
    if (this.busy) return;
    if (active(this.state) && primaryDealer()) this.request("cancel");
    this.hide();
  }

  hide() {
    this.release();
    this.state = this.table = this.view = this.actor = null;
    this.endDrag();
    this.dialog.close();
    this.dialog.replaceChildren();
  }
}

// User 更新钩子的最后一个参数来自核心。不要把 socket 载荷里自报的用户 ID 当作交易授权。
export function tradeEvent(user, changed, author) {
  if (!author || user.id !== author) return;
  const gm = primaryDealer();
  const field = key => changed.flags?.[SYSTEM]?.[key] ?? changed["flags."+SYSTEM+"."+key];
  const request = field(REQUEST), response = field(REPLY);
  try {
    if (isPrimaryGM() && typeof request === "string" && request.length < 1024) {
      const data = JSON.parse(request);
      if (data.gm === game.user.id && typeof data.token === "string") return {request:data};
    }
    if (author === gm?.id && typeof response === "string") {
      const data = JSON.parse(response);
      if (data.to.includes(game.user.id)) return {reply:data};
    }
  } catch { /* 非交易数据不参与结算 */ }
}

export class PlayerTrade {
  static init() {
    tradeSetting();
    this.gm = new TradeGM((to,event) => channel(REPLY,{to,...event,nonce:token()}));
    Hooks.on("updateUser",(user,changes,_options,author) => {
      const event = tradeEvent(user,changes,author);
      if (event?.request) void this.gm.handle(author,event.request);
      if (event?.reply) this.window().receive(event.reply);
      if (user.id === game.user.id && changes.character !== undefined) this.client?.hide();
    });
    Hooks.on("userConnected",() => {
      if (isPrimaryGM()) void this.gm.enqueue(() => this.gm.sweep());
      const current = primaryDealer()?.id;
      if (this.dealer !== current) {
        this.gm.drafts.clear();
        if (active(this.client?.state)) {
          this.client.hide();
          notify("主 GM 已更换，未确认的交易已关闭。");
        }
        this.dealer = current;
      }
    });
    Hooks.once("ready",() => {
      this.dealer = primaryDealer()?.id;
      setInterval(() => {
        if (isPrimaryGM() && this.gm.drafts.size) void this.gm.enqueue(() => this.gm.sweep());
      },30000);
    });
  }

  static window() {
    if (!this.client) {
      // 接收方关闭队伍 HUD 也能响应邀请。窗口不依赖任何一方的角色卡保持打开。
      const host = document.createElement("div");
      host.id = "lc-player-trade";
      const root = host.attachShadow({mode:"open"});
      for (const name of ["secondary-dialog","trade-preview"]) {
        const link = document.createElement("link");
        link.rel = "stylesheet";
        link.href = "systems/"+SYSTEM+"/styles/"+name+".css?v="+game.system.version;
        root.append(link);
      }
      document.body.append(host);
      this.client = new PlayerTradeWindow(root);
    }
    return this.client;
  }

  static open(actor) {
    if (!game.user.character) return notify("请在玩家配置中绑定自己的角色后再交易。");
    const mine = actor.id === game.user.character.id;
    this.window().request(mine ? "resume" : "invite",{target:actor.id});
  }
}
