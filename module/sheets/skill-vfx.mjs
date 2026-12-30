import { confirmAction } from "../helpers/system-dialog.mjs";
import { checkVideoPath } from "../helpers/vfx/skill-video.mjs";
import { editSkillVideo } from "./skill-video-editor.mjs";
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
      const target = appended ? panel.querySelector(".activity-row:last-child") ?? panel : panel;
      target.scrollIntoView({ block: "nearest" });
    });
  }

  const previews = panel.querySelectorAll(".vfx-preview, .vfx-play");
  const getRow = button => {
    const id = button.closest(".activity-row")?.dataset.id;
    return item.system.vfxProjects?.find(p => p.id === id);
  };
  for (const button of previews) button.addEventListener("click", async () => {
    const row = getRow(button);
    const ref = row ? { id: row.presetId || row.id, uuid: item.uuid } : effectRef(item);
    for (const b of previews) b.disabled = true;
    let fx;
    try {
      fx = await loadEffect(ref, category, item);
      const cv = panel.querySelector("canvas");
      if (!cv.isConnected) return;
      if (fx) await playPreview(cv, fx);
      else await playLegacyPreview(cv, category, ref.roll);
    } catch (err) {
      ui.notifications.error("无法预览特效：" + err.message);
    } finally {
      fx?.dispose?.();
      for (const b of previews) b.disabled = false;
    }
  });

  const editable = () => sheet.isEditable && !sheet.isLocked;
  if (!editable()) return bindFileDrop(panel, () => ui.notifications.warn("请先解锁技能卡"));
  const append = async entry => {
    if (!editable()) throw Error("请先解锁技能卡");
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

  const picker = () => foundry.applications?.apps?.FilePicker?.implementation ?? FilePicker;
  function editVideo(source, row) {
    let src = typeof source === "string" ? source : null;
    const name = row?.name ?? videoName(source);
    return editSkillVideo(source, { name, webm: row?.webm }, async video => {
      if (!editable()) throw Error("请先解锁技能卡");
      if (row) {
        const pool = item.toObject().system.vfxProjects ?? [];
        const target = pool.find(p => p.id === row.id);
        if (target?.webm?.src !== row.webm.src) throw Error("特效已被移除或更换，请重新打开");
        target.webm = video;
        await item.update({ "system.vfxProjects": pool });
      } else {
        if (!src) {
          const file = new File([source], "skill-" + foundry.utils.randomID() + ".webm", { type: "video/webm" });
          const result = await picker().upload("data", "worlds/" + game.world.id, file, {}, { notify: false });
          if (!result?.path) throw Error("上传失败，请检查上传权限或选择服务器文件");
          src = result.path;
        }
        checkVideoPath(src);
        await append({ name, webm: { ...video, src } });
      }
    });
  }

  const run = fn => async (...args) => {
    try {
      if (editable()) await fn(...args);
    } catch (err) {
      ui.notifications.error("无法读取特效：" + err.message);
    }
  };
  const importFile = run(async file => {
    if (/\.webm$/i.test(file.name)) return editVideo(file);
    if (!/\.json$/i.test(file.name)) throw Error("请选择 WebM 视频或特效 JSON 文件");
    if (file.size > MAX_PROJECT_BYTES) throw Error("单个工程不能超过 8 MiB");
    const json = await file.text();
    await prepareRenderer(parseProject(json)); // 解码失败时不改卡
    const name = file.name.replace(/\.json$/i, "").trim() || "自定义特效";
    await append({ name, json });
  });
  function choose(accept) {
    // 文件选择器不放进 ItemSheet 表单，避免 Foundry 把文件变更当成整卡提交。
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.onchange = () => input.files[0] && importFile(input.files[0]);
    input.click();
  }
  panel.querySelector(".vfx-import").onclick = () => choose(".json,application/json");
  panel.querySelector(".vfx-webm").onclick = () => choose(".webm,video/webm");
  panel.querySelector(".vfx-browse").onclick = run(() => {
    const Picker = picker();
    new Picker({ type: "video", callback: run(src => editVideo(src)) }).render(true);
  });
  for (const btn of panel.querySelectorAll(".vfx-adjust")) btn.onclick = run(() => {
    const row = getRow(btn);
    if (row?.webm?.src) return editVideo(row.webm.src, row);
  });

  bindFileDrop(panel, importFile);

  html.find(".vfx-delete").on("click", async event => {
    const id = event.currentTarget.dataset.id;
    const ok = await confirmAction({ title: "删除特效", content: "<p>确定从当前技能移除此项？清空列表后将使用原版随机招式。</p>" });
    if (!ok || !editable()) return;
    const projects = item.toObject().system.vfxProjects ?? [];
    await item.update({ "system.vfxProjects": projects.filter(p => p.id !== id), "system.vfxId": "legacy" });
  });
}

function bindFileDrop(panel, importFile) {
  // 只接收本地文件，不拦截 Foundry 的文档拖动。
  for (const type of ["dragover", "dragleave", "drop"]) panel.addEventListener(type, event => {
    if (type === "dragleave") {
      if (!panel.contains(event.relatedTarget)) panel.classList.remove("dragging");
      return;
    }
    if (!event.dataTransfer?.types.includes("Files")) return;
    event.preventDefault();
    event.stopPropagation();
    panel.classList.toggle("dragging", type === "dragover");
    if (type === "drop") {
      const files = event.dataTransfer.files;
      if (files.length === 1) importFile(files[0]);
      else ui.notifications.warn("请一次拖入一个特效文件");
    }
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
  if (fx.video) await fx.play();
  const start = performance.now();
  while (cv.isConnected) {
    const t = await new Promise(requestAnimationFrame) - start;
    ctx.setTransform(scale, 0, 0, scale, cv.width / 2, cv.height / 2);
    ctx.clearRect(-500, -250, 1000, 500);
    ctx.beginPath();
    ctx.arc(0, 0, fx.size / 2, 0, 2 * Math.PI);
    ctx.strokeStyle = "#91f9ff";
    ctx.stroke();
    // 视频按自身时长播放，JSON 工程保留原有命中定格。
    fx.render(ctx, !fx.video && t >= 1000 ? Math.min(999, fx.hit + 60) : t, scale);
    if (fx.video ? fx.video.ended || t >= fx.duration + 500 : t >= 1000) break;
  }
}

function videoName(source) {
  if (typeof source !== "string") return source.name.replace(/\.webm$/i, "").trim() || "视频特效";
  checkVideoPath(source);
  const name = source.split(/[?#]/)[0].split("/").pop().replace(/\.webm$/i, "");
  try { return decodeURIComponent(name); } catch { return name; }
}
