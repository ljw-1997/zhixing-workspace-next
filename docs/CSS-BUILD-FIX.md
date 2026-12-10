# CSS 构建错误修复记录

## 现象

Vite 构建在 `vite:css-post` 阶段由 Lightning CSS 报告 `Unexpected end of input`。

## 根因

`src/styles/main.css` 的 `@media(max-width:640px)` 在 `.welcome-panel .button` 后被提前关闭。后续 `.sidebar`、`.nav-groups`、`.main-shell` 等移动端导航/布局规则因此落在媒体查询之外，文件尾部又遗留一个没有匹配开启块的 `}`。

## 修复

1. 移除 `.welcome-panel .button` 规则后的提前 `}`，让后续移动端布局规则继续处于 640px 媒体查询内部。
2. 保留文件末尾的 `}`，用于关闭整个移动端媒体查询。
3. 新增 `scripts/check-css-structure.mjs`，扫描工程内 CSS 的花括号、括号、中括号、字符串和注释配对。
4. 新增 `tests/css-structure.test.mjs`，覆盖全工程 CSS 结构、移动端规则归属和多余尾括号回归。
5. 增加 `prebuild` 生命周期脚本，`npm run build` 会在 Vue/TypeScript/Vite 构建前执行 CSS 结构检查。

## 已执行验证

- `node scripts/check-css-structure.mjs`：通过，检查 2 个 CSS 文件。
- `node --test tests/*.test.mjs`：14/14 通过。
- tinycss2 CSS parser：`src/styles/main.css` 与 `public/legacy/styles.css` 均为 0 个解析错误。
- 确认 `.sidebar`、`.sidebar-foot` 等移动端覆盖规则位于 `@media(max-width:640px)` 内。

当前执行环境没有为该 ZIP 安装 `node_modules`，因此没有声称 Vite/Lightning CSS 的完整生产构建已在本环境通过。依赖安装后仍应运行 `npm run build` 做最终验收。
