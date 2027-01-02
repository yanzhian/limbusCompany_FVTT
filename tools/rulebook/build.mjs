// 单文件随系统分发。只替换正文区和修订号，保留网页本身的样式、搜索和插图。
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { LIMBUSCOMPANY } from "../../module/config.mjs";

const source = new URL("../../策划文件/规则书.md", import.meta.url);
const page = new URL("../../docs/index.html", import.meta.url);
const read = file => readFileSync(file, "utf8").replaceAll("\r\n", "\n");
const chapters = [
  ["prologue", "Prologue"], ["create", "Character"], ["survive", "Survival"],
  ["combat", "Combat"], ["status", "Status"], ["appendix", "Reference"],
];
const start = "<!-- rules:start -->", end = "<!-- rules:end -->";

function inline(value) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/`([^`]+)`/g, "<code>$1</code>");
}

function table(lines) {
  const cells = line => line.slice(1, -1).split("|").map(s => inline(s.trim()));
  const [headers, divider, ...rows] = lines.map(cells);
  if (!divider.every(h => /^-+$/.test(h)) || rows.some(r => r.length !== headers.length)) {
    throw Error("表格列数或分隔线有误 " + lines[0]);
  }
  const body = rows.map(([key, ...rest]) =>
    `<tr><td class="key">${key}</td><td>${rest.join("</td><td>")}</td></tr>`).join("\n");
  return `<div class="ledger"><table>
<thead><tr><th>${headers.join("</th><th>")}</th></tr></thead>
<tbody>
${body}
</tbody></table></div>`;
}

function xpTable(block) {
  const levels = [...block.matchAll(/(\d+)→\s*(\d+):\s*(\d+)/g)].map(m => m.slice(1).map(Number));
  levels.sort((a, b) => a[0] - b[0]);
  if (levels.length !== LIMBUSCOMPANY.LEVEL_XP.length - 1) throw Error("经验表不完整");
  const rows = levels.map(([from, to, xp], i) => {
    if (from !== i+1 || to !== from+1 || LIMBUSCOMPANY.getXpForLevel(from) !== xp) {
      throw Error(`Lv.${from} 经验值与系统不符`);
    }
    return `<div${to % 10 ? "" : ' class="mile"'}>${from}→${to} <b>${xp}</b></div>`;
  });
  return `<div class="xp">\n${rows.join("\n")}\n</div>`;
}

// 仅处理原稿采用的 Markdown 子集。插图保留在 HTML 中，便于独立调整排版。
function renderBlock(block, html) {
  const lines = block.split("\n");
  if (block.startsWith("|")) return table(lines);
  if (block.startsWith("```")) return xpTable(block);
  const figure = block.match(/^<!-- (\w+) -->$/)?.[1];
  if (figure) {
    const snippet = html.match(new RegExp(`<figure id="${figure}"[^>]*>[\\s\\S]*?</figure>`))?.[0];
    if (!snippet) throw Error("找不到插图 " + figure);
    return snippet;
  }
  if (block.startsWith("> ")) return `<aside class="note"><p>${inline(block.slice(2))}</p></aside>`;
  const list = block.startsWith("- ") ? "ul" : block.startsWith("1. ") ? "ol" : "";
  if (list) {
    const items = lines.map(l => `<li>${inline(l.replace(/^(?:-|\d+\.) /, ""))}</li>`);
    return `<${list}>\n${items.join("\n")}\n</${list}>`;
  }
  if (/^(#|<!--)/.test(block)) throw Error("无法排版 " + lines[0]);
  return `<p>${inline(block)}</p>`;
}

export function buildBook(md = read(source), html = read(page)) {
  const revision = md.match(/规则修订 (\d+\.\d+\.\d+)/)?.[1];
  const parts = md.split(/^## /m).slice(2); // 跳过封面和 Markdown 目录
  if (!revision || parts.length !== chapters.length || !html.includes(start) || !html.includes(end)) {
    throw Error("请检查规则书修订号、章节数和正文标记");
  }
  const body = parts.map((part, index) => {
    const [id, en] = chapters[index];
    const [heading, ...entries] = part.trim().split(/^### /m);
    const [chapter, ...intro] = heading.trim().split(/\n\n+/);
    const number = String(index).padStart(2, "0");
    const shortcuts = [];
    const sections = entries.map((entry, i) => {
      const [name, ...blocks] = entry.trim().split(/\n\n+/);
      const num = `${index}.${i + 1}`;
      if (index && !name.startsWith(num + " ")) throw Error("小节编号有误 " + name);
      const title = inline(name.replace(/^\d+\.\d+ /, ""));
      const anchor = "r-" + num.replace(".", "-");
      shortcuts.push(`<a href="#${anchor}"><span>${num}</span> ${title}</a>`);
      return `<article id="${anchor}">
<h3><span class="h3n">${num}</span>${title}</h3>
${blocks.map(block => renderBlock(block, html)).join("\n")}
</article>`;
    });
    return `<section id="${id}">
<div class="chapter"><span class="kicker">${number} — ${en}</span>
<h2>${inline(chapter.replace(/^[一二三四]、|^附录：/, ""))}</h2>
${intro.map(p => `<p class="intro">${inline(p)}</p>`).join("\n")}</div>
<nav class="subtoc" aria-label="${inline(chapter)}小节">
${shortcuts.join("\n")}
</nav>
${sections.join("\n\n")}
</section>`;
  }).join("\n\n");
  return (html.slice(0, html.indexOf(start) + start.length) + "\n" + body + "\n" + html.slice(html.indexOf(end)))
    .replace(/(<[^>]+ data-revision>)[\d.]+/g, (_, tag) => tag + revision);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const output = buildBook();
  if (process.argv.includes("--check")) {
    if (output !== read(page)) throw Error("F1 规则书未同步，请执行 node tools/rulebook/build.mjs");
  } else writeFileSync(page, output);
}
