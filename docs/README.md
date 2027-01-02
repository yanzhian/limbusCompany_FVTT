# 郊区幸存者 · F1 规则书

`index.html` 是自带样式、搜索与范围示意图的单页文件。无需联网、安装依赖或启动开发服务器。禁用脚本时仍可从目录阅读正文。`.nojekyll` 用于静态发布。

| 入口 | 地址 |
|---|---|
| F1 或设置侧栏的【规则书】 | `systems/limbusCompany_FVTT/docs/index.html`，使用当前系统版本作为缓存参数 |
| 设置侧栏的【规则书（在线版）】 | https://yanzhian.github.io/limbusCompany_FVTT/ ，随 GitHub Pages 发布更新 |

## 修改规则

1. 先编辑 `策划文件/规则书.md`。更新开头的「规则修订」号，保留目录、六章顺序和各章连续的小节编号。修订号表示最近一次规则书更新，系统版本可以继续递增。
2. 正文可使用二、三级标题、单段文字、加粗、行内代码、列表、表格和单段引用。经验表保留原格式，生成时会逐级核对 `module/config.mjs`。三个插图标记对应网页里同名的 `figure`。
3. 在仓库根目录执行 `node tools/rulebook/build.mjs`，再执行 `node --test tests/rulebook.test.mjs`。只检查是否同步可用 `node tools/rulebook/build.mjs --check`。建议使用 Node 22 或更新版本。
4. 网页外框、常用入口、搜索脚本和插图可直接在 `index.html` 里调整。生成器会重排正文标记之间的内容，保留插图。调整小节编号后需核对常用入口的指向。

把原稿与生成后的网页一起提交。发布 F1 本地规则书只需让系统分发包包含 `docs/index.html`，在线版须另行发布。
