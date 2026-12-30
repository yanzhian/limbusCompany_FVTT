import { confirmAction } from "../helpers/system-dialog.mjs";
import { Application } from "../helpers/sheet-bases.mjs";
/**
 * csv-import-dialog.mjs — 物品批量导入对话框（CSV / TSV / Excel 复制粘贴）
 *
 * 流程：选择物品类型 → 选文件或直接粘贴表格 → 预览 + 校验 → 导入到
 * 世界物品列表或某个合集包。
 *
 * 解析/转换逻辑全在 helpers/csv-import.mjs，这里只负责界面与落库。
 */

import {
  parseDelimited,
  buildItemData,
  buildTemplateCSV,
  listAvailableColumns,
  UPDATE_FLAG,
} from "../helpers/csv-import.mjs";
import {
  clearAssetIndex,
  fillMissingImages,
  fillMissingImagesForUpdates,
} from "../helpers/asset-lookup.mjs";
import { clearItemIndex, resolvePendingRefs } from "../helpers/item-lookup.mjs";

const PREVIEW_ROWS = 25;
const lineOf = message => Number(/^第 (\d+) 行/.exec(message)?.[1]) || null;

// 行号与 buildItemData 的逻辑行号一致，首行为列头，单元格内换行不增加行号。
function previewTable(rows, errors, page, locate) {
  const table = document.createElement("table");
  table.className = "csvi-preview";
  const head = table.createTHead().insertRow();
  const body = table.createTBody();
  const first = 1 + page * PREVIEW_ROWS;
  const visible = rows.slice(first,first + PREVIEW_ROWS);
  const width = Math.max(rows[0].length,...visible.map(row => row.length));
  const bad = new Set(errors.map(lineOf));
  for (let i = -1; i < width; i++) {
    const th = document.createElement("th");
    th.scope = "col";
    th.textContent = i < 0 ? "行" : rows[0][i] || `列 ${i+1}`;
    th.title = th.textContent;
    head.append(th);
  }
  visible.forEach((values,index) => {
    const n = first + index + 1;
    const row = body.insertRow();
    row.dataset.line = n;
    row.classList.toggle("has-errors",bad.has(n));
    const number = document.createElement("button");
    number.type = "button";
    number.textContent = n;
    number.title = `在输入区选中第 ${n} 行`;
    number.addEventListener("click", () => locate(n));
    row.insertCell().append(number);
    for (let i = 0; i < width; i++) {
      const td = row.insertCell();
      const value = values[i] ?? "";
      td.textContent = value;
      if (value) td.title = value;
    }
  });
  body.addEventListener("click", e => {
    if (e.target.closest("button")) return;
    const row = e.target.closest("tr");
    row?.classList.toggle("is-expanded");
  });
  return table;
}

/**
 * 覆盖导入时**不**碰的字段。
 *
 * 激活效果（Activity）是在 Foundry 的效果触发编辑器里一条条编出来的，
 * 表格里根本表达不了；覆盖时要是把它一起写掉，等于每次改个价格就把效果清空。
 * 三处都要挡：顶层、E.G.O 侵蚀形态、训练等级各阶。
 */
function stripActivities(data) {
  const sys = data?.system;
  if (!sys) return data;
  delete sys.activities;
  if (sys.corrode) delete sys.corrode.activities;
  if (sys.trainForms) {
    for (const k of Object.keys(sys.trainForms)) {
      if (sys.trainForms[k] && typeof sys.trainForms[k] === "object") {
        delete sys.trainForms[k].activities;
      }
    }
  }
  return data;
}

/** 找出目标里同名同类型的已有物品；返回 null 表示没有 */
function findExisting(collection, data) {
  const name = String(data.name ?? "").trim();
  const hits = collection.filter(i => i.name === name && i.type === data.type);
  return hits.length ? hits : null;
}

export class CSVImportDialog extends Application {

  /* ─── 单例 ────────────────────────────────────────────────────────── */

  static _instance = null;

  static open(itemType) {
    if (!game.user.isGM) { ui.notifications?.warn("仅 GM 可批量导入物品。"); return; }
    CSVImportDialog._instance ??= new CSVImportDialog();
    if (CSVImportDialog._instance.rendered) {
      CSVImportDialog._instance.bringToTop();
      return CSVImportDialog._instance;
    }
    CSVImportDialog._instance.itemType = itemType ?? "equipment";
    CSVImportDialog._instance.render(true);
    return CSVImportDialog._instance;
  }

