import { AttackVFX } from "../helpers/vfx/attack-vfx.mjs";
import { appendEffect, effectOptions, effectRef, loadEffect } from "../helpers/vfx/lab-library.mjs";
import { MAX_PROJECT_BYTES, parseProject } from "../helpers/vfx/lab-project.mjs";
import { prepareRenderer } from "../helpers/vfx/lab-renderer.mjs";

export function bindSkillVfx(sheet, html, category) {
  const { item } = sheet;
  html.find(".vfx-edit-toggle").on("click", () => {
    sheet._vfxExpanded = !sheet._vfxExpanded;
    sheet._scrollToVfx = sheet._vfxExpanded ? "open" : null;
    sheet.render(false);
  });
  if (!sheet._vfxExpanded) return;

  const panel = html.find(".skill-vfx-panel")[0];
  if (!panel) return;
  if (sheet._scrollToVfx) {
    const appended = sheet._scrollToVfx === "append";
    sheet._scrollToVfx = null;
    requestAnimationFrame(() => {
      const target = appended ? panel.querySelector(".vfx-import") ?? panel : panel;
      target.scrollIntoView({ block: "nearest" });
    });
  }

  const preview = panel.querySelector(".vfx-preview");
  preview.title = "按当前技能的抽取规则预览一次";
  preview.addEventListener("click", async () => {
    preview.disabled = true;
    try {
      const ref = effectRef(item);
      const fx = await loadEffect(ref, category, item);
      const cv = panel.querySelector("canvas");
      if (fx) await playPreview(cv, fx);
      else await playLegacyPreview(cv, category, ref.roll);
    } catch (err) {
      ui.notifications.error("无法预览特效：" + err.message);
    } finally {
      preview.disabled = false;
    }
  });

  const editable = () => sheet.isEditable && !sheet.isLocked;
  if (!editable()) return;
  const append = async entry => {
    if (!editable()) return;
    const pool = item.toObject().system.vfxProjects ?? [];
    const id = (entry.presetId ? "preset-" : "custom-") + foundry.utils.randomID();
    sheet._scrollToVfx = "append";
    await item.update({
      "system.vfxProjects": appendEffect(pool, entry, id),
      "system.vfxId": "legacy",
    });
  };

  const select = panel.querySelector(".vfx-preset");
  select.value = "legacy";
  select.addEventListener("change", async event => {
    // 这是追加动作，不随整张表单提交或覆盖现有列表。
    event.stopPropagation();
    const option = effectOptions.find(o => o.id === select.value);
    select.value = "legacy";
    if (!option || option.id === "legacy") return;
    select.disabled = true;
    try {
      await append({ presetId: option.id, name: option.name, json: "" });
    } catch (err) {
      ui.notifications.error("模板添加失败：" + err.message);
    } finally {
      select.disabled = !editable();
    }
  }, { capture: true });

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
        const name = file.name.replace(/\.json$/i, "").trim() || "自定义特效";
        await append({ name, json });
      } catch (err) {
        ui.notifications.error("特效导入失败：" + err.message);
      }
    };
    input.click();
  });

  html.find(".vfx-delete").on("click", async event => {
    const id = event.currentTarget.dataset.id;
    const ok = await Dialog.confirm({ title: "删除特效", content: "<p>确定从当前技能移除此项？清空列表后将使用原版随机招式。</p>" });
    if (!ok || !editable()) return;
    const projects = item.toObject().system.vfxProjects ?? [];
    await item.update({ "system.vfxProjects": projects.filter(p => p.id !== id), "system.vfxId": "legacy" });
  });
}

async function playLegacyPreview(cv, category, roll) {
  cv.hidden = false;
  cv.scrollIntoView({ block: "nearest" });
  const engine = new AttackVFX(cv);
  try {
    engine.play(category, cv.clientWidth / 2, cv.clientHeight / 2, roll);
    while (cv.isConnected && engine.raf) await new Promise(requestAnimationFrame);
  } finally {
    engine.destroy();
    cv.hidden = true;
  }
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
