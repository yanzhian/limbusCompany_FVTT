import { isPrimaryGM } from "./foundry-compat.mjs";
import { editOffer, prepareExchange, prepareClaim, hasTradeContent } from "./trade-inventory.mjs";

export const TRADE_SYSTEM = "limbusCompany_FVTT";
const VAULT = "tradeVaultId", RECORDS = "tradeEscrow";
export const primaryDealer = () => game.users.activeGM ?? game.users.find(u => u.isGM && u.active);
const randomID = () => foundry.utils.randomID();
const assigned = user => user?.character?.id ?? user?.character;
const owner = (user, actor) => user?.active && actor?.type === "character" &&
  assigned(user) === actor.id && (user.isGM || actor.testUserPermission(user,"OWNER"));

export function tradeSetting() {
  game.settings.register(TRADE_SYSTEM, VAULT, {scope:"world",config:false,type:String,default:""});
}

// 世界设置仅记录日志 ID。完整物品快照放在 GM 私有日志里，不发到交易请求或 HUD 中。
function vault() {
  const id = game.settings.get(TRADE_SYSTEM,VAULT);
  if (!id) return {doc:null, entries:[]};
  const doc = game.journal.get(id);
  if (!doc || Object.entries(doc.ownership).some(([uid,v]) => v > 0 && !game.users.get(uid)?.isGM))
    throw Error("交易暂存日志缺失或已共享，请 GM 检查日志与权限。");
  const entries = JSON.parse(doc.getFlag(TRADE_SYSTEM,RECORDS));
  if (!Array.isArray(entries)) throw Error("无法读取交易暂存日志。");
  return {doc,entries};
}

async function ensureVault() {
  if (vault().doc) return;
  const doc = await foundry.documents.JournalEntry.create({
    name:"玩家交易 · 系统暂存（请勿删除）", ownership:{default:0},
    flags:{[TRADE_SYSTEM]:{[RECORDS]:"[]"}},
  });
  if (!doc) throw Error("未能创建交易暂存日志。");
  await game.settings.set(TRADE_SYSTEM,VAULT,doc.id);
}

// V14 保证一个 modifyBatch 内全部成功或全部取消。绝不拆成多次独立的角色更新。
async function commit(plan, ledger) {
  if (!isPrimaryGM()) throw Error("主 GM 已切换，请重新打开交易。");
  const {entry,operations} = plan;
  const entries = ledger.entries.filter(e => e.state.id !== entry.state.id);
  if (entry.state.stage !== "done") entries.push(entry);
  const value = JSON.stringify(entries);
  operations.push({action:"update",documentName:"JournalEntry",updates:[
    {_id:ledger.doc.id,["flags."+TRADE_SYSTEM+"."+RECORDS]:value},
  ]});
  await foundry.documents.modifyBatch(operations);
  if (vault().doc.getFlag(TRADE_SYSTEM,RECORDS) !== value) throw Error("操作被取消，请核对交易栏后重试。");
  return entry.state;
}

const activeDraft = s => ["invite","draft"].includes(s.stage);
const expireMs = state => state.stage === "invite" ? 90_000 : 15 * 60_000;
const present = (state, i) => owner(game.users.get(state.users[i]),game.actors.get(state.actors[i]));

export class TradeGM {
  drafts = new Map();
  queue = Promise.resolve();
  constructor(send) { this.send = send; }

  enqueue(fn) {
    this.queue = this.queue.then(async () => {
      if (isPrimaryGM()) await fn();
    }).catch(err => console.error("Limbus | 玩家交易",err));
    return this.queue;
  }

  async sweep() {
    for (const {state, touched} of this.drafts.values()) {
      if (Date.now() - touched < expireMs(state) && present(state,0) && present(state,1)) continue;
      this.drafts.delete(state.id);
      await this.send(state.users,{closed:state.id, message:"交易超时或玩家已离线，未结算。"});
    }
  }

  handle(userId, request) {
    return this.enqueue(async () => {
      try {
        await this.sweep();
        await this.process(userId,request);
      } catch (err) {
        await this.send([userId],{error:err.message, request:request.token});
      }
    });
  }

