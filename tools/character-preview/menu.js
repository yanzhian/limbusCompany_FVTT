// 离线样例。背景、起始物品与技能效果仅用于展示布局，不读写世界数据。
const origins = [
  [
    "黎明事务所",
    "事务所",
    "asset:background/黎明事务所.webp",
    "接下委托，点燃长剑。你在黎明事务所学到的第一课，是在拔剑之前看清身后还有谁需要保护。",
    "烙印工坊-晨炎",
    "黎明事务所-风衣",
    "烙印工坊-炎蝶",
  ],
  [
    "W 公司清扫人员",
    "世界之翼",
    "asset:background/W_Logo.webp",
    "列车进站后，清扫工作才刚刚开始。你熟悉每一节车厢，也习惯了乘客醒来时一无所知的表情。",
    "W公司-次元刀",
    "W公司-3级空间稳定甲",
    "W公司-充能帽",
  ],
  [
    "剑契组",
    "帮派",
    "asset:background/Blade_Lineage_Logo.webp",
    "一件旧长袍，一柄磨得发亮的刀。离开故乡后，你把每一次出刀都当作一场约定。",
    "墨工坊-锐二式拔刀",
    "剑契组·陈旧的长袍",
    "品德 - 仁",
  ],
  [
    "四协会南部",
    "协会",
    "asset:background/shi_Logo.webp",
    "你总在目标察觉以前结束工作。密封的委托书上只写着地点、时间和一个名字。",
    "四协会-匕首",
    "四协会-长袍",
    "四协会-背包",
  ],
  [
    "中指小弟",
    "帮派",
    "asset:background/The_Middle_Logo.webp",
    "家族记得每一次冒犯。今天轮到你翻开账簿，找到那个还没有被划去的名字。",
    "中指-墨镜",
    "中指-怨恨纹身",
    "复仇账簿",
  ],
  [
    "定事事务所",
    "事务所",
    "asset:background/定.webp",
    "委托一经签署，就没有回头路。你习惯在行动之前推算所有可能的退路。",
    "定事事务所-打刀",
    "定事事务所-西服",
  ],
  [
    "脑叶公司职员",
    "世界之翼",
    "asset:background/L_Corp._Logo.webp",
    "你还记得收容单元的编号和警报响起的次序。即使离开公司，那些规章依然救过你许多次。",
    "庄严哀悼·生",
    "庄严哀悼·亡",
  ],
  [
    "拉曼却乐园",
    "其他",
    "asset:background/La_Manchaland_Logo.webp",
    "游行的号角再次响起。你整理好服装，穿过幕布，向最后一排空座位躬身行礼。",
    "血炎刀",
    "雀跃舞铃",
  ],
];
const gear = {
  "烙印工坊-晨炎": "asset:equipment/烙印工坊-晨炎.webp",
  "黎明事务所-风衣": "asset:equipment/黎明事务所-风衣.webp",
  "烙印工坊-炎蝶": "asset:equipment/烙印工坊-炎蝶.webp",
  "W公司-次元刀": "asset:equipment/W公司-次元刀.webp",
  "W公司-3级空间稳定甲": "asset:equipment/W公司-3级空间稳定甲.webp",
  "W公司-充能帽": "asset:equipment/W公司-充能帽.webp",
  "墨工坊-锐二式拔刀": "asset:equipment/墨工坊-锐二式拔刀.webp",
  "剑契组·陈旧的长袍": "asset:equipment/剑契组·陈旧的长袍.webp",
  "品德 - 仁": "asset:equipment/品德 - 仁.webp",
  "四协会-匕首": "asset:equipment/四协会-匕首.webp",
  "四协会-长袍": "asset:equipment/四协会-长袍.webp",
  "四协会-背包": "asset:equipment/四协会-背包.webp",
  "中指-墨镜": "asset:equipment/中指-墨镜.webp",
  "中指-怨恨纹身": "asset:equipment/中指-怨恨纹身.webp",
  复仇账簿: "asset:equipment/复仇账簿.webp",
  "定事事务所-打刀": "asset:equipment/定事事务所-打刀.webp",
  "定事事务所-西服": "asset:equipment/定事事务所-西服.webp",
  "庄严哀悼·生": "asset:equipment/庄严哀悼·生.webp",
  "庄严哀悼·亡": "asset:equipment/庄严哀悼·亡.webp",
  血炎刀: "asset:equipment/血炎刀.webp",
  雀跃舞铃: "asset:equipment/雀跃舞铃.webp",
};
for (const origin of origins)
  origin.items = origin.slice(4).map((name) => [name, gear[name]]);
