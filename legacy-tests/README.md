# 知行台回归测试指南

本仓库有两组不同用途的测试，必须区分：

- `legacy-tests/`：V21.2.10 旧版的 Node 与 Chromium 回归，仅用于确认旧数据格式、交互和兼容行为仍可被复现。它们不是 Vue 新应用的端到端测试。
- `tests/`：Vue 新架构的 Node/Vitest 合同测试，以及 `tests/e2e/` 中的真实浏览器冒烟测试。

## 环境要求

- Node.js 22.12 或更高版本（与项目 `package.json` 保持一致）。
- 浏览器测试使用 Python 3.12 和 Playwright 1.65.3；Chromium 使用 Playwright 自行安装的浏览器版本，不依赖系统预装的 `/usr/bin/chromium`。
- 本地安装浏览器测试依赖：

```bash
python -m pip install playwright==1.65.3
python -m playwright install chromium
```

Linux CI 如需安装系统级浏览器依赖：

```bash
python -m playwright install --with-deps chromium
```

## Vue 新架构测试

安装依赖并运行单元、领域与集成合同测试：

```bash
npm ci
npm test
npm run build
```

`npm test` 运行 `tests/*.test.mjs` 和 Vitest 测试。Vue 浏览器冒烟测试通过本地生产预览运行，不需要真实 Supabase 账号，也不会连接生产数据：

```bash
VITE_BASE_PATH=/ VITE_SUPABASE_URL= VITE_SUPABASE_PUBLISHABLE_KEY= npx vite build --mode e2e --outDir dist-e2e
npx vite preview --host 127.0.0.1 --port 4173 --strictPort --outDir dist-e2e
```

在另一个终端运行：

```bash
python tests/e2e/vue-workspace-smoke.py
```

当前 Vue 浏览器测试覆盖日常记录的创建、编辑、删除撤销、跨刷新撤销队列恢复与立即永久删除；记账覆盖两名记账人创建、收支类别和事项模板创建、模板录入时自动套用默认类别、模板改名/删除且历史交易名称快照不变、收入/支出/结余汇总、类别分布与人员贡献、月/近三个月/全部时间范围、收支类型/记账人筛选及刷新留存；资源收藏覆盖新增、编辑（含自身 URL 不误判重复）、HTTP(S) URL 边界与规范化重复拦截、分类/标签/全文筛选、删除撤销；知识库覆盖富文本正文新增、加粗格式、分类/全文筛选、元数据编辑、刷新后 IndexedDB 与格式留存、删除撤销，以及未登录模式下的本地 PNG/文本附件上传、SVG 内嵌拒绝、刷新后图片读取、附件下载和删除撤销时媒体引用保留。该媒体浏览器验收只验证 IndexedDB 本地模式；不连接真实 Auth，不上传或删除 Supabase Storage 对象。远程私有 Bucket 的上传、字节复用、用户隔离、下载与删除仍需专用测试账号另行验收；JSON 备份覆盖导出下载、Schema V5 有效导入、损坏 JSON 拒绝且原工作区不变、刷新后恢复及已有本地媒体引用保留。JSON 不包含媒体二进制，完整附件归档应使用 ZIP。Vue Chromium 现已覆盖 ZIP manifest/CRC 与原始附件字节校验、损坏媒体校验失败时拒绝恢复且工作区不变、在全新浏览器配置中恢复 PNG/文本附件、刷新后图片解码及附件精确下载。该测试仅验证本地 IndexedDB 恢复；真实 Supabase Storage 下载/上传和跨用户媒体复用仍需专用测试账号验收。Recovery mode 浏览器验收覆盖损坏旧版 localStorage 触发恢复保护、原始快照 TXT 下载、未下载前禁止清空、损坏 JSON/ZIP 拒绝且恢复区不退出、有效 JSON/ZIP 恢复、ZIP 附件重建、下载原文后初始化空工作区，以及刷新后原始 Recovery snapshot 仍保留。

## 旧版 V21.2.10 Node 回归

```bash
npm run test:legacy
```

该命令运行 `legacy-tests/*.test.cjs`，不包含 Python/Chromium 测试。

## 旧版 V21.2.10 Chromium 回归

旧版源文件已迁移至 `public/legacy/`。浏览器脚本统一从该目录读取旧版 HTML、CSS 和 JavaScript，运行时不访问生产 Supabase。

可运行全部旧版浏览器测试：

```bash
for test in legacy-tests/*-chromium.py; do
  python "$test"
done
```

也可以单独运行：

```bash
python legacy-tests/bugfix-regressions-chromium.py
python legacy-tests/knowledge-note-attachment-cleanup-chromium.py
python legacy-tests/ledger-module-chromium.py
python legacy-tests/phase1-editor-race-chromium.py
python legacy-tests/phase2-media-backup-chromium.py
python legacy-tests/phase2-sync-sdk-chromium.py
python legacy-tests/phase3-performance-chromium.py
python legacy-tests/resource-library-chromium.py
python legacy-tests/rich-editor-composition-chromium.py
python legacy-tests/rich-editor-full-tool-matrix-chromium.py
python legacy-tests/ui-layout-chromium.py
python legacy-tests/v21.2.0-offline-media-chromium.py
```

这些脚本只对旧版 V21.2.10 做回归，不可以用来证明 Vue 新应用功能已经完成迁移。

## 真实环境验收边界

自动化测试主要验证本地逻辑、浏览器交互和兼容契约；它们不等同于生产环境端到端验收。生产发布前仍需使用专用测试账号和随机测试数据验证：

1. 不同 Auth 用户之间的工作区和私有 Storage 隔离。
2. 新附件上传、重复导入复用、下载、删除和用量刷新。
3. 两台设备同时编辑时的 revision CAS 冲突处理。
4. 网络中断、恢复、登录过期和待核验媒体队列恢复。
5. 真实 HTTPS 源下关闭并重启浏览器后的 IndexedDB 附件持久化。
6. 使用 disposable 测试用户执行云端媒体盘点和人工清理。

测试 SQL 位于 `supabase/tests/workspace-rls-smoke-test.sql`。未经完整扫描和版本/身份核对，不得对生产 Storage 执行清理。
