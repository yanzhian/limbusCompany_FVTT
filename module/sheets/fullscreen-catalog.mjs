import { trainLevelIcon } from "./item-sheet.mjs";
import {
  categoryKey,
  categoryLabels,
  filterGroups,
  gradeName,
  itemKind,
  itemTypes,
  matchesFilter,
  skillTypes,
} from "./fullscreen-data.mjs";

const BASE = "systems/limbusCompany_FVTT/assets/icons/Base_icon/";
const PAGE_SIZE = 6;
const gradeSigns = {
  ZAYIN: "M6 5L23 7L22 13L17 12L18 34L12 34L11 12L5 10Z",
  TET: "M2 6L8 6L13 28Q26 25 23 13Q21 8 16 11L12 7Q24 0 29 12Q34 33 8 35Z",
  HE: "M2 5L21 5Q29 5 29 13L29 34L23 34L23 14Q23 11 19 11L2 11Z M3 17L9 17L9 34L3 34Z",
  WAW: "M7 4L17 6Q24 6 24 14L24 34L17 34L17 15Q17 12 14 12L6 10Z",
  ALEPH: "M4 5L10 5L20 17Q25 13 23 5L29 5Q31 15 23 21L30 34L24 34L12 20Q6 25 9 34L3 34Q0 22 9 16Z",
};

function node(tag, text, className) {
  const el = document.createElement(tag);
  if (text != null) el.textContent = text;
  if (className) el.className = className;
  if (tag === "button") el.type = "button";
  return el;
}

function image(src, className) {
  const img = node("img", null, className);
  img.src = src || "icons/svg/item-bag.svg";
  img.draggable = false;
  img.alt = "";
  return img;
}

function banner(btn, grade, item, cfg) {
  btn.classList.add("ego-banner");
  btn.classList.toggle("blank", !item);
  btn.dataset.grade = grade;
  const liner = node("span", null, "banner-liner");
  const field = node("span", null, "banner-field");
  if (item) {
    const level = item.system.trainLevel ?? 1;
    field.append(image(item.img, "banner-art"));
    btn.style.setProperty("--banner-ink", cfg.SIN_COLORS[item.system.sinType] ?? "#edcca2");
    field.append(
      node("span", item.name, "banner-title"),
      node("span", ["", "Ⅰ", "Ⅱ", "Ⅲ", "Ⅳ", "Ⅴ"][level], "banner-rank"),
    );
  } else {
    field.append(node("span", gradeName(grade), "banner-title"));
  }
  const sign = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  sign.setAttribute("class", "banner-sign");
  sign.setAttribute("viewBox", "0 0 32 40");
  const path = document.createElementNS(sign.namespaceURI, "path");
  path.setAttribute("fill", "currentColor");
  path.setAttribute("d", gradeSigns[grade] ?? "");
  sign.append(path);
  liner.append(field, sign);
  btn.append(liner);
}

function setTags(el, tags) {
  const names = Array.isArray(tags) ? tags : String(tags ?? "").split(/[,，、;；\s]+/);
  el.replaceChildren(...names.filter(Boolean).map((name) => node("span", name)));
}

export function newCatalogState() {
  return {
    list: false,
    page: 0,
    ego: false,
    collapsed: false,
    filtering: false,
    filters: { bag: {}, skill: {}, ego: {} },
    picked: {},
  };
}