const fears = [
  [
    ["迟疑", "回合开始时，获得 1 层束缚。"],
    ["焦躁", "拼点失败时，失去 3 点理智。"],
    ["畏缩", "本回合防御等级降低 2 级。"],
  ],
  [
    ["逃避", "本回合停止攻击，优先使用闪避。"],
    ["狂乱", "随机选择目标进行攻击。"],
    ["僵直", "无法行动，回合结束时恢复 10 点理智。"],
  ],
];
const stats = ["力量", "敏捷", "体质", "智力", "感知", "魅力"];
const steps = ["选择背景", "分配属性", "选择恐慌", "确认物品"];
const skills = [
  [
    "次元斩",
    "asset:skill/次元斩.webp",
    "基础 1",
    2,
    2,
    "斩击",
    "充能",
    "消耗充能，附加破裂",
    "#6eb9ec",
  ],
  [
    "连续次元斩",
    "asset:skill/连续次元斩.webp",
    "基础 2",
    3,
    3,
    "斩击",
    "充能",
    "消耗充能，提升最终威力",
    "#ae82d4",
  ],
  [
    "次元撕裂",
    "asset:skill/次元撕裂.webp",
    "基础 3",
    4,
    3,
    "斩击",
    "破裂",
    "对目标施加破裂",
    "#e26045",
  ],
  [
    "充能闪避",
    "asset:skill/充能闪避.webp",
    "守备",
    2,
    1,
    "闪避",
    "充能",
    "闪避成功时，获得充能",
    "#78cdaf",
  ],
  [
    "突刺",
    "asset:skill/突刺.webp",
    "未装备",
    1,
    1,
    "突刺",
    "流血",
    "对目标施加流血",
    "#e9a23f",
  ],
  [
    "反击",
    "asset:skill/反击.webp",
    "未装备",
    5,
    2,
    "打击",
    "强壮",
    "被命中时，获得强壮",
    "#ea6942",
  ],
  [
    "护卫",
    "asset:skill/护卫.webp",
    "未装备",
    2,
    1,
    "防御",
    "护盾",
    "回合开始时，获得护盾",
    "#80b6ec",
  ],
];
const roman = ["", "Ⅰ", "Ⅱ", "Ⅲ", "Ⅳ", "Ⅴ"];
const $ = (s) => document.querySelector(s);
const image = (src) => '<img alt="" src="' + src + '">';
const btn = (act, label, i = 0, cls = "", disabled = false) =>
  `<button class="${cls}" data-do="${act}" data-i="${i}" ${disabled ? "disabled" : ""}>${label}</button>`;
const wizard = () => ({
  step: 0,
  id: 0,
  attrs: stats.map(() => 5),
  fear: [-1, -1],
  filter: "全部分类",
  done: false,
});
const training = () => ({
  levels: skills.map((s) => s[3]),
  points: 8,
  id: 0,
  history: [],
  only: false,
});
let w = wizard(),
  t = training(),
  mode = 0,
  timer;
