import { isLoot } from "./npc.mjs";
import { campGrid, campMoveSpot, inventoryAction, copyTree, sameStack } from "./camp-inventory.mjs";
import { canContainerAccept } from "./container-rules.mjs";
import { BAG_ITEM_TYPES } from "./bag-grid.mjs";
import { itemAt, destination } from "./merchant-inventory.mjs";

// 所有判断使用 GM 当前文档。只有角色物品栏里仍存在的容器才能作为拾取目标。
export async function takeLoot(loot, player, user, { itemUuid, quantity, boxUuid, target }) {
  if (
    !isLoot(loot) || loot === player ||
    player?.type !== "character" ||
    !user?.active ||
    (!user.isGM && !player.testUserPermission(user, "OWNER"))
  )
    throw Error("找不到有权拾取的角色。");
  const entry = campGrid(loot, null, "loot").list.find((p) => p.uuid === itemUuid);
  const item = itemAt(loot, itemUuid);
  if (!entry || !item) throw Error("该物品已被取走。");
  if (!user.isGM && !entry.revealed) throw Error("请先搜索物品。");
  const max = Math.max(1, item.system.quantity ?? 1);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > max) throw Error("库存已变化，请重新选择数量。");
  const bag = campGrid(loot, player, "bag");
  let dst = bag;
  if (boxUuid && bag.list.some((p) => p.uuid === boxUuid)) {
    const box = itemAt(player, boxUuid);
    if (box?.type === "container" && canContainerAccept(box, item).ok) {
      const grid = campGrid(loot, player, boxUuid);
      if (
        campMoveSpot(grid, entry, !!entry.rotated) ||
        grid.list.some((p) => sameStack(itemAt(player, p.uuid), item))
      )
        dst = grid;
    }
  }
  const rotated = target ? !!target.rotated : !!entry.rotated;
  const at = target && campMoveSpot(dst, entry, rotated, target) ? { x: target.x, y: target.y } : null;
  await inventoryAction(loot, player, {
    action: "move",
    from: "loot",
    to: dst.key,
    uuid: itemUuid,
    quantity: quantity === max ? null : quantity,
    rotated,
    target: at,
  });
  return { name: item.name, img: item.img, quantity };
}

export async function addLoot(loot, item, at) {
  if (!BAG_ITEM_TYPES.includes(item.type) || item.parent === loot) throw Error("请拖入可放进背包的外部物品。");
  const grid = campGrid(loot, null, "loot");
  const spot = destination(grid, item, at);
  const created = [];
  try {
    const copy = await copyTree(item, loot, null, created, []);
    await loot.update({ "system.lootContents": [...grid.list, { ...spot, uuid: copy.uuid, revealed: false }] });
  } catch (error) {
    if (created.length) await loot.deleteEmbeddedDocuments("Item", created);
    throw error;
  }
}
