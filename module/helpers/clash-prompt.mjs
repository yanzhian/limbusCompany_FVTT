import { showSystemDialog } from "./system-dialog.mjs";

function escape(value) {
  return String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

function costPreview({ sins = [], sanity, panic } = {}) {
  if (!sins.length && !sanity && !panic) return "";
  return `<div class="clash-cost">
    ${panic ? `<div class="clash-panic">${escape(panic)}</div>` : ""}
    <span>E.G.O 消耗</span>
    ${sins.map(({ icon, label, amount, current }) => `<span class="clash-sin${current < amount ? " insufficient" : ""}">
      ${icon ? `<img alt="${escape(label)}" src="${escape(icon)}">` : escape(label)}
      ${escape(amount)} <small>(${escape(current)})</small>
    </span>`).join("")}
    ${sanity ? `<span>理智 ${escape(sanity)}</span>` : ""}
  </div>`;
}

/** 两个方向使用同一个确认框。仅返回整数修正或 null，不把整个拼点交给 DialogV2 等待。 */
export function requestClashBonus({ item, formula, frame, category, categoryLabel, cost, respond }) {
  const title = respond ? "进行对抗" : "发起对抗";
  const action = respond ? "perform" : "clash";
  const content = `<div class="clash-summary">
    <div class="clash-skill">
      <div class="clash-emblem${item.system?.type === "ego" ? " ego" : ""}">
        ${item.img ? `<img class="clash-art" src="${escape(item.img)}" alt="">` : ""}
        <img class="clash-frame" src="${escape(frame)}" alt="">
      </div>
      <div class="clash-caption">
        <strong>${escape(item.name)}</strong>
        <div class="clash-formula">
          ${category ? `<img src="${escape(category)}" alt="${escape(categoryLabel)}">` : ""}
          <span>${escape(formula.toUpperCase())}</span>
        </div>
      </div>
    </div>
    ${costPreview(cost)}
    <div class="clash-adjust">
      <span>加值修正</span>
      <button type="button" data-step="-1" aria-label="减少修正">−</button>
      <input type="number" step="1" name="bonus" aria-label="加值修正" value="0" autocomplete="off">
      <button type="button" data-step="1" aria-label="增加修正">+</button>
    </div>
  </div>`;

  return new Promise((resolve, reject) => {
    showSystemDialog({
      title, content, default: action,
      render: html => {
        const input = html[0].querySelector('input[name="bonus"]');
        input.onfocus = () => input.select();
        for (const btn of html[0].querySelectorAll(".clash-adjust button")) {
          btn.onclick = () => {
            if (btn.dataset.step === "1") input.stepUp();
            else input.stepDown();
          };
        }
      },
      buttons: {
        [action]: { label: title, callback: html => {
          const field = html.find("[name='bonus']");
          const bonus = Number(field.val() ?? "");
          if (field[0]?.validity?.badInput || !Number.isSafeInteger(bonus)) {
            ui.notifications.warn("加值修正需要填写整数，本次对抗已取消。");
            resolve(null);
            return;
          }
          // 先隐藏退出动画中的窗口。让核心按正常流程关闭，回调不返回结算 Promise。
          html[0]?.closest?.(".limbus-clash-prompt")?.classList.add("clash-submitted");
          resolve(bonus);
        } },
        cancel: { label: "取消", callback: () => resolve(null) },
      },
      close: () => resolve(null),
    }, { classes: ["limbus-clash-prompt"] }).catch(reject);
  });
}
