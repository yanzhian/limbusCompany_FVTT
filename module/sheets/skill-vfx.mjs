import { effectRef, loadEffect } from "../helpers/vfx/lab-library.mjs";
import { MAX_PROJECT_BYTES, parseProject } from "../helpers/vfx/lab-project.mjs";
import { prepareRenderer } from "../helpers/vfx/lab-renderer.mjs";

export function bindSkillVfx(sheet, html, category) {
  const { item } = sheet;
  html.find(".vfx-edit-toggle").on("click", () => {
    sheet._vfxExpanded = !sheet._vfxExpanded;
    sheet._scrollToVfx = sheet._vfxExpanded;
    sheet.render(false);
  });
  if (!sheet._vfxExpanded) return;

  const panel = html.find(".skill-vfx-panel")[0];
  if (!panel) return;
  if (sheet._scrollToVfx) {
    sheet._scrollToVfx = false;
    requestAnimationFrame(() => panel.scrollIntoView({ block: "nearest" }));
  }

  const preview = panel.querySelector(".vfx-preview");
  preview.disabled = item.system.vfxId === "legacy";
  if (preview.disabled) preview.title = "预览仅适用于 VFX LAB 特效";
  preview.addEventListener("click", async () => {
    preview.disabled = true;
    try {
      const fx = await loadEffect(effectRef(item), category, item);
      if (fx) await playPreview(panel.querySelector("canvas"), fx);
    } catch (err) {
      ui.notifications.error("无法预览特效：" + err.message);
    } finally {
      preview.disabled = false;
    }
  });

  const editable = () => sheet.isEditable && !sheet.isLocked;
  if (!editable()) return;
  html.find(".vfx-import").on("click", () => {
    // 文件选择器不放进 ItemSheet 表单，避免 Foundry 把文件变更当成整卡提交。
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".json,application/json";
    input.onchange = async () => {
      const file = input.files[0];
      if (!file) return;
      try {
        if (file.size > MAX_PROJECT_BYTES) throw Error("单个工程不能超过 8 MiB");
        const json = await file.text();
        const project = parseProject(json);
        await prepareRenderer(project); // 解码失败时不改卡
        if (!editable()) return;
        const projects = item.toObject().system.vfxProjects ?? [];
        const base = file.name.replace(/\.json$/i, "").trim() || "自定义特效";
        let name = base;
        for (let i = 2; projects.some(p => p.name === name); i++) name = base + " (" + i + ")";
        const id = "custom-" + foundry.utils.randomID();
        projects.push({ id, name, json });
        await item.update({ "system.vfxProjects": projects, "system.vfxId": id });
      } catch (err) {
        ui.notifications.error("特效导入失败：" + err.message);
      }
    };
    input.click();
  });

  html.find(".vfx-delete").on("click", async event => {
    const id = event.currentTarget.dataset.id;
    const ok = await Dialog.confirm({ title: "删除特效", content: "<p>确定从当前技能删除此工程？若正在使用，将恢复自动匹配。</p>" });
    if (!ok || !editable()) return;
    const projects = item.toObject().system.vfxProjects ?? [];
    const changes = { "system.vfxProjects": projects.filter(p => p.id !== id) };
    if (item.system.vfxId === id) changes["system.vfxId"] = "auto";
    await item.update(changes);
  });
}

async function playPreview(cv, fx) {
  cv.hidden = false;
  cv.scrollIntoView({ block: "nearest" });
  const ctx = cv.getContext("2d");
  const scale = cv.width / 1000;
  const start = performance.now();
  while (cv.isConnected) {
    const t = await new Promise(requestAnimationFrame) - start;
    ctx.setTransform(scale, 0, 0, scale, cv.width / 2, cv.height / 2);
    ctx.clearRect(-500, -250, 1000, 500);
    ctx.beginPath();
    ctx.arc(0, 0, fx.size / 2, 0, 2 * Math.PI);
    ctx.strokeStyle = "#91f9ff";
    ctx.stroke();
    // 结束后保留命中画面，方便确认相对位置。
    fx.render(ctx, t >= 1000 ? Math.min(999, fx.hit + 60) : t, scale);
    if (t >= 1000) break;
  }
}
