# 知行台 · Zhixing Workspace Next

知行台 V21.2.10 的渐进式重构工程。目标是在保留原有业务能力、数据 Schema 和媒体资产的前提下，迁移到 Vue 3 + TypeScript，并保持本地优先与 Supabase 多设备同步。

> **当前为渐进式迁移版本，不是旧版全部功能的一次性替换。** 新 Vue 版已接入本地数据层，并正在逐个承接业务模块。未迁移的新旧业务能力仍通过 `public/legacy/` 保持可用；在所有模块、附件、恢复和同步流程验收完成前，不要删除旧版入口或旧备份。

## 技术栈

- Vue 3、TypeScript、Vite
- Pinia、Vue Router
- Dexie / IndexedDB
- Supabase Auth、PostgreSQL、Realtime、私有 Storage
- Tiptap、DOMPurify
- Node.js test runner、Vitest
- GitHub Actions、GitHub Pages

依赖版本固定并提交 `package-lock.json`。CI 使用 `npm ci` 安装锁定依赖。

## 当前迁移进度

### 已迁移到 Vue

- 总览（工作区统计与最近活动）。
- 日常记录：月历、月份切换、日期跳转、领域筛选、统计、当天记录、详情、新增、编辑、删除及 10 秒撤销。
- 本地数据通过 Dexie 事务写入，Schema v5 严格校验。
- 新旧版本并行期间检查 IndexedDB fingerprint 与旧版 localStorage 镜像，发现外部更新时拒绝静默覆盖。

### 仍由旧版完整模块承接

- 记账完整 CRUD、人员/类别/事项管理及高级统计。
- 资源收藏新增、编辑、去重、标签生命周期等完整交互。
- 知识库 Tiptap 富文本编辑体验、图片/附件上传、清理与预览。
- 完整 ZIP 媒体备份/恢复、媒体迁移及高级同步管理。

旧版 V21.2.10 原始运行文件保留在 `public/legacy/`，新应用侧栏可进入完整旧版工作台。

详细记录见 [阶段状态](docs/PHASE1-STATUS.md) 和 [日常记录迁移说明](docs/PHASE2-RECORDS.md)。

## 本地运行与检查

要求 Node.js `>=22.12.0`。

```bash
npm ci
npm run dev
```

```bash
npm run typecheck
npm test
npm run test:legacy
npm run build
```

`npm run build` 会先运行 CSS 结构检查，再做 TypeScript 检查和 Vite 生产构建。GitHub Actions 也执行新架构测试、旧版回归测试与 Pages 部署。

## Supabase 环境

新项目 `zhixing`：

- Project Ref：`aotkbnjdyhsvujlwwycs`
- URL：`https://aotkbnjdyhsvujlwwycs.supabase.co`
- 区域：Tokyo（`ap-northeast-1`）
- PostgreSQL：17
- 已部署 `embedded_learning_workspaces`、用户级 RLS、私有 `knowledge-media` Bucket、Realtime publication。

前端只允许使用 Publishable / anon 公钥。严禁将 `service_role` 或 `sb_secret` 密钥放入浏览器、仓库或 Pages 构建变量。

## 部署

- [GitHub Pages / Supabase 部署指南](docs/DEPLOYMENT.md)
- [架构设计](docs/ARCHITECTURE.md)

Pages 仓库：<https://github.com/ljw-1997/zhixing-workspace-next>。

## 数据安全原则

1. 工作区继续兼容 V21.2.10 Schema v5；记账金额沿用整数分。
2. 旧 localStorage 数据首次迁移前严格校验；损坏内容进入恢复保护，不覆盖。
3. 全量替换本地工作区前自动保存恢复快照。
4. 普通 JSON 备份不包含媒体二进制；完整媒体备份由 ZIP 管线承接。
5. 云端推送使用 revision compare-and-swap，冲突不自动覆盖。
6. 浏览器只使用 Supabase Publishable / anon key。
7. 用户工作区和媒体对象由 RLS / Storage policy 隔离，媒体 Bucket 保持私有。
8. 新版 IndexedDB 是新架构本地数据主存储；旧版 localStorage 仅作兼容镜像，不可把二者当作两个独立工作区同时编辑。

## 验收原则

每个模块完成迁移后，先通过单元/集成测试，再通过 GitHub Actions 类型检查、旧版回归和生产构建；关键交互还要补充浏览器 E2E。只有所有模块、附件生命周期、备份恢复和多设备同步均验收后，才正式移除旧版兼容入口。