function notice(text) {
  clearTimeout(timer);
  $("output").textContent = text;
  $("output").hidden = false;
  timer = setTimeout(() => ($("output").hidden = true), 1800);
}
function items(o) {
  return (
    '<h3>初始物品</h3><div class="gear">' +
    o.items.map(([name, img]) => `<div>${image(img)}${name}</div>`).join("") +
    "</div>"
  );
}
function profile(o) {
  return `<section class="profile"><div class="seal">${image(o[2])}</div><div><small>${o[1]}　 /　档案 0${w.id + 1}</small><h1>${o[0]}</h1><p>${o[3]}</p></div></section>`;
}
function browser() {
  return `<div class="split"><aside><div class="filters"><input type="search" placeholder="搜索背景" aria-label="搜索背景"><select aria-label="分类">${["全部分类", ...new Set(origins.map((o) => o[1]))].map((c) => `<option ${c === w.filter ? "selected" : ""}>${c}</option>`).join("")}</select></div><div class="list"></div></aside><article></article></div>`;
}
function showOrigins() {
  const query = $("input[type=search]").value.trim().toLowerCase();
  const ids = origins
    .map((o, i) => i)
    .filter((i) => {
      const [name, cat] = origins[i];
      return (
        (w.filter === "全部分类" || w.filter === cat) &&
        (name + cat).toLowerCase().includes(query)
      );
    });
  if (!ids.includes(w.id)) w.id = ids[0] ?? -1;
  const list = $(".list"),
    scroll = list.scrollTop;
  list.innerHTML =
    ids
      .map((i) => {
        const [name, cat, img] = origins[i];
        return btn(
          "origin",
          image(img) + name + "<small>" + cat + "</small>",
          i,
          "row " + (i === w.id ? "active" : ""),
        );
      })
      .join("") || "<p>没有匹配的背景</p>";
  list.scrollTop = scroll;
  const o = origins[w.id];
  $("article").innerHTML = o
    ? profile(o) + items(o)
    : "<p>请修改搜索词或分类</p>";
  $("footer button:last-child").disabled = !o;
}
const left = () => 30 - w.attrs.reduce((a, b) => a + b);
function attributes() {
  return `<article><h2>分配属性　<small>剩余 <b>${left()}</b> / 30</small></h2><p>每项属性为 2 至 8 点，先减少一项即可增加其他属性。</p><div class="stats">${stats
    .map((s, i) => {
      const v = w.attrs[i];
      return `<section><h2>${s}</h2><div>${btn("minus", "−", i, "frame", v <= 2)}<strong>${v}</strong>${btn("plus", "＋", i, "frame", v >= 8 || !left())}</div><div class="meter">${"<i></i>".repeat(v)}</div></section>`;
    })
    .join("")}</div></article>`;
}
function panic() {
  return (
    '<div class="pair">' +
    fears
      .map(
        (choices, k) =>
          `<article><h2>${k ? "陷入恐慌" : "士气低落"}</h2><input type="search" placeholder="搜索恐慌卡" aria-label="搜索${k ? "陷入恐慌" : "士气低落"}">${choices.map(([name, info], i) => btn("fear", image("asset:panice/Public_Panic.png") + "<div>" + name + "<p>" + info + "</p></div>", k * 10 + i, "row " + (w.fear[k] === i ? "active" : ""))).join("")}<p hidden>未找到恐慌卡</p></article>`,
      )
      .join("") +
    "</div>"
  );
}
function summary(o) {
  return `<article><h2>${w.done ? "已应用背景" : "确认背景"}　<b>${o[0]}</b></h2><h3>角色属性</h3><p>${stats.map((s, i) => s + " <b>" + w.attrs[i] + "</b>").join("　　 ")}</p><h3>恐慌卡</h3><p>士气低落　<b>${fears[0][w.fear[0]][0]}</b>　　 陷入恐慌　<b>${fears[1][w.fear[1]][0]}</b></p>${items(o)}</article>`;
}
function drawWizard() {
  const n = w.step,
    o = origins[w.id];
  $("main").innerHTML =
    '<div class="steps">' +
    steps
      .map((s, i) =>
        btn(
          "step",
          "<em>0" + (i + 1) + "</em>" + s,
          i,
          i === n ? "current" : "",
          i > n || w.done,
        ),
      )
      .join("") +
    "</div>" +
    [browser, attributes, panic, () => summary(o)][n]();
  $("footer").innerHTML =
    (n && !w.done ? btn("back", "‹　上一步", 0, "frame") : "") +
    "<small>" +
    (n ? o[0] : "背景档案") +
    "</small>" +
    (n === 1 ? btn("average", "重置属性") : "") +
    btn(
      "next",
      w.done ? "重新选择" : n === 3 ? "确认添加" : "下一步　›",
      0,
      "frame primary",
      (n === 1 && left()) || (n === 2 && w.fear.includes(-1)),
    );
  if (!n) showOrigins();
}
// 与 module/config.mjs 的训练阶段价格及等级门槛一致。
function offer(i) {
  const next = t.levels[i] + 1;
  const cost =
    [0, 0, 1, 2, 2, 6][next] + (skills[i][4] === 3 && next >= 4 ? 2 : 0);
  const min = next === 5 ? 30 : next === 4 ? 15 : 1;
  const reason =
    next > 5
      ? "已满阶"
      : i === 6
        ? "暂无下一阶"
        : min > 18
          ? "需要 Lv." + min
          : cost > t.points
            ? "点数不足"
            : "";
  return { next, cost, reason };
}
function skillCard(s, lv, after) {
  return `<section class="skill ${after ? "after" : ""}"><h3>${after ? "学习后" : "当前等级"}<b>${roman[lv]}</b></h3>
 <div class="badge">${image(s[1])}</div><h2>${s[0]}</h2><small>Lv.${s[4]}　 /　 ${s[5]}　 /　 ${s[6]}</small>
 <div class="value">基础威力 <strong>${3 + lv}</strong>　硬币威力 <strong>+${lv + 1}</strong></div>
 <p><b>〔使用时〕</b>获得 ${lv} 层${s[6]}。</p><p>${s[7]} <b>+ ${lv + 1}</b></p></section>`;
}
function drawTraining() {
  const s = skills[t.id],
    { next, cost, reason } = offer(t.id);
  const rows = skills
    .map(([name, img, slot], i) =>
      t.only && offer(i).reason
        ? ""
        : btn(
            "skill",
            image(img) +
              "<div>" +
              name +
              "<small>" +
              slot +
              "</small></div><b>" +
              roman[t.levels[i]] +
              "</b>",
            i,
            "row " + (i === t.id ? "active" : ""),
          ),
    )
    .join("");
  $("main").innerHTML =
    `<div class="bar"><h2>技能训练　<small>角色 Lv.18</small></h2>${btn("edit", "学习点数　<b>" + t.points + "</b>　✎")}</div>
 <div class="split"><aside><label><input type="checkbox" ${t.only ? "checked" : ""}> 仅显示可学习</label><div class="list">${rows || "<p>当前没有可学习的技能</p>"}</div></aside>
 <div class="compare" style="--tone:${s[8]}">${skillCard(s, next - 1, false)}<span>❯</span>${next > 5 || t.id === 6 ? '<section class="skill empty">' + reason + "</section>" : skillCard(s, next, true)}</div></div>`;
  $("footer").innerHTML =
    "<small>" +
    (t.history.at(-1) || "选择技能，查看下一阶效果") +
    "</small>" +
    (next <= 5 && t.id !== 6
      ? "<div>消耗　<b>" + cost + "</b>　学习点数</div>"
      : "") +
    btn("learn", reason || "确认学习", 0, "frame primary", !!reason);
}
function draw() {
  document
    .querySelectorAll("nav button")
    .forEach((el, i) => el.classList.toggle("active", mode === i));
  const y = $(".list")?.scrollTop || 0;
  mode ? drawTraining() : drawWizard();
  if ($(".list")) $(".list").scrollTop = y;
}
function checkFilter() {
  if (t.only && offer(t.id).reason) {
    const id = skills.findIndex((s, i) => !offer(i).reason);
    if (id >= 0) t.id = id;
  }
}
document.addEventListener("click", (e) => {
  const button = e.target.closest("[data-do]");
  if (!button) return;
  const i = Number(button.dataset.i);
  switch (button.dataset.do) {
    case "mode":
      $("output").hidden = true;
      mode = i;
      break;
    case "reset":
      if (mode) t = training();
      else w = wizard();
      break;
    case "step":
      if (i === w.step) return;
      w.step = i;
      break;
    case "back":
      w.step--;
      break;
    case "next":
      if (w.done) w = wizard();
      else if (w.step === 3) {
        w.done = true;
        notice("背景已应用到离线示例");
      } else w.step++;
      break;
    case "origin":
      w.id = i;
      showOrigins();
      return;
    case "minus":
      w.attrs[i]--;
      break;
    case "plus":
      w.attrs[i]++;
      break;
    case "average":
      w.attrs = stats.map(() => 5);
      break;
    case "fear":
      w.fear[Math.floor(i / 10)] = i % 10;
      button.parentElement
        .querySelectorAll(".row")
        .forEach((el) => el.classList.toggle("active", el === button));
      $("[data-do=next]").disabled = w.fear.includes(-1);
      return;
    case "skill":
      t.id = i;
      break;
    case "edit":
      $("dialog input").value = t.points;
      $("dialog").showModal();
      return;
    case "learn": {
      const { next, cost, reason } = offer(t.id);
      if (reason) return;
      t.points -= cost;
      t.levels[t.id] = next;
      t.history.push(
        skills[t.id][0] +
          "　" +
          roman[next - 1] +
          " → " +
          roman[next] +
          "　消耗 " +
          cost +
          " 点",
      );
      notice("学习成功　" + t.history.at(-1));
      checkFilter();
      break;
    }
  }
  draw();
});
$("dialog").onclose = () => {
  if ($("dialog").returnValue === "save") {
    t.points = Number($("dialog input").value);
    checkFilter();
    draw();
  }
  $("dialog").returnValue = "";
};
$("main").oninput = ({ target: el }) => {
  if (el.type === "checkbox") {
    t.only = el.checked;
    checkFilter();
    draw();
  } else if (!w.step) {
    if (el.tagName === "SELECT") w.filter = el.value;
    showOrigins();
  } else if (el.type === "search") {
    const rows = [...el.parentElement.querySelectorAll(".row")];
    rows.forEach((r) => (r.hidden = !r.textContent.includes(el.value.trim())));
    el.parentElement.lastElementChild.hidden = rows.some((r) => !r.hidden);
  }
};
draw();
