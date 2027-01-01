import { sanityColors } from "../helpers/sanity.mjs";
import { chaosMarks, shieldMeter, itemKind, itemTypes } from "./fullscreen-data.mjs";
import { itemAt } from "../helpers/merchant-inventory.mjs";
import { gridView } from "./fullscreen-camp.mjs";

const pct = (n, max) => (max > 0 ? Math.max(0, Math.min(100, (100 * n) / max)) : 0);
const warn = (error) => ui.notifications.warn(error.message);
const owned = () => game.actors.filter((a) => a.type === "character" && a.isOwner);
const slotOf = (actor, item) =>
  Object.keys(actor.system.equipment ?? {}).find((k) => actor.system.equipment[k] === item.id);
// 商人、战利品共用玩家信息、装备槽及操作。各自保留原设施卡的权限和距离检查。
export const withPlayerPanel = (Base) =>
  class extends Base {
    _myChar() {
      const players = owned().filter(actor => actor !== this.actor);
      return (
        players.find((a) => a.id === this._view.charId) ??
        players.find((a) => a.id === game.user.character?.id) ??
        players.find((a) => a.id === globalThis.canvas?.tokens?.controlled?.[0]?.actor?.id) ??
        players[0]
      );
    }

    async _playerData(ctx) {
      const { player } = ctx,
        v = this._view;
      if (!player || v.restocking) return ctx;
      const stats = player.system;
      const noSanity = player.hasSanity === false;
      // 未选背景时 UUID 为 ""，玩家也可能只能读取背景名称。
      const uuid = stats.background?.uuid;
      const background = !noSanity && uuid ? await fromUuid(uuid).catch(() => null) : null;
      const subtitle = background?.system?.subtitle;
      return {
        ...ctx,
        stats,
        noSanity,
        sanityColor: sanityColors(stats.sanity?.value).bg,
        origin: (typeof subtitle === "string" && subtitle.trim()) || background?.name || "",
        xp: pct(stats.xp.value, stats.xp.next),
        hp: pct(stats.hp.value, stats.hp.max),
        marks: chaosMarks(stats),
        shield: shieldMeter(stats),
        stellar: player.checkStellarCost(null),
        slots: Array.from({ length: 9 }, (_, idx) => ({
          idx,
          item: player.items.get(stats.equipment?.["slot" + idx]),
        })),
        bag: ctx.bag ?? gridView(this._grids.bag, "bagView", ctx.stripeId),
      };
    }

    _details() {
      const v = this._view,
        el = this._el,
        player = this._grids.bag.actor;
      const slots = Object.values(player.system.equipment);
      const item =
        itemAt(player, v.detail) ??
        player.items.get(slots.find(Boolean)) ??
        itemAt(player, this._grids.bag.list[0]?.uuid);
      if (!item) {
        el.selected.hidden = true;
        return;
      }
      v.detail = item.uuid;
      for (const tile of el.pockets.querySelectorAll("[data-item-uuid]")) {
        tile.setAttribute("aria-pressed", tile.dataset.itemUuid === v.detail);
        if (tile.hasAttribute("data-slot")) {
          tile.ondragstart = (e) => {
            e.dataTransfer.setData(
              "text/plain",
              JSON.stringify({
                type: "Item",
                uuid: tile.dataset.itemUuid,
                fromEquipSlot: Number(tile.dataset.slot),
                fromActor: player.id,
              }),
            );
          };
        }
      }
      const s = item.system,
        cfg = CONFIG.LIMBUSCOMPANY;
      el.selected.hidden = false;
      el.itemName.textContent = item.name;
      el.kind.textContent = [itemTypes[itemKind(item)], s.category].filter(Boolean).join("　");
      el.tier.textContent = cfg.RARITY_LABELS?.[s.rarity] ?? "";
      el.tier.style.color = cfg.RARITY_COLORS?.[s.rarity] ?? "#ffc458";
      const tags = Array.isArray(s.tags) ? s.tags : String(s.tags ?? "").split(/[,，]/);
      el.tags.replaceChildren(
        ...tags.filter(Boolean).map((text) => {
          const t = document.createElement("small");
          t.textContent = text;
          return t;
        }),
      );
      el.wear.hidden = item.type !== "equipment";
      el.wear.textContent = slotOf(player, item) ? "卸下" : "装备";
      el.wear.onclick = () => void this._wear(item).catch(warn);
      el.use.dataset.itemId = item.id;
      el.use.textContent = item.type === "skillbook" ? "学习" : "使用";
      el.use.onclick = (e) => {
        if (!player.isOwner) return;
        if (item.type === "skillbook") return player.sheet._onSkillBookLearn(e);
        return player.sheet._activateItem(item);
      };
    }
    async _wear(item, slot) {
      const actor = this._grids.bag.actor;
      if (!actor.isOwner || item?.type !== "equipment" || !actor.items.has(item.id)) return;
      const from = slotOf(actor, item);
      this._view.detail = item.uuid;
      if (slot == null && from) return actor.unequipFromGrid(Number(from.slice(4)));
      const gear = actor.system.equipment;
      const idx = slot ?? Array.from({ length: 9 }, (_, i) => i).find((i) => !gear["slot" + i]);
      if (idx == null) throw Error("装备栏已满。");
      if (!from) return actor.equipToGrid(item.id, idx);
      if (from !== "slot" + idx)
        return actor.update({
          ["system.equipment." + from]: gear["slot" + idx] ?? null,
          ["system.equipment.slot" + idx]: item.id,
        });
    }
  };
