// 导出供 V13 最终版直接运行的只读脚本宏，无须覆盖旧系统或安装额外模组。
import { writeFileSync } from "node:fs";
import { worldSnapshot, downloadSnapshot } from "../../module/helpers/world-check.mjs";
const macro = `(async () => {
${worldSnapshot}
${downloadSnapshot}
downloadSnapshot(await worldSnapshot(game, CONFIG));
})().catch(error => ui.notifications.error(error.message));\n`;
writeFileSync(process.argv[2] ?? "Limbus-V13-check.js", macro);