  /* ─── 默认选项 ───────────────────────────────────────────────────── */

  static get defaultOptions() {
    return foundry.utils.mergeObject(super.defaultOptions, {
      id:        "limbus-csv-import",
      title:     "批量导入物品",
      template:  "systems/limbusCompany_FVTT/templates/apps/csv-import.hbs",
      width:     Math.min(940, (globalThis.innerWidth || 1024) - 32),
      height:    Math.min(676, (globalThis.innerHeight || 768) - 40),
      resizable: true,
      classes:   ["limbuscompany", "csv-import"],
    });
  }

  /* ─── 实例状态 ───────────────────────────────────────────────────── */

  constructor(...args) {
    super(...args);
    this.itemType   = "equipment";
    this.rawText    = "";
    this.fileName   = "";
    this.target     = "world";   // "world" | 合集包 collection id
    this._busy      = false;
    /** @type {{items:object[], errors:string[], warnings:string[], rows:string[][], ranges: {start:number,end:number}[]}|null} */
    this._parsed = null;
  }

  /* ─── 数据准备 ───────────────────────────────────────────────────── */

  getData() {
    const typeLabels = {
      equipment: "装备", skill: "技能", consumable: "消耗品", material: "材料",
      container: "容器", skillbook: "技能书", recipebook: "配方表", panic: "恐慌卡", background: "背景",
    };
    const types = Object.keys(CONFIG.Item?.dataModels ?? typeLabels).map(t => ({
      value:    t,
      label:    typeLabels[t] ?? t,
      selected: t === this.itemType,
    }));

    // 可写入的物品合集包
    const packs = game.packs
      .filter(p => p.documentName === "Item" && !p.locked)
      .map(p => ({
        value:    p.collection,
        label:    `${p.metadata.label}（${p.metadata.packageName}）`,
        selected: this.target === p.collection,
      }));

    // 重绘时若原合集已锁定或移除，保留失效目标，避免误导入世界物品。
    if (this.target !== "world" && !packs.some(pack => pack.selected)) {
      packs.push({ value: this.target, label: "原合集不可用，请重新选择", selected: true, disabled: true });
    }
    return { types, packs, targetWorld: this.target === "world", fileName: this.fileName, rawText: this.rawText };
  }

  _parse() {
    this._parsed = null;
    if (!this.rawText.trim()) return;
    try {
      const ranges = [];
      const rows = parseDelimited(this.rawText, undefined, ranges);
      const { items, errors, warnings } = buildItemData(rows, this.itemType);
      this._parsed = { rows, items, errors, warnings, ranges };
    } catch (error) {
      console.error("limbusCompany_FVTT | CSV 解析失败",error);
      this._parsed = {rows:[],ranges:[],items:[],errors:["无法解析表格，请检查列头和数据格式。"],warnings:[]};
    }
  }

