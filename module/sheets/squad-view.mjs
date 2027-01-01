import { TokenRingHUD, isSanityLimit } from "../helpers/token-ring-hud.mjs";
import { drawVitals } from "../helpers/squad-vitals.mjs";

// 玩家名、角色名、状态名都来自世界数据，只写入文本属性。
export function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function surface(className, width, height) {
  const canvas = element("canvas", className);
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

export function statusIcon(buff) {
  const slot = element("span", "effect");
  slot.title = [buff.label, buff.intensity && "强度 " + buff.intensity, buff.stacks && "层数 " + buff.stacks]
    .filter(Boolean)
    .join("　");
  const fallback = () => slot.prepend(element("span", "fallback", [...buff.label][0] || "？"));
  if (buff.icon) {
    const img = element("img");
    img.alt = buff.label;
    img.draggable = false;
    img.onerror = () => {
      img.remove();
      fallback();
    };
    img.src = buff.icon;
    slot.append(img);
  } else fallback();
  if (buff.intensity) slot.append(element("b", "level", buff.intensity));
  if (buff.stacks) slot.append(element("b", "stacks", buff.stacks));
  return slot;
}

export function paintMember(button, template, state) {
  const { id, name, img, user, color, hp, max, thresholds, san, ap, buffs } = state;
  const ratio = Math.max(0, Math.min(1, hp / max));
  // 保留按钮本身，刷新属性时正在播放的入场动画、滚动位置和键盘焦点都不变。
  button.replaceChildren(template.content.querySelector(".plate").cloneNode(true));
  button.dataset.actorId = id;
  button.classList.toggle("down", hp <= 0);
  button.title = [user, name, "体力 " + hp + "/" + max, san == null ? "" : "理智 " + san, "行动值 " + ap]
    .filter(Boolean)
    .join("　");
  button.setAttribute("aria-label", button.title);
  const q = (selector) => button.querySelector(selector);
  q("strong").textContent = name;
  const player = q("small");
  player.textContent = user;
  player.hidden = !user || user === name;
  q(".dot").hidden = !user;
  if (/^#[a-f\d]{6}$/i.test(color)) q(".dot").style.setProperty("--color", color);
  const face = q(".squad-avatar");
  face.onerror = () => {
    face.onerror = null;
    face.src = "icons/svg/mystery-man.svg";
  };
  face.src = img || "icons/svg/mystery-man.svg";

  const coins = q(".coins");
  coins.title = "行动值 " + ap;
  for (let i = 0; i < 3; i++) coins.append(element("i", i < ap ? "active" : ""));
  if (ap > 3) coins.append("+" + (ap - 3));
  const health = q(".health"),
    fill = q(".fill");
  health.title = "体力 " + hp + " / " + max;
  fill.style.width = 100 * ratio + "%";
  if (ratio) fill.append(surface(ratio <= TokenRingHUD.CFG.lowAt ? "low" : "", 564, 39));
  for (const [index, threshold] of thresholds.entries()) {
    const mark = element("i", threshold.triggered ? "marker spent" : "marker");
    mark.style.left = threshold.percent + "%";
    mark.style.setProperty("--tint", ["#ffdc64", "#ff736a", "#59f5f4"][Math.min(2, index)]);
    mark.title = "混乱阈值 " + threshold.percent + "%" + (threshold.triggered ? "（已触发）" : "");
    health.append(mark);
  }
  const dial = q(".dial");
  dial.hidden = san == null;
  if (san != null) dial.title = "理智 " + san;
  if (isSanityLimit(san)) {
    const glow = surface("pulse", 144, 144);
    glow.dataset.san = san;
    dial.append(glow);
  }
  q(".effects").append(...buffs.slice(0, 8).map(statusIcon));
  drawVitals(button, state);
}