/** 一个渲染周期内只创建当前页用到的图块。选中条目只更新详情，保留双击目标。 */
export function bindCatalog(sheet, root, el, data, state) {
  const cfg = data.config;
  const kinds = categoryLabels(cfg);
  const { actor, isEditable } = sheet;
  const skillIds = new Set([...data.basicSkills, data.defenseSkill, ...data.egoSkills].map((s) => s.itemId));
  const gearIds = new Set(data.gear.map((s) => s.itemId));
  const group = () => (sheet.page === 2 ? "bag" : state.ego ? "ego" : "skill");
  const skillList = el["skill-list"];
  const slots = new Map(data.bagGrid.tiles.map((tile) => [tile.id, tile]));
  const selected = () => actor.items.get(state.picked[group()]);
  const selectedButton = (btn) => btn.setAttribute("aria-pressed", btn.dataset.doc === state.picked[group()]);

  function docButton(item, cls, tile = false) {
    // GridDnD 将 button 视为图块内部的小按钮，图块本身沿用原卡的 div。
    const btn = node(tile ? "div" : "button", null, cls);
    if (tile) {
      btn.tabIndex = 0;
      btn.setAttribute("role", "button");
    }
    if (!item) return btn;
    btn.dataset.doc = btn.dataset.itemId = item.id;
    btn.setAttribute("aria-label", item.name);
    btn.draggable = isEditable && !tile;
    btn.addEventListener("click", () => {
      state.picked[group()] = item.id;
      if (state.filtering) toggleFilter(false);
      showSelection();
    });
    if (isEditable)
      btn.addEventListener("contextmenu", (event) => {
        if (btn.classList.contains("equip-slot")) return sheet._onEquipSlotContextMenu(event);
        if (btn.classList.contains("skill-slot-wrap")) return sheet._onSkillSlotContextMenu(event);
        sheet._onItemContextMenu(event);
      });
    return btn;
  }

  function showSelection() {
    root.querySelectorAll('[role="tabpanel"]:not([hidden]) [data-doc]').forEach(selectedButton);
    const item = selected();
    const bag = group() === "bag";
    const detail = root.querySelector(bag ? ".inv-detail" : ".skill-selection");
    detail.hidden = !item;
    if (!item) return;
    const s = item.system;
    if (bag) {
      el["item-name"].textContent = item.name;
      el["item-type"].textContent = itemTypes[itemKind(item)] ?? "";
      el["item-subtype"].textContent = s.category ?? "";
      el["item-rarity"].hidden = !cfg.RARITY_LABELS[s.rarity];
      el["item-rarity"].textContent = cfg.RARITY_LABELS[s.rarity] ?? "";
      el["item-rarity"].style.setProperty("--rarity", cfg.RARITY_COLORS[s.rarity] ?? "#98734f");
      setTags(el["item-tags"], s.tags);
      const equip = el["equip-action"];
      equip.hidden = !isEditable || item.type !== "equipment";
      equip.dataset.itemId = item.id;
      equip.textContent = gearIds.has(item.id) ? "卸下" : "装备";
      const use = el["item-use"];
      use.hidden = !isEditable;
      use.dataset.itemId = item.id;
      use.textContent = item.type === "skillbook" ? "学习" : "使用";
      return;
    }
    el["skill-name"].textContent = item.name;
    el["skill-category"].textContent = kinds[categoryKey(s)] ?? s.category;
    el["skill-type"].textContent = skillTypes[s.type];
    el["skill-dice"].textContent = s.diceFormula?.toUpperCase() ?? "";
    el["skill-sin"].textContent = cfg.SIN_LABELS_ZH[s.sinType] ?? "";
    el["skill-sin"].style.color = cfg.SIN_COLORS[s.sinType] ?? "";
    el["skill-level"].textContent = state.ego ? gradeName(s.egoDiceRating) : "Lv" + s.level;
    const weight = s.weight ?? 1;
    el["skill-weight"].replaceChildren(
      ...(weight > 6 ? [String(weight)] : Array.from({ length: weight }, () => node("i"))),
    );
    setTags(el["skill-tags"], s.tags);
    el.training.hidden = state.ego;
    if (!state.ego) el.training.querySelector("img").src = trainLevelIcon(s.trainLevel ?? 2);
  }

  function buildRacks() {
    el["equipped-count"].textContent = data.gear.length + " / 9";
    for (const { item, slotIndex } of data.equipmentGrid) {
      const btn = docButton(item, "equip-slot");
      btn.dataset.slot = slotIndex;
      if (item) btn.append(image(item.img));
      else btn.setAttribute("aria-label", "装备槽 " + (slotIndex + 1));
      el.equipment.append(btn);
    }
    const rack = (slot, type) => {
      const { item, slotIndex, grade, frameImg } = slot;
      const btn = docButton(item, "skill-socket skill-slot-wrap");
      btn.dataset.slotType = type;
      if (type === "basic") btn.dataset.slotIndex = slotIndex;
      if (type === "ego") banner(btn, grade, item, cfg);
      else {
        btn.dataset.frame = "";
        btn.style.setProperty("--sin-frame", 'url("' + new URL(frameImg, document.baseURI).href + '")');
        if (item) btn.append(image(item.img));
      }
      if (!item) {
        btn.setAttribute("aria-label", (grade ?? skillTypes[type]) + "空槽");
        if (isEditable)
          btn.onclick = (event) => {
            const skill = selected();
            if (!skill || skillIds.has(skill.id)) return;
            if (type === "ego" && skill.system.type === "ego" && skill.system.egoDiceRating !== grade) {
              return ui.notifications.warn("此 E.G.O 与目标槽位的等级不符。");
            }
            sheet._onDropItem(event, { type: "Item", uuid: skill.uuid });
          };
      }
      el[(type === "ego" ? "grade" : type) + "-rack"].append(btn);
    };
    data.basicSkills.forEach((slot) => rack(slot, "basic"));
    rack(data.defenseSkill, "defense");
    data.egoSkills.forEach((slot) => rack(slot, "ego"));
  }

  function drawBag(items) {
    el["bag-list"].hidden = !state.list;
    el["bag-grid"].hidden = state.list;
    el["view-mode"].classList.toggle("show-grid", state.list);
    el["view-mode"].querySelector("span").textContent = state.list ? "图标" : "列表";
    el["empty-bag"].hidden = !!items.length || (!state.list && !data.bagItems.length);
    el["empty-bag"].textContent = data.bagItems.length ? "没有符合条件的物品" : "背包为空";
    const pages = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
    state.page = Math.min(state.page, pages - 1);
    el["page-number"].textContent = state.page + 1 + " / " + pages;
    el.prev.disabled = !state.page;
    el.next.disabled = state.page >= pages - 1;
    const grid = el["bag-grid"];
    grid.replaceChildren();
    el["bag-lines"].replaceChildren();
    if (!state.list) {
      for (const { x, y, col, row, occupied } of data.bagGrid.cells) {
        const cell = node("div", null, occupied ? "cg-cell cg-occupied" : "cg-cell");
        Object.assign(cell.dataset, { x, y });
        cell.style.gridColumn = col;
        cell.style.gridRow = row;
        grid.append(cell);
      }
    }
    const start = state.page * PAGE_SIZE;
    for (const item of state.list ? items.slice(start, start + PAGE_SIZE) : items) {
      const btn = docButton(item, gearIds.has(item.id) ? "worn" : "", !state.list);
      btn.dataset.bag = "";
      btn.append(image(item.img, state.list ? "" : "cg-tile-icon"));
      const qty = item.system.quantity ?? 1;
      if (state.list) {
        btn.style.setProperty("--lc-art", "url(" + JSON.stringify(btn.firstElementChild.src) + ")");
        btn.append(node("b", item.name), node("small", "×" + qty));
        el["bag-lines"].append(btn);
      } else {
        const tile = slots.get(item.id);
        if (!tile) continue;
        btn.style.gridArea = [tile.row, tile.col, "span " + tile.h, "span " + tile.w].join(" / ");
        const { uuid, name, x, y, w, h, rarity, isContainer } = tile;
        Object.assign(btn.dataset, { itemUuid: uuid, itemName: name, x, y, w, h });
        btn.classList.add("cg-item-tile", "rarity-" + rarity);
        btn.classList.toggle("cg-tile-container", isContainer);
        btn.append(node("span", name, "cg-tile-name"));
        if (qty > 1) btn.append(node("span", "×" + qty, "cg-tile-qty"));
        grid.append(btn);
      }
    }
    if (!state.list) {
      sheet._registerBagGrid(grid);
      if (isEditable) sheet._persistBagLayout(data.bagGrid);
    }
  }

  function drawSkills(items) {
    el["regular-choice"].setAttribute("aria-pressed", !state.ego);
    el["ego-choice"].setAttribute("aria-pressed", state.ego);
    el["basic-rack"].hidden = el["defense-rack"].hidden = state.ego;
    el["grade-rack"].hidden = !state.ego;
    el["library-name-label"].textContent = state.ego ? "E.G.O 名称" : "技能名称";
    el["library-value-label"].hidden = state.ego;
    skillList.classList.toggle("ego-library", state.ego);
    skillList.replaceChildren();
    if (!items.length) skillList.append(node("p", "没有符合条件的未装配技能", "no-matches"));
    for (const item of items) {
      const s = item.system;
      const btn = docButton(item);
      if (state.ego) banner(btn, s.egoDiceRating, item, cfg);
      else {
        const icon = node("small");
        icon.append(image(cfg.CATEGORY_ICON_PATHS[s.category]));
        btn.append(
          image(item.img),
          node("b", item.name),
          icon,
          image(BASE + "Starlight.webp", "skill-star"),
          node("strong", item.getStellarCost?.() ?? 0),
        );
      }
      skillList.append(btn);
    }
  }

  function toggleFilter(open) {
    state.filtering = open;
    root.classList.toggle("filtering", open);
    el["filter-panel"].hidden = !open;
    for (const name of ["bag", "skill"]) {
      el[name + "-filter"].setAttribute("aria-expanded", open && (group() === "bag") === (name === "bag"));
    }
    if (!open) return;
    const filter = state.filters[group()];
    el["filter-panel"].dataset.group = group();
    const panel = el["filter-groups"];
    const top = panel.scrollTop;
    panel.replaceChildren();
    for (const [key, label, cols, choices, colors] of filterGroups(group(), cfg)) {
      const section = node("section", null, "filter-group");
      const buttons = node("div", null, "filter-choices");
      buttons.style.setProperty("--columns", cols);
      section.append(node("h3", label), buttons);
      for (const [value, name] of Object.entries(choices)) {
        const multi = key === "keywords";
        const active = multi ? filter[key]?.includes(value) : filter[key] === value;
        const btn = node("button", name, name.length > 4 ? "counter-choice" : "");
        btn.dataset.field = key;
        btn.setAttribute("aria-pressed", !!active);
        if (colors) btn.style.setProperty("--accent", colors[value]);
        btn.onclick = () => {
          if (multi) {
            const set = new Set(filter[key]);
            if (active) set.delete(value);
            else set.add(value);
            filter[key] = [...set];
          } else filter[key] = active ? null : value;
          state.page = 0;
          refresh();
        };
        buttons.append(btn);
      }
      panel.append(section);
    }
    panel.scrollTop = top;
  }

  function refresh() {
    if (sheet.page !== 2 && sheet.page !== 3) return toggleFilter(false);
    const key = group();
    const bag = key === "bag";
    const filter = state.filters[key];
    const all = bag
      ? data.bagItems
      : actor.items.contents.filter((item) => item.type === "skill" && (item.system.type === "ego") === state.ego);
    const items = all.filter((item) => (bag || !skillIds.has(item.id)) && matchesFilter(item, filter));
    if (
      !all.some(
        (item) =>
          item.id === state.picked[key] && (items.includes(item) || (bag ? gearIds : skillIds).has(item.id)),
      )
    ) {
      state.picked[key] = (items[0] ?? all.find((item) => (bag ? gearIds : skillIds).has(item.id)))?.id;
    }
    if (bag) drawBag(items);
    else drawSkills(items);
    showSelection();
    const count = Object.values(filter).reduce((n, v) => n + (Array.isArray(v) ? v.length : Number(!!v)), 0);
    const filterBtn = el[bag ? "bag-filter" : "skill-filter"];
    filterBtn.classList.toggle("has-filters", !!count);
    filterBtn.querySelector(".filter-badge")?.remove();
    if (count) filterBtn.append(node("span", count, "filter-badge"));
    el["filter-results"].textContent = "符合 " + items.length + " 项";
    toggleFilter(state.filtering);
  }

  buildRacks();
  // 筛选面板覆盖技能槽，从结果起拖时收起面板，保留已选条件和列表节点。
  skillList.addEventListener("dragstart", () => {
    if (state.filtering) toggleFilter(false);
  });
  el["item-use"].onclick = (event) => {
    const item = selected();
    if (!item || !isEditable) return;
    if (item.type === "skillbook") return sheet._onSkillBookLearn(event);
    return sheet._activateItem(item);
  };
  el["equip-action"].onclick = (event) => isEditable && sheet._onQuickToggleEquip(event, "item");
  el.prev.onclick = () => {
    state.page--;
    refresh();
  };
  el.next.onclick = () => {
    state.page++;
    refresh();
  };
  el["view-mode"].onclick = () => {
    state.list = !state.list;
    refresh();
  };
  el["regular-choice"].onclick = () => {
    state.ego = false;
    refresh();
  };
  el["ego-choice"].onclick = () => {
    state.ego = true;
    refresh();
  };
  const updateMenu = () => {
    el["skill-menu"].classList.toggle("collapsed", state.collapsed);
    el["skill-switch"].hidden = state.collapsed;
    el["detail-toggle"].querySelector("span").hidden = !state.collapsed;
    el["detail-toggle"].setAttribute("aria-expanded", !state.collapsed);
    el["detail-toggle"].title = state.collapsed ? "展开" : "收起分类菜单";
  };
  updateMenu();
  el["detail-toggle"].onclick = () => {
    state.collapsed = !state.collapsed;
    updateMenu();
  };
  el["bag-filter"].onclick = el["skill-filter"].onclick = () => toggleFilter(!state.filtering);
  el["clear-filter"].onclick = () => {
    state.filters[group()] = {};
    state.page = 0;
    refresh();
  };
  el["finish-filter"].onclick = () => toggleFilter(false);
  return refresh;
}