  activateListeners(html) {
    super.activateListeners(html);
    const paste = html.find(".csvi-paste")[0];
    const root = paste.closest(".csvi-body");
    const q = key => root.querySelector(".csvi-" + key);
    const wrap = q("preview-wrap");
    const submit = q("import");
    const file = q("file");
    let page = 0, view = "table", timer, readId = 0;
    const fold = collapsed => {
      paste.hidden = collapsed;
      q("fold").setAttribute("aria-expanded",!collapsed);
    };
    const locate = n => {
      const range = this._parsed?.ranges[n - 1];
      if (!range) return;
      fold(false);
      paste.focus({ preventScroll: true });
      paste.setSelectionRange(range.start, range.end);
      const lines = paste.value.slice(0, range.start).split("\n").length - 1;
      const height = parseFloat(getComputedStyle(paste).lineHeight);
      paste.scrollTop = (lines + 1) * height - paste.clientHeight / 2;
      paste.scrollLeft = 0;
      paste.scrollIntoView({ block: "nearest" });
    };
    const draw = (next = "table", focusRow = null) => {
      view = next;
      const {rows,items,errors,warnings} = this._parsed ?? {rows:[],items:[],errors:[],warnings:[]};
      const size = Math.max(0,rows.length-1);
      const pages = Math.ceil(size/PREVIEW_ROWS);
      page = Math.max(0,Math.min(page,pages-1));
      const issues = q("issues");
      const summary = [errors.length && `${errors.length} 个错误`,warnings.length && `${warnings.length} 条提示`].filter(Boolean);
      issues.hidden = !summary.length || view !== "table";
      issues.textContent = summary.join(" · ")+"  ›";
      issues.classList.toggle("has-errors",!!errors.length);
      q("back").hidden = view === "table";
      q("toggle-columns").setAttribute("aria-pressed",view === "columns");
      q("heading").textContent = {table:"导入预览",columns:"列头说明",issues:"校验结果"}[view];
      q("dimensions").textContent = view === "table" && rows.length ? `${size} 行 · ${rows[0].length} 列` : "";
      q("pages").hidden = pages < 2 || view !== "table";
      q("pages").querySelector("span").textContent = `${page+1} / ${pages}`;
      q("prev").disabled = !page;
      q("next").disabled = page+1 >= pages;
      q("filename").textContent = this.fileName;
      q("filename").title = this.fileName;
      q("clear").disabled = !paste.value;
      submit.disabled = !items.length || this._busy;
      submit.querySelector("span").textContent = items.length ? `导入 ${items.length} 个物品` : "导入物品";
      const status = q("status");
      status.classList.toggle("has-errors",!!errors.length);
      status.textContent = errors.length ? errors[0] : warnings.length ? warnings[0].replaceAll("**","")
        : items.length ? "校验通过 · 点行号定位原文，点内容展开" : rows.length ? "请在列头下方填写数据" : "支持 CSV、TSV 和 Excel 复制粘贴";
      status.title = status.textContent;

      // 所有来自表格的内容都作为纯文本显示，保留引号、多行描述和尖括号。
      wrap.replaceChildren();
      wrap.scrollTop = 0;
      wrap.scrollLeft = 0;
      if (view === "columns") {
        const note = document.createElement("p");
        note.textContent = "按列名匹配，顺序可调整。类型列可混填，留空使用默认类型。「完成」为真时覆盖同名同类型物品，保留激活效果。";
        const list = document.createElement("dl");
        for (const {header,note} of listAvailableColumns(this.itemType)) {
          const term = document.createElement("dt"), desc = document.createElement("dd");
          term.textContent = header;
          desc.textContent = note.replaceAll("**","") || "按模板填写";
          list.append(term,desc);
        }
        wrap.append(note,list);
      } else if (view === "issues") {
        for (const messages of [errors,warnings]) {
          for (const msg of messages) {
            const n = lineOf(msg);
            const el = document.createElement(n ? "button" : "p");
            el.className = messages === errors ? "csvi-error" : "csvi-warn";
            el.textContent = msg.replaceAll("**","");
            if (n) {
              el.type = "button";
              el.title = "定位原文和预览中的这一行";
              el.addEventListener("click", () => {
                page = Math.floor((n-2)/PREVIEW_ROWS);
                draw("table",n);
              });
            }
            wrap.append(el);
          }
        }
      } else if (!rows.length) {
        const empty = document.createElement("div");
        empty.className = "gm-empty";
        empty.textContent = errors[0] || "粘贴或选择文件后，这里会自动显示预览";
        wrap.append(empty);
      } else {
        const table = previewTable(rows, errors, page, locate);
        wrap.append(table);
        const row = focusRow && table.querySelector(`[data-line="${focusRow}"]`);
        if (row) {
          locate(focusRow);
          row.classList.add("is-focused");
          wrap.scrollTop = row.offsetTop - wrap.clientHeight/2;
        }
      }
    };
    const refresh = (resetPage = true) => {
      clearTimeout(timer);
      const keepPosition = !resetPage && view === "table";
      const { scrollTop, scrollLeft } = wrap;
      if (resetPage) page = 0;
      this._parse();
      draw();
      if (keepPosition) wrap.scrollTo(scrollLeft, scrollTop);
    };
    const setData = (text,name = "") => {
      fold(false);
      this.fileName = name;
      paste.value = text;
      this.rawText = paste.value;
      paste.setSelectionRange(0,0);
      paste.scrollTop = paste.scrollLeft = 0;
      refresh();
    };
    q("type").addEventListener("change", e => {
      this.itemType = e.target.value;
      refresh();
    });
    q("target").addEventListener("change", e => { this.target = e.target.value; });
    q("fold").addEventListener("click", () => fold(!paste.hidden));
    q("clear").addEventListener("click", () => {
      readId++;
      setData("");
      paste.focus();
    });
    q("choose").addEventListener("click", () => file.click());
    const read = async source => {
      if (this._busy) return;
      const current = ++readId;
      submit.disabled = true;
      try {
        const text = source ? await source.text() : await navigator.clipboard.readText();
        if (current !== readId || !root.isConnected || this._busy) return;
        if (!text.trim()) return ui.notifications.warn(source ? "文件为空。" : "剪贴板中没有文本。");
        setData(text,source?.name);
      } catch (error) {
        if (current !== readId || !root.isConnected) return;
        if (source) return ui.notifications.error("读取文件失败，请检查文件后重试。");
        fold(false);
        paste.focus();
        paste.select();
        q("status").textContent = "无法读取剪贴板，请直接按 Ctrl + V 或 ⌘ + V 粘贴。";
      } finally {
        if (current === readId) submit.disabled = this._busy || !this._parsed?.items.length;
      }
    };
    q("clipboard").addEventListener("click", () => read());
    file.addEventListener("change", () => {
      const source = file.files?.[0];
      file.value = "";
      if (source) void read(source);
    });
    const zone = q("dropzone");
    zone.addEventListener("dragover", e => {
      if (!e.dataTransfer.types.includes("Files")) return;
      e.preventDefault();
      zone.classList.add("is-over");
    });
    zone.addEventListener("dragleave", e => {
      if (!zone.contains(e.relatedTarget)) zone.classList.remove("is-over");
    });
    zone.addEventListener("drop", e => {
      zone.classList.remove("is-over");
      const source = e.dataTransfer.files?.[0];
      if (!source) return;
      e.preventDefault();
      e.stopPropagation();
      void read(source);
    });
    // 不替换输入节点，避免光标跳动、输入法中断和失焦重绘吞掉点击。
    paste.addEventListener("input", e => {
      readId++;
      this.rawText = paste.value;
      this.fileName = "";
      clearTimeout(timer);
      submit.disabled = true;
      q("clear").disabled = !paste.value;
      if (!paste.value) refresh();
      else if (e.inputType === "insertFromPaste") refresh(paste.selectionStart === paste.value.length);
      else timer = setTimeout(() => refresh(false), 150);
    });
    q("template").addEventListener("click", () => {
      const save = foundry.utils.saveDataToFile ?? globalThis.saveDataToFile;
      save(buildTemplateCSV(this.itemType),"text/csv;charset=utf-8",`${this.itemType}-模板.csv`);
    });
    q("toggle-columns").addEventListener("click", () => draw(view === "columns" ? "table" : "columns"));
    q("issues").addEventListener("click", () => draw("issues"));
    q("back").addEventListener("click", () => draw());
    q("next").addEventListener("click", () => { page++; draw(); });
    q("prev").addEventListener("click", () => { page--; draw(); });
    submit.addEventListener("click", async () => {
      if (this._busy || !game.user.isGM) return;
      readId++;
      clearTimeout(timer);
      this._busy = true;
      root.inert = true;
      submit.disabled = true;
      submit.querySelector("span").textContent = "正在核对…";
      try {
        if (await this._onImport()) setData("");
      } catch (error) {
        console.error("limbusCompany_FVTT | CSV 导入失败",error);
        ui.notifications.error("导入中断，请检查目标和控制台。");
      } finally {
        this._busy = false;
        root.inert = false;
        draw();
      }
    });
    refresh();
    // V1 的监听可能在窗口挂载之前绑定，等待下一帧后再接收 Ctrl+V。
    if (!this.rawText) requestAnimationFrame(() => {
      if (root.isConnected && !root.contains(document.activeElement) && !paste.value) {
        paste.focus({ preventScroll: true });
      }
    });
  }

