// node tools/token-ring-preview/build.mjs [Token-Ring.html]
import { readFileSync, writeFileSync } from "node:fs";
const read = (path) => readFileSync(new URL(path, import.meta.url));
// 离线预览直接提供内嵌图标，不依赖 Foundry 的 BUFF 注册表。
const source = read("../../module/helpers/token-ring-hud.mjs").toString()
  .replace(/^import .* from "\.\/buff-display\.mjs";$/m, "const resolveBuffMeta = buff => buff;")
  .replace(/^import .* from "\.\/(sanity|actor-types|scene-level)\.mjs";$/gm, (_, name) =>
    read(`../../module/helpers/${name}.mjs`).toString());
// 离线嵌入正式投影函数。不会调用 init / ready 或加载 Foundry。
const html = read("template.html")
  .toString()
  .replace("/* projection */", () => source)
  .replace("/* preview */", () => read("preview.js").toString())
  .replace(
    /asset:([^"]+\.webp)/g,
    (_, file) =>
      "data:image/webp;base64," +
      read("../../assets/" + file).toString("base64"),
  );
writeFileSync(process.argv[2] || "Token-Ring.html", html);
