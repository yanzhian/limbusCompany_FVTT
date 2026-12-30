import { showSystemDialog } from "../helpers/system-dialog.mjs";
import { checkActorUpdates, checkRows, downloadSnapshot, missingTokenRows, worldSnapshot } from "../helpers/world-check.mjs";

export async function showWorldCheck() {
  if (!game.user?.isGM) return;
  const current = await worldSnapshot(game, CONFIG);
  return showSystemDialog({
    title: "V14 升级检查",
    content: `<div class="limbuscompany" data-world-check>
      <p data-version></p>
      <label>选择同一世界的升级前报告（可选）<input type="file" accept=".json,application/json"></label>
      <p role="status"></p>
      <div style="max-height:45vh;overflow:auto">
        <button type="button" data-probe>检查角色更新（仅内存副本）</button>
        <p data-probe-result></p>
        <details data-missing hidden><summary></summary><ol></ol></details>
        <table>
        <thead><tr><th>检查项</th><th>升级前</th><th>当前</th></tr></thead>
        <tbody></tbody>
      </table></div>
      <p>报告仅导出版本与统计数量。角色名称、坐标和错误详情只在本机显示。</p>
    </div>`,
    render: html => {
      const root = html[0].querySelector("[data-world-check]");
      root.querySelector("[data-version]").textContent = `Foundry ${current.core} · 系统 ${current.system} · 适配目标 14.371`;
      const status = root.querySelector('[role="status"]');
      const missing = root.querySelector("[data-missing]");
      if (current.counts.missingActors) {
        missing.hidden = false;
        missing.querySelector("summary").textContent = `展开查看 ${current.counts.missingActors} 个失去角色引用的 Token`;
        const list = missing.querySelector("ol");
        for (const row of missingTokenRows(game)) {
          const li = document.createElement("li");
          li.textContent = `${row.scene} · ${row.token} (${row.position}) · 角色 ID ${row.actorId}`;
          list.appendChild(li);
        }
      }
      root.querySelector("[data-probe]").onclick = () => {
        const { checked, failures } = checkActorUpdates(game);
        const byStep = {};
        for (const { step } of failures) byStep[step] = (byStep[step] ?? 0) + 1;
        current.actorUpdateCheck = { checked, failed: failures.length, byStep };
        const result = root.querySelector("[data-probe-result]");
        result.textContent = `已检查 ${checked} 个角色，${failures.length} 个失败。仅检查本地校验流程。`;
        for (const { actor, step, message } of failures) {
          const line = document.createElement("span");
          line.style.display = "block";
          line.textContent = `${actor} · ${step} · ${message}`;
          result.appendChild(line);
        }
      };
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
