// A tiny, isolated database double for exercising the Foundry V14 batch boundary.
export function fixture() {
  class Collection extends Map {
    get contents() { return [...this.values()]; }
    [Symbol.iterator]() { return this.values(); }
    find(fn) { return this.contents.find(fn); }
  }
  const actors = new Collection(), users = new Collection(), journal = new Collection();
  const settings = new Map(), batches = [];
  let serial = 0;
  const randomID = () => String(++serial).padStart(16,"0");
  function add(actor, src) {
    const data = structuredClone(src);
    const doc = {...data,id:data._id,uuid:actor.uuid+".Item."+data._id,parent:actor,
      toObject() { return structuredClone(data); },
      getStellarCost() { return 4; }};
    actor.items.set(doc.id,doc);
    return doc;
  }
  for (let i=0;i<3;i++) {
    const id = "a"+i;
    const actor = {
      id, uuid:"Actor."+id, name:["雪音","格斯","千羽"][i], type:"character",
      items:new Collection(),isOwner:true, img:"/portrait/"+i,
      testUserPermission(u,n) { return n === "OBSERVER" || this.player === u.id; },
      player:"u"+i,
      getFlag:()=>[],hasSanity:true,
      checkStellarCost(item,refund=0) { return {current:21+refund,max:35}; },
      system:{currency:500+i*100,bagLayout:[],equipment:{},level:5,stellarMotes:{value:21},xp:{value:10,next:794},
        hp:{value:89,max:89},sanity:{value:18},ap:{value:3},buffs:[],chaosThresholds:[]},
    };
    actors.set(id,actor);
    users.set(actor.player,{id:actor.player,name:actor.name,active:true,character:actor});
  }
  const a = actors.get("a0"), b = actors.get("a1");
  const img = path => "/systems/limbusCompany_FVTT/assets/"+path+".webp";
  add(a,{_id:"med",name:"止血包",img:img("material/止血包"),type:"consumable",system:{quantity:6,stackable:true}});
  add(a,{_id:"bag",name:"背包",img:img("equipment/六协会-背包"),type:"container",
    system:{capacity:{w:2,h:2},contents:[{uuid:"Actor.a0.Item.gear",x:0,y:0,w:1,h:1}]}});
  add(a,{_id:"gear",name:"零件",img:img("material/零件"),type:"material",system:{quantity:4,stackable:true}});
  add(b,{_id:"blade",name:"晨炎",img:img("equipment/烙印工坊-晨炎"),type:"equipment",system:{capacity:{w:4,h:1}}});
  b.system.equipment.slot2="blade";
  b.system.bagLayout=[{itemId:"blade",x:0,y:2,rotated:false}];
  const gm = {id:"gm",name:"GM",isGM:true,isActiveGM:true,active:true};
  users.set(gm.id,gm);
  users.activeGM=gm;
  const game = {actors,users,journal,user:gm,system:{version:"1.0.19"},
    settings:{get:(s,k)=>settings.get(k),set:async (s,k,v)=>settings.set(k,v),
      register:(s,k,c)=>{ if (!settings.has(k)) settings.set(k,c.default); }}};
  const foundry = {utils:{randomID,escapeHTML:s=>s},documents:{
    JournalEntry:{async create(data) {
      const doc = {...data,id:randomID(),getFlag(s,k) { return this.flags[s][k]; }};
      journal.set(doc.id,doc);
      return doc;
    }},
    async modifyBatch(operations) {
      if (game.reject) throw Error("模拟批处理被取消");
      batches.push(operations);
      for (const op of operations) {
        if (op.action === "delete") for (const id of op.ids) op.parent.items.delete(id);
        if (op.action === "create") for (const item of op.data) add(op.parent,item);
        if (op.action === "update") for (const {_id,...values} of op.updates) {
          const doc = (op.parent?.items ?? (op.documentName==="Actor" ? actors : journal)).get(_id);
          for (const [key,value] of Object.entries(values)) {
            const keys=key.split("."), last=keys.pop();
            keys.reduce((o,k)=>o[k],doc)[last]=value;
          }
        }
      }
      return operations.map(()=>[]);
    },
  }};
  return {game,foundry,a,b,add,batches};
}
