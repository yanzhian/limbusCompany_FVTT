import { isUnit } from "../helpers/actor-types.mjs";
import { actionSet, TokenActions } from "../helpers/token-actions.mjs";

const key = "flags.limbusCompany_FVTT.tokenActions";
const fixed = [
  ["move", "移动"],
  ["dodge", "闪避"],
  ["hurt", "受伤"],
  ["guard", "防御"],
];

function openActions(doc, actor) {
  const prototype = doc === actor.prototypeToken || doc.parent === actor;
  const set = actionSet(doc);
  const attacks = Array.isArray(set.attacks) ? set.attacks : [];
  const rows = [...fixed.map(([k]) => set[k]), ...(attacks.length ? attacks : [null])].map((row) => ({
    src: row?.src || "",
    scale: row?.scale ?? 100,
    x: row?.x ?? 0,
    y: row?.y ?? 0,
    flip: !!row?.flip,
  }));
  const idle = doc.texture?.src || actor.img;
  const content = `<div class="lc-token-actions">
    <style>
      .lc-token-actions{padding:12px;color:#efcf9d;background:#140f0d;border:1px solid #856239}
      .lc-token-actions .ta-line{display:grid;align-items:center;grid-template-columns:48px 60px minmax(0,1fr) 36px 36px;gap:6px;padding:6px 0;border-bottom:1px solid #64452891}
      .lc-token-actions img{width:46px;height:46px;object-fit:contain;border:none}
      .lc-token-actions button{border:1px solid #a27b48;color:#ffda9f;background:#2a1b11;border-radius:3px;padding:1px 4px;margin:0;height:30px}
      .lc-token-actions button:hover{background:#513318}
      .lc-token-actions input:not([type=checkbox]){min-width:0;width:100%;color:#ffe4bc;background:#261b13;border:1px solid #594027;padding:3px;height:27px}
      .lc-token-actions input::placeholder{color:#ba9b77}
      .lc-token-actions .ta-options{display:flex;align-items:center;gap:6px;grid-column:3/-1;font-size:12px}
      .lc-token-actions .ta-options label{display:flex;align-items:center;gap:3px;white-space:nowrap}
      .lc-token-actions .ta-options input[type=number]{width:52px}
      .lc-token-actions .ta-options button{width:32px}
      .lc-token-actions .ta-list{max-height:54vh;overflow:auto;padding-right:5px}
      .lc-token-actions .ta-idle{display:flex;align-items:center;gap:10px}
      .lc-token-actions .ta-add{margin-top:10px;width:100%}
    </style>
    <div class="ta-idle"><img alt=""><strong>闲置</strong>沿用 Token 图像。动作留空时使用闲置，攻击按顺序轮换。</div>
    <div class="ta-list"></div><button class="ta-add" type="button">＋ 添加攻击</button>
  </div>`;
  new Dialog(
    {
      title: "Token 动作",
      content,
      render(html) {
        const root = (html.querySelector ? html : html[0]).querySelector(".lc-token-actions");
        const list = root.querySelector(".ta-list");
        root.querySelector(".ta-idle img").src = idle;
        function draw() {
          list.replaceChildren();
          rows.forEach((row, i) => {
            const attack = i >= fixed.length;
            const name = attack ? "攻击 " + (i - fixed.length + 1) : fixed[i][1];
            const line = document.createElement("div");
            line.className = "ta-line";
            line.innerHTML = `<img alt=""><strong></strong><input type="text" placeholder="沿用闲置">
            <button type="button" title="选择图片"><i class="fas fa-folder-open"></i></button>
            <button type="button" title="清空">×</button>
            <div class="ta-options"></div>`;
            line.querySelector("strong").textContent = name;
            const input = line.querySelector("input"),
              img = line.querySelector("img");
            const [choose, clear] = line.querySelectorAll("button");
            input.setAttribute("aria-label", name + "图片路径");
            const setPath = (path) => {
              row.src = path.trim();
              input.value = row.src;
              img.src = row.src || idle;
              img.style.opacity = row.src ? "1" : ".4";
            };
            img.onerror = () => {
              img.onerror = null;
              img.src = idle;
              img.style.opacity = ".4";
            };
            setPath(row.src);
            input.oninput = () => {
              row.src = input.value.trim();
            };
            input.onchange = () => setPath(input.value);
            choose.onclick = () => {
              const Picker = foundry.applications?.apps?.FilePicker?.implementation ?? FilePicker;
              new Picker({ type: "image", current: row.src || idle, callback: setPath }).render(true);
            };
            img.onclick = choose.onclick;
            clear.onclick = () => setPath("");
            const opts = line.querySelector(".ta-options");
            for (const [k, title] of [
              ["scale", "大小%"],
              ["x", "X%"],
              ["y", "Y%"],
              ["flip", "翻转"],
            ]) {
              const label = document.createElement("label"),
                field = document.createElement("input");
              label.textContent = title;
              field.type = k === "flip" ? "checkbox" : "number";
              if (k === "flip") field.checked = row[k];
              else {
                field.min = k === "scale" ? 10 : -300;
                field.max = k === "scale" ? 350 : 300;
                field.value = row[k];
              }
              field.oninput = () => {
                row[k] =
                  k === "flip"
                    ? field.checked
                    : Math.max(+field.min, Math.min(+field.max, Number(field.value)));
                img.style.transform = row.flip ? "scaleX(-1)" : "";
              };
              label.append(field);
              opts.append(label);
            }
            img.style.transform = row.flip ? "scaleX(-1)" : "";
            if (attack) {
              for (const [text, title, dir] of [
                ["↑", "上移", -1],
                ["↓", "下移", 1],
                ["−", "删除", 0],
              ]) {
                const b = document.createElement("button");
                b.type = "button";
                b.textContent = text;
                b.title = title;
                b.disabled = i + dir < fixed.length || i + dir >= rows.length;
                b.onclick = () => {
                  if (dir) [rows[i], rows[i + dir]] = [rows[i + dir], rows[i]];
                  else rows.splice(i, 1);
                  draw();
                };
                opts.append(b);
              }
            }
            list.append(line);
          });
        }
        root.querySelector(".ta-add").onclick = () => {
          rows.push({ src: "", scale: 100, x: 0, y: 0, flip: false });
          draw();
          list.scrollTop = list.scrollHeight;
        };
        draw();
      },
      buttons: {
        cancel: { label: "取消" },
        save: {
          label: "保存动作",
          callback: async () => {
            const data = Object.fromEntries(fixed.map(([name], i) => [name, rows[i]]));
            data.attacks = rows.slice(fixed.length).filter((slot) => slot.src);
            if (prototype) await actor.update({ ["prototypeToken." + key]: data });
            else await doc.update({ [key]: data });
            if (!prototype && doc.object) TokenActions.warm(doc.object);
          },
        },
      },
    },
    { width: 625, height: "auto" },
  ).render(true);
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
    button.onclick = () => openActions(doc, actor);
    group.after(button);
  }
  Hooks.on("renderTokenConfig", attach);
  Hooks.on("renderPrototypeTokenConfig", attach);
}
