// 仍使用现有的 V1 渲染、监听和提交生命周期。只切换类的入口，不混用 V2 参数。
const legacy = globalThis.foundry?.appv1;
export const Application = legacy?.api?.Application ?? globalThis.Application;
export const ActorSheet = legacy?.sheets?.ActorSheet ?? globalThis.ActorSheet;
export const ItemSheet = legacy?.sheets?.ItemSheet ?? globalThis.ItemSheet;
