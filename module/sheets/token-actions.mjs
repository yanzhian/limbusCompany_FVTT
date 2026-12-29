import { isUnit } from "../helpers/actor-types.mjs";
import { activityCatalog } from "../activity-editor/catalog.mjs";
import { resolveBuffMeta } from "../helpers/buff-display.mjs";
import { currentBuffStacks } from "../helpers/token-buff-effects.mjs";
import { actionSet, TokenActions } from "../helpers/token-actions.mjs";

import { setupEditor } from "../../tools/knockback-preview/editor.mjs";
import { baseSlot } from "../../tools/knockback-preview/actions.mjs";
import { makeSprite } from "../../tools/knockback-preview/library.mjs";

const key = "flags.limbusCompany_FVTT.tokenActions";
const fixed = ["move", "dodge", "hurt", "guard", "hit"];

async function editorFile(name) {
  const response = await fetch(new URL("../../tools/knockback-preview/" + name, import.meta.url));
  if (!response.ok) throw Error("无法读取 Token 动作界面");
  return response.text();
}

// Local drops stay private until Save. Only server paths go into Token flags.
async function serverPath(source, Picker) {
  if (!source?.startsWith("data:")) return source || "";
  const blob = await (await fetch(source)).blob();
  const file = new File([blob], "action-" + foundry.utils.randomID() + "." + blob.type.split("/")[1], {
    type: blob.type,
  });
  const result = await Picker.upload("data", "worlds/" + game.world.id, file, {}, { notify: false });
  if (!result?.path) throw Error("上传失败，请检查文件上传权限或从文件选择器选择已有素材");
  return result.path;
}

async function openActions(doc, actor) {
  if (document.querySelector("lc-token-actions")) return;
  const prototype = doc === actor.prototypeToken || doc.parent === actor;
  const set = actionSet(doc);
  const attacks = Array.isArray(set.attacks) && set.attacks.length ? set.attacks : [null];
  const idle = doc.texture?.src || actor.img;
  const Picker = foundry.applications?.apps?.FilePicker?.implementation ?? FilePicker;
  const [html, base, css] = await Promise.all(["editor.html", "display.css", "editor.css"].map(editorFile));
  const rows = await Promise.all(
    [{ src: idle }, ...fixed.map((k) => set[k]), ...attacks].map(async (row) => {
      const source = row?.src || null;
      const slot = { ...baseSlot(), source };
      for (const k of ["scale", "x", "y", "flip", "speed"]) slot[k] = row?.[k] ?? slot[k];
      try {
        slot.image = await makeSprite(source, 0, true);
      } catch {
        ui.notifications.warn("无法预览动作素材 " + source);
      }
      return slot;
    }),
  );
  const buffs = activityCatalog().buffs;
  for (const buff of actor.system?.buffs ?? []) {
    const { type, label, icon } = resolveBuffMeta(buff);
    if (type && !buffs.some((b) => b.key === type)) buffs.push({ key: type, label, icon: buff.icon ? icon : "" });
  }
  const buffEffects = (Array.isArray(set.buffEffects) ? set.buffEffects : []).map(({ src, ...row }) => ({
    ...baseSlot(), behind: true, ...row, source: src,
  }));
  const mount = document.createElement("lc-token-actions");
  const root = mount.attachShadow({ mode: "open" });
  root.innerHTML = `<style>${base.replace(":root", ":host")} ${css}
    :host {position:fixed;inset:0;z-index:var(--lc-z);background:#050303ad;pointer-events:auto;font:600 15px/1.4 var(--interface)}
    #wardrobe {position:absolute;inset:0;margin:auto;user-select:none}
    #role-switch {color:#ffd794;max-width:40%;overflow:hidden;white-space:nowrap}
    button:disabled {opacity:.45;cursor:default}
  </style>${html}`;
  const box = root.querySelector("#wardrobe");
  const name = doc.name || actor.name;
  root.querySelector("#role-switch").textContent = name;
  root.querySelector("#restore-set").textContent = "撤销更改";
  root.querySelector("#apply-set").textContent = "保存动作";
  const pickLocal = document.createElement("button");
  pickLocal.id = "local-image";
  pickLocal.textContent = "本地导入";
  pickLocal.onclick = () => root.querySelector("#image-one").click();
  root.querySelector("#replace-image").after(pickLocal);
  const z = Math.max(
    100,
    ...Array.from(
      document.querySelectorAll(".application,.app"),
      (el) => Number(getComputedStyle(el).zIndex) || 0,
    ),
  );
  mount.style.setProperty("--lc-z", z + 1);
  mount.onkeydown = (e) => {
    e.stopPropagation();
    if (e.key === "Escape" && !box.inert) box.close();
  };
  document.body.append(mount);
  setupEditor(
    { art: [{ set: rows }] },
    { isPlaying: () => false, play() {} },
    {
      box,
      name,
      unit: 2,
      buffs,
      buffEffects,
      stacks: (key) => currentBuffStacks(actor.system?.buffs, key),
      close: () => mount.remove(),
      pick(current, callback, allowVideo) {
        new Picker({
          type: allowVideo ? "imagevideo" : "image",
          current: current && !current.startsWith("data:") ? current : idle,
          callback,
        }).render(true);
      },
      async save(slots, effects) {
        const data = { attacks: [], buffEffects: [] };
        for (const { source, ...options } of effects) {
          data.buffEffects.push({ ...options, src: await serverPath(source, Picker) });
        }
        for (const [i, { image, source, ...options }] of slots.slice(1).entries()) {
          const slot = { ...options, src: await serverPath(source, Picker) };
          if (i < fixed.length) data[fixed[i]] = slot;
          else if (slot.src) data.attacks.push(slot);
        }
        if (prototype) await actor.update({ ["prototypeToken." + key]: data });
        else await doc.update({ [key]: data });
        if (!prototype && doc.object) TokenActions.warm(doc.object);
      },
    },
  )();
}
export function registerTokenActions() {
  TokenActions.init();
  function attach(app, html) {
    const root = html?.querySelector ? html : html?.[0];
    const doc = app.document ?? app.token ?? app.object;
    const actor = doc?.actor ?? app.actor ?? doc?.parent;
    if (!doc || !isUnit(actor) || app.isEditable === false || !actor.isOwner || !root?.querySelector) return;
    if (root.querySelector(".lc-edit-actions")) return;
    const control = root.querySelector('[name="texture.src"]') ?? root.querySelector('[name="name"]');
    const group = control?.closest(".form-group");
    if (!group) return;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "lc-edit-actions";
    button.innerHTML = '<i class="fas fa-person-running"></i> Token 动作';
    button.onclick = () => openActions(doc, actor).catch((error) => ui.notifications.error(error.message));
    group.after(button);
  }
  Hooks.on("renderTokenConfig", attach);
  Hooks.on("renderPrototypeTokenConfig", attach);
}