  async process(userId, req) {
    const user = game.users.get(userId), me = game.actors.get(assigned(user));
    if (!owner(user,me)) throw Error("请先在玩家配置中绑定自己拥有的角色。");
    if (typeof foundry.documents.modifyBatch !== "function") throw Error("联机交易需要 Foundry V14 的批量写入接口。");
    const {op,id,version} = req;
    const ledger = vault();
    for (const entry of ledger.entries) this.drafts.delete(entry.state.id);
    const reply = (state, to = state.users) => this.send(to,{state, request:req.token});
    const waiting = ledger.entries.find(({state}) => {
      const i = state.actors.indexOf(me.id);
      return i >= 0 && state.users[i] === userId && hasTradeContent(state,i);
    });
    if (op === "invite" || op === "resume") {
      if (waiting) return reply(waiting.state,[userId]);
      const open = [...this.drafts.values()].find(d => d.state.users.includes(userId));
      if (open) return reply(open.state,[userId]);
      if (op === "resume") throw Error("当前角色没有待领取的交易。");
      const other = game.actors.get(req.target);
      const target = game.users.find(u => u.id !== userId && owner(u,other));
      if (!target || me === other) throw Error("请选择另一位在线且已绑定角色的玩家。");
      if (!user.isGM && !other.testUserPermission(user,"OBSERVER")) throw Error("无权查看此队友。");
      const state = {
        id:randomID(), users:[userId,target.id], actors:[me.id,other.id], names:[me.name,other.name],
        stage:"invite", version:0, accepted:[false,false], eyes:[0,0], layout:[[],[]],
      };
      const busy = [...this.drafts.values()].some(d => d.state.actors.some(a => state.actors.includes(a))) ||
        ledger.entries.some(e => e.state.actors.some((a,i) => state.actors.includes(a) && hasTradeContent(e.state,i)));
      if (busy) throw Error("有角色正在交易或仍有物品待取。");
      this.drafts.set(state.id,{state,snapshots:[new Map(),new Map()],touched:Date.now()});
      return reply(state);
    }

    // 已交换的内容独立于草稿与对方在线状态。只允许原接收用户为对应角色领取。
    if (op === "take") {
      const entry = ledger.entries.find(e => e.state.id === id);
      const side = entry?.state.users.indexOf(userId);
      if (!entry || side < 0 || entry.state.actors[side] !== me.id) throw Error("没有这笔待领取交易。");
      const plan = prepareClaim(entry,me,side,req.item,randomID);
      return reply(await commit(plan,ledger));
    }

    // 数据库已经提交但客户端未收到回包时，只恢复领取页，绝不重放旧的扣除操作。
    const stored = ledger.entries.find(e => e.state.id === id && e.state.actors[e.state.users.indexOf(userId)] === me.id);
    if (stored) return reply(stored.state,[userId]);
    const draft = this.drafts.get(id), state = draft?.state;
    const side = state?.users.indexOf(userId);
    if (!state || side < 0 || state.actors[side] !== me.id || !activeDraft(state))
      throw Error("交易已结束或无权操作，请重新打开。");
    draft.touched = Date.now();
    if (op === "cancel") {
      this.drafts.delete(id);
      return this.send(state.users,{closed:id,request:req.token,message:"交易已取消。"});
    }
    if (state.stage === "invite") {
      if (op !== "accept" || side !== 1) throw Error("等待对方接受邀请。");
      state.stage = "draft";
      state.version++;
      return reply(state);
    }
    if (op === "edit" || op === "eyes") {
      // 双方可独立放物。客户端的修改是单个物品的绝对数量，不覆盖另一侧。
      if (op === "eyes") editOffer(draft,me,side,null,req.eyes);
      else editOffer(draft,me,side,req.item,req.count,req.target);
      return reply(state);
    }
    if (op === "withdraw") {
      state.accepted[side] = false;
      return reply(state);
    }
    if (op !== "agree") throw Error("未知交易操作。");
    if (version !== state.version) {
      await reply(state,[userId]);
      throw Error("交易栏已改变，请核对后重新确认。");
    }
    if (!hasTradeContent(state,0) && !hasTradeContent(state,1)) throw Error("请先放入物品或眼。");
    if (!state.accepted[1-side]) {
      state.accepted[side] = true;
      return reply(state);
    }
    let completed;
    try {
      await ensureVault();
      if (!present(state,0) || !present(state,1)) throw Error("对方已离线或角色权限已变化。");
      const plan = prepareExchange(draft,state.actors.map(a => game.actors.get(a)));
      completed = await commit(plan,vault());
    } catch (err) {
      state.accepted = [false,false];
      state.version++;
      await this.send(state.users,{state,request:req.token,error:err.message});
      return;
    }
    this.drafts.delete(id);
    return reply(completed);
  }
}
