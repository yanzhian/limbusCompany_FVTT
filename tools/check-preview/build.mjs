// node tools/check-preview/build.mjs [output.html]
import { readFileSync, writeFileSync } from "node:fs";
const read = (path) => readFileSync(new URL(path, import.meta.url));
const prompt = read("../../module/helpers/check-prompt.mjs").toString()
  .replaceAll("export function", "function");
const script = prompt + "\n" + read("check.js");
const promptStyles = read("../../styles/fullscreen-loot.css").toString()
  .split("/* 共用确认框 */")[1];
if (!promptStyles) throw Error("Missing check dialog styles");
const html = read("template.html")
  .toString()
  .replace("<!-- styles -->", () => "<style>" + read("check.css") + promptStyles + "</style>")
  .replace("<!-- script -->", () => "<script>" + script + "</script>")
  .replace(
    /asset:([^"'()]+?\.(webp|svg|png))/g,
    (_, file, type) =>
      "data:image/" +
      (type === "svg" ? "svg+xml" : type) +
      ";base64," +
      read("../../assets/" + file).toString("base64"),
  );
writeFileSync(process.argv[2] || "Attribute-Check.html", html);
