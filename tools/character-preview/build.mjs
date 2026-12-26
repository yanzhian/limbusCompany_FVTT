// node tools/character-preview/build.mjs [output.html]
import { readFileSync, writeFileSync } from "node:fs";
const read = (path) => readFileSync(new URL(path, import.meta.url));
const script = read("menu.js").toString();
const html = read("template.html")
  .toString()
  .replace("<!-- styles -->", () => "<style>" + read("menu.css") + "</style>")
  .replace("<!-- script -->", () => "<script>" + script + "</script>")
  .replace(
    /asset:([^"'()]+?\.(webp|svg|png))/g,
    (_, file, type) =>
      "data:image/" +
      (type === "svg" ? "svg+xml" : type) +
      ";base64," +
      read("../../assets/" + file).toString("base64"),
  );
writeFileSync(process.argv[2] || "Character-menus.html", html);
