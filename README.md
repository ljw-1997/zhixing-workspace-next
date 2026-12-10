# 知行台 · Vue 3 重构工程（阶段一）

这是知行台 V21.2.10 的架构重构工程。当前交付完成了新工程骨架、旧版 V5 工作区 Schema 兼容、本地 IndexedDB 存储、迁移/恢复边界、Supabase Auth/工作区 revision 同步服务、设置页，以及 GitHub Pages 部署配置。

> **阶段一不是全量功能迁移完成版。** 所有 V21.2.10 原版运行文件以 `public/legacy/` 原样保留，可从新工作台左侧「完整旧版工作台」进入。新 Vue 页面目前提供总览和只读列表；记录/资源/知识卡片编辑、富文本编辑器、图片和附件操作、完整记账 CRUD/统计、ZIP 媒体备份等高级交互尚未逐个迁入新 Vue 组件。重构期间这些功能继续由原版完整实现承接，避免功能缺口和双写。

## 技术栈

- Vue 3 + TypeScript + Vite
- Vue Router + Pinia
- Dexie / IndexedDB（本地结构化工作区）
- Supabase JS、Auth、PostgreSQL RLS、Realtime、私有 Storage
- Tiptap（下一阶段富文本编辑器迁移依赖）+ DOMPurify
- Node.js test runner + Vitest（单元测试）
- GitHub Actions + GitHub Pages

依赖使用精确版本号；首次安装后必须提交生成的 `package-lock.json`；GitHub Actions 强制使用 `npm ci`，没有 lockfile 时不会部署。

## 目录

```text
src/
  app/                    路由与应用入口
  domain/workspace/       Schema v5、领域模型、纯数据归一化
  infrastructure/db/      Dexie 数据库与 Repository
  infrastructure/supabase/公开配置与按需加载客户端
  services/               旧数据迁移、备份、云端访问
  stores/                 Pinia 工作区状态
  views/                  新 Vue 页面
  styles/                 全局样式
public/legacy/             原 V21.2.10 完整前端兼容入口
supabase/migrations/       已在新 Supabase 项目执行的版本化迁移
supabase/sql/              工作区表、RLS、Storage 与可选容量 SQL
supabase/functions/        可选容量监控 Edge Function
supabase/tests/            RLS 冒烟 SQL
legacy-tests/              原版回归用例快照
tests/                     新架构测试
```

## 本地运行

要求 Node.js `>=22.12.0`。

```bash
npm install
npm run typecheck
npm test
npm run build
npm run dev
```

第一次 `npm install` 会生成 `package-lock.json`，请将它一并提交。以后使用 `npm ci` 安装锁定依赖。

### 测试

```bash
# 新架构纯逻辑与安全契约测试 + Vitest
npm test

# 原 V21.2.10 全部 Node 回归测试（在临时目录隔离执行）
npm run test:legacy

# 仅 Vitest
npm run test:unit
```

旧版浏览器回归脚本也保留在 `legacy-tests/`，需要 Python、Chromium/Playwright 或对应运行时；不是默认 npm test 的一部分。

## 数据安全原则

1. 工作区 Schema 先保持 V5 兼容；记账金额仍为整数分。
2. 首次迁移旧 localStorage 前，先校验完整数据；损坏原文进入 IndexedDB recovery，不覆盖。
3. 覆盖本地工作区前自动保存恢复快照。
4. 导入 JSON 会校验 Schema 并保存本地快照；JSON 不包含媒体二进制。完整媒体备份仍使用旧版 ZIP。
5. 云端推送必须带上已读取的 revision，使用 compare-and-swap；冲突不自动覆盖。
6. 浏览器只使用 Supabase publishable/anon key，禁止 service_role / sb_secret key。
7. 每张用户表启用 RLS；Storage Bucket 保持私有，路径第一段为当前用户 UUID。
8. 新旧工程共用 Supabase URL/key 配置镜像及 Supabase 浏览器会话，旧版媒体工作流可以继续使用同一项目。

## 当前交付状态

详见 [`docs/PHASE1-STATUS.md`](docs/PHASE1-STATUS.md)。阶段一保持旧版完整功能不断档，新 Vue 页面并非全功能迁移完成版。

## 新部署

Supabase 新项目 `zhixing` 已实际初始化并验收：Project Ref 为 `aotkbnjdyhsvujlwwycs`，区域 `ap-northeast-1`（Tokyo），状态 `ACTIVE_HEALTHY`。两条迁移已应用，详见 [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) 和 `supabase/migrations/`。

见 [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md)。

## 当前限制

- 当前环境无法访问 npm registry，依赖下载失败，因此尚未在本执行环境完成 `npm install`、`vue-tsc` 和 Vite production build。项目依赖和构建脚本已经写入，必须在有 npm 网络的机器上运行 `npm install`、`npm run typecheck`、`npm test`、`npm run build` 后再发布。
- 未自动创建 GitHub 仓库：当前已连接 GitHub 工具不提供 create repository 操作。
- GitHub 新仓库尚未创建：当前已连接 GitHub 工具不提供创建空仓库操作，需要在 GitHub 网页创建后推送。
- Supabase 项目 `zhixing` 已创建，数据库迁移、RLS、私有 Storage 和 Realtime 配置均已在线执行并核验；尚未使用真实 Auth 用户执行端到端登录/读写隔离冒烟测试。
