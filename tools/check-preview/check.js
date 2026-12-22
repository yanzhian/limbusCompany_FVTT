const $ = (id) => document.getElementById(id);
const faces = [
  "asset:icons/Base_icon/硬币_反面.webp",
  "asset:icons/Base_icon/硬币_正面.webp",
];
const stats = Object.entries({
  力量: 6,
  敏捷: 5,
  体质: 6,
  智力: 5,
  感知: 4,
  魅力: 4,
});
const nav = document.querySelector("nav");
let attr = 0,
  level = 3,
  correction = 0,
  busy = false;
const log = [];
const read = (id) =>
  Math.max(
    +$(id).min,
    Math.min(+$(id).max, Math.trunc($(id).valueAsNumber || 0)),
  );
function settings() {
  const [name, base] = stats[attr];
  const san = read("san"),
    bonus = correction;
  return {
    name,
    base,
    san,
    bonus,
    count: Math.max(2, base + bonus),
    difficulty: level,
  };
}
function update() {
  const { name, base, bonus, count } = settings();
  $("title").textContent = name + "鉴定";
  [...nav.children].forEach((el, i) =>
    el.setAttribute("aria-pressed", i === attr),
  );
  $("summary").innerHTML =
    "投掷 <b>" +
    count +
    "</b> 枚硬币<small>" +
    (count <= level
      ? "硬币不足，当前难度必定失败"
      : name +
        " " +
        base +
        "　修正 " +
        (bonus >= 0 ? "+" : "") +
        bonus +
        (base + bonus < 2 ? "　最少 2 枚" : "")) +
    "</small>";
}
stats.forEach(([name, n], i) => {
  const b = document.createElement("button");
  b.innerHTML = name + " <b>" + n + "</b>";
  b.onclick = () => {
    attr = i;
    update();
  };
  nav.append(b);
});
const main = document.querySelector("main");
const promptBox = $("prompt");
function dismiss() {
  promptBox.hidden = true;
  main.hidden = false;
}
function openPrompt() {
  main.hidden = true;
  promptBox.hidden = false;
  $("prompt-title").textContent = stats[attr][0] + "鉴定";
  promptBox.querySelector(".dialog-content").innerHTML =
    checkPrompt(faces[1], faces[0], level, correction);
  const bonusInput = promptBox.querySelector("[name=bonus]");
  bonusInput.min = "-99";
  bonusInput.max = "99";
  const readSettings = bindCheckPrompt(promptBox, faces[1], faces[0]);
  promptBox.querySelector('[data-button="roll"]').onclick = () => {
    ({ difficulty: level, bonus: correction } = readSettings());
    dismiss();
    roll();
  };
}
promptBox.querySelector(".close").onclick =
  promptBox.querySelector('[data-button="cancel"]').onclick = dismiss;
document.addEventListener("keydown", event => {
  if (promptBox.hidden) return;
  if (event.key === "Escape") dismiss();
  if (event.key === "Enter" && !event.target.closest("button")) {
    promptBox.querySelector('[data-button="roll"]').click();
  }
});
$("san").onchange = () => { $("san").value = read("san"); };
$("roll").onclick = () => $("setup").hidden ? roll() : openPrompt();
$("back").onclick = () => {
  $("stage").hidden = $("back").hidden = true;
  $("setup").hidden = false;
  $("roll").textContent = "开始鉴定";
  update();
  openPrompt();
};
function tip(r, san) {
  return (
    (r.head ? "正面" : "反面") +
    " · 1D100 掷出 " +
    r.value +
    (r.head ? " < " : " ≥ ") +
    (50 + san)
  );
}
async function flip(coin, r, i, count) {
  const end = r.head ? 1080 : 1260;
  const frame = (angle, y) => ({
    transform: "translateY(" + y + "px) rotateX(" + angle + "deg)",
  });
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const motion = coin.animate(
    [
      frame(0, 0),
      { ...frame(end * 0.45, -30), offset: 0.42 },
      { ...frame(end - 35, 0), offset: 0.84 },
      { ...frame(end - 11, -4), offset: 0.92 },
      frame(end, 0),
    ],
    {
      duration: reduced ? 0 : 800,
      delay: reduced ? 0 : i * Math.min(95, 950 / count),
      easing: "ease-in-out",
      fill: "both",
    },
  );
  await motion.finished;
  coin.style.transform = "rotateX(" + (r.head ? 0 : 180) + "deg)";
  motion.cancel();
  coin.classList.toggle("win", r.head);
}
async function roll() {
  if (busy) return;
  busy = true;
  const s = settings();
  // 每枚只判定一次，动画的落面直接使用这次百面骰结果。
  const results = Array.from({ length: s.count }, () => {
    const value = 1 + Math.floor(Math.random() * 100);
    return { value, head: value < 50 + s.san };
  });
  const heads = results.filter((r) => r.head).length;
  const success = heads > s.difficulty;
  $("setup").hidden = $("back").hidden = $("roll").disabled = true;
  $("stage").hidden = false;
  $("roll").textContent = "投掷中";
  $("caption").textContent =
    "难度 " +
    s.difficulty +
    "　 /　理智 " +
    s.san +
    "　 /　" +
    s.count +
    " 枚硬币";
  $("verdict").className = "";
  $("verdict").textContent = "鉴定中";
  $("summary").textContent = "等待硬币落定…";
  $("coins").replaceChildren();
  const coins = results.map(() => {
    const el = document.createElement("span");
    el.className = "coin";
    el.innerHTML =
      '<img alt="正面" src="' +
      faces[1] +
      '"><img alt="反面" src="' +
      faces[0] +
      '">';
    $("coins").append(el);
    return el;
  });
  await Promise.all(coins.map((el, i) => flip(el, results[i], i, s.count)));
  coins.forEach((el, i) => (el.title = tip(results[i], s.san)));
  const verdict = success ? "成功" : "失败";
  $("verdict").classList.toggle("fail", !success);
  $("verdict").textContent = "鉴定" + verdict;
  $("summary").innerHTML =
    "正面 <b>" +
    heads +
    "</b> / " +
    s.count +
    "<small>需要 " +
    (s.difficulty + 1) +
    " 枚正面</small>";
  const card = document.createElement("article");
  card.innerHTML =
    "<strong>" +
    verdict +
    "</strong>" +
    s.name +
    "鉴定 · 难度 " +
    s.difficulty +
    "<small>理智 " +
    s.san +
    "　修正 " +
    s.bonus +
    "　正面 " +
    heads +
    " / " +
    s.count +
    "</small>";
  for (const r of results) {
    const img = new Image();
    img.src = faces[Number(r.head)];
    img.alt = r.head ? "正面" : "反面";
    img.title = tip(r, s.san);
    card.append(img);
  }
  log.unshift(card);
  log.length = Math.min(20, log.length);
  $("roll").textContent = "再次鉴定";
  busy = $("roll").disabled = $("back").hidden = false;
}
$("history").onclick = () => {
  $("log").replaceChildren(...(log.length ? log : ["暂无鉴定记录"]));
  document.querySelector("dialog").showModal();
};
$("close").onclick = () => document.querySelector("dialog").close();
update();
openPrompt();