  /* ─── 关闭时清理单例 ─────────────────────────────────────────────── */

  async close(options = {}) {
    CSVImportDialog._instance = null;
    return super.close(options);
  }

  /* ─── 执行导入 ───────────────────────────────────────────────────── */

  async _onImport() {
    this._parse();
    const all = this._parsed?.items ?? [];
    if (!all.length) { ui.notifications.warn("没有可导入的数据。"); return; }

    const target = this.target;
    const isPack = target !== "world";
    const pack   = isPack ? game.packs.get(target) : null;
    if (isPack && (!pack || pack.locked || pack.documentName !== "Item")) { ui.notifications.error("目标物品合集不存在或已锁定。"); return; }
    const targetLabel = isPack ? pack.metadata.label : "世界物品列表";

    // 覆盖需要先知道目标里有什么。合集包的索引不含 type，得把文档载出来。
    const existing = isPack ? await pack.getDocuments() : Array.from(game.items);

    // ── 分流：标了「完成」的去覆盖，其余新建；覆盖但找不到的退回新建 ──
    const toCreate = [];
    const updates  = [];          // { doc, data }
    const dupes    = [];
    for (const raw of all) {
      const data = foundry.utils.deepClone(raw);
      const wantUpdate = !!data[UPDATE_FLAG];
      delete data[UPDATE_FLAG];                     // 不能写进文档

      if (!wantUpdate) { toCreate.push(data); continue; }

      const hits = findExisting(existing, data);
      if (!hits) { toCreate.push(data); continue; } // 标了完成但世界里还没有 → 新建
      if (hits.length > 1) dupes.push(`${data.name}（${hits.length} 个）`);
      stripActivities(data);
      delete data.type;                             // 类型不可改，避免误伤
      updates.push({ doc: hits[0], data });
    }

    // ── 按名字解析物品引用（背景的初始物品 / 等级奖励）──
    // 放在图片之前：解析不到的名字要能拦下这次导入让人先补物品。
    clearItemIndex();
    const refWarn = [];
    // 覆盖那批要连 doc 一起传：配方表是「合并进已有的书」，得看得到原有配方
    const refCount = (await resolvePendingRefs(toCreate, refWarn))
                   + (await resolvePendingRefs(updates, refWarn));

    // ── 没填「图片」列的，按物品名去 assets/ 里捞一张同名图 ──
    // 覆盖的那批只在原物品还是默认图标时才补，玩家自己换过的图不动。
    clearAssetIndex();
    const imgFilled = (await fillMissingImages(toCreate))
                    + (await fillMissingImagesForUpdates(updates));

    const escape = value => foundry.utils.escapeHTML(String(value));
    const lines = [];
    if (toCreate.length) lines.push(`新建 <b>${toCreate.length}</b> 个`);
    if (updates.length)  lines.push(`覆盖 <b>${updates.length}</b> 个已有物品`);
    const ok = await confirmAction({
      title:   "确认批量导入",
      content: `<p>目标：<b>${escape(targetLabel)}</b></p><p>${lines.join("，")}。</p>`
             + (this._parsed.errors.length
                 ? `<p>发现 ${this._parsed.errors.length} 个错误，只会导入通过校验的物品。</p>` : "")
             + (refCount
                 ? `<p style="color:#8a9a5b">已按名字解析到 <b>${refCount}</b> 个物品引用。</p>` : "")
             + (refWarn.length
                 ? `<p style="color:#b06a4a">${refWarn.map(escape).join("<br>")}</p>` : "")
             + (imgFilled
                 ? `<p style="color:#8a9a5b">已按物品名自动匹配到 <b>${imgFilled}</b> 张图片。</p>` : "")
             + (updates.length
                 ? `<p style="color:#b06a4a">覆盖会按表格重写这些物品的字段，`
                   + `但<b>不会</b>动它们的激活效果。</p>` : "")
             + (dupes.length
                 ? `<p style="color:#b06a4a">同名多份，只覆盖第一个：`
                   + `${dupes.map(escape).join("、")}</p>` : ""),
      defaultYes: false,
    });
    if (!ok) return;
    if (isPack && (pack.locked || game.packs.get(target) !== pack)) {
      ui.notifications.error("目标物品合集已变更，请重新选择。");
      return;
    }

    if (toCreate.length) {
      await Item.createDocuments(toCreate, isPack ? { pack: target } : {});
    }
    // 逐个更新：合集包文档不能用 Item.updateDocuments 批量按 id 走世界集合
    for (const { doc, data } of updates) await doc.update(data);

    const done = [];
    if (toCreate.length) done.push(`新建 ${toCreate.length}`);
    if (updates.length)  done.push(`覆盖 ${updates.length}`);
    ui.notifications.info(`已导入到「${targetLabel}」：${done.join("，")}。`);
    return true;
  }
}
