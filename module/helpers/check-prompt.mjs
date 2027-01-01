// 独立于 Foundry，离线预览与角色卡共用。
export function checkPrompt(face, tail, difficulty = 3, bonus = 0) {
  const coins = Array.from({ length: 8 }, (_, i) =>
    `<button type="button" data-level="${i + 1}" title="难度 ${i + 1}"
      aria-label="难度 ${i + 1}" aria-pressed="${i + 1 === difficulty}">
      <img alt="" src="${i < difficulty ? face : tail}">
    </button>`).join("");
  return `<div>难度等级</div>
    <div class="check-levels">${coins}</div>
    <div class="check-adjust">
      <span>加值修正</span>
      <button type="button" data-step="-1" aria-label="减少修正">−</button>
      <input type="number" name="bonus" value="${bonus}" aria-label="加值修正">
      <button type="button" data-step="1" aria-label="增加修正">+</button>
    </div>`;
}

export function bindCheckPrompt(root, face, tail) {
  const coins = root.querySelectorAll("[data-level]");
  const input = root.querySelector('[name="bonus"]');
  const bonus = () => Math.max(input.min || -Infinity, Math.min(input.max || Infinity, Math.trunc(input.valueAsNumber || 0)));
  input.onchange = () => { input.value = bonus(); };
  for (const button of root.querySelectorAll("[data-step]")) {
    button.onclick = () => {
      input.value = bonus() + Number(button.dataset.step);
      input.onchange();
    };
  }
  for (const button of coins) {
    button.onclick = () => {
      coins.forEach((el, i) => {
        el.setAttribute("aria-pressed", el === button);
        el.querySelector("img").src = i < Number(button.dataset.level) ? face : tail;
      });
    };
  }
  return () => ({
    difficulty: Number(root.querySelector('[data-level][aria-pressed="true"]').dataset.level),
    bonus: bonus(),
  });
}
