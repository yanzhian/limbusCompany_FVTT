import { showSystemDialog } from "../helpers/system-dialog.mjs";
import { checkRows, downloadSnapshot, worldSnapshot } from "../helpers/world-check.mjs";

export async function showWorldCheck() {
  if (!game.user?.isGM) return;
  const current = await worldSnapshot(game, CONFIG);
  return showSystemDialog({
    title: "V14 升级检查",
    content: `<div class="limbuscompany" data-world-check>
      <p data-version></p>
      <label>选择同一世界的升级前报告（可选）<input type="file" accept=".json,application/json"></label>
      <p role="status"></p>
      <div style="max-height:45vh;overflow:auto"><table>
        <thead><tr><th>检查项</th><th>升级前</th><th>当前</th></tr></thead>
        <tbody></tbody>
      </table></div>
      <p>只读取数量和版本。未链接的 Token 不计入独立角色数。数量相同仍需检查物品内容和权限。</p>
    </div>`,
    render: html => {
      const root = html[0].querySelector("[data-world-check]");
      root.querySelector("[data-version]").textContent = `Foundry ${current.core} · 系统 ${current.system} · 适配目标 14.371`;
      const status = root.querySelector('[role="status"]');
      function draw(baseline) {
        const rows = checkRows(current, baseline);
        const count = rows.filter(row => row.issue).length;
        const tbody = root.querySelector("tbody");
        tbody.replaceChildren();
        for (const { label, now, before, issue } of rows) {
          const row = tbody.insertRow();
          if (issue) row.style.color = "#ff9464";
          row.insertCell().textContent = (issue ? "⚠ " : "") + label;
          row.insertCell().textContent = before === undefined ? "—" : before ?? "读取失败";
          row.insertCell().textContent = now ?? "读取失败";
        }
        status.textContent = count ? `有 ${count} 项差异或异常，请逐项核对。`
          : baseline ? "与导入报告的数量一致。" : "当前计数未见异常，尚未导入对照报告。";
      }
      draw(null);
      root.querySelector('input[type="file"]').onchange = async event => {
        const file = event.currentTarget.files[0];
        if (!file) return draw(null);
        try {
          if (file.size > 65536) throw new Error();
          const source = JSON.parse(await file.text());
          if (!source) throw new Error();
          draw(source);
        } catch {
          draw(null);
          status.textContent = "无法读取对照报告，请选择由升级检查导出的 JSON。";
        }
      };
    },
    buttons: {
      download: { label: "导出当前报告", callback: () => downloadSnapshot(current) },
      cancel: { label: "关闭" },
    },
    default: "cancel",
  }, { width: 475 });
}
