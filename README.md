# 知行台 · Zhixing Workspace Next

这是知行台 V21.2.10 的渐进式重构仓库，目标是在保留原有业务功能与数据协议的前提下，迁移到 Vue 3 + TypeScript，并保持本地优先与 Supabase 多设备同步。

## 当前仓库状态

仓库已初始化并提交了工程配置骨架。**完整应用源码还没有全部写入 GitHub**：请先下载本次交付的 `zhixing-workspace-next-supabase-ready.zip`，按 [完整源码导入步骤](docs/IMPORT-FULL-SOURCE.md) 展开到仓库根目录，然后安装依赖、运行测试并提交。完成这一步之前，当前仓库不能直接构建或部署应用。

完整源码包包含 146 个文件，包含：
- Vue 3、TypeScript、Vite、Pinia、Vue Router 页面与服务
- Dexie / IndexedDB 本地工作区和 V21.2.10 Schema v5 兼容迁移
- `public/legacy/` 下完整 V21.2.10 兼容运行时
- Supabase migrations、RLS、私有 Storage 策略
- 新架构与旧版 306 项回归测试
- GitHub Actions Pages 部署工作流及完整部署文档

## 技术栈

- Vue 3、TypeScript、Vite
- Pinia、Vue Router
- Dexie / IndexedDB
- Supabase Auth、PostgreSQL、Realtime、Private Storage
- Vitest、Node.js regression tests
- GitHub Actions + GitHub Pages

## Supabase 后端

新 Supabase 项目 `zhixing` 已初始化：
- Project Ref：`aotkbnjdyhsvujlwwycs`
- URL：`https://aotkbnjdyhsvujlwwycs.supabase.co`
- 区域：Tokyo（`ap-northeast-1`）
- 数据库：PostgreSQL 17
- 已部署 `embedded_learning_workspaces`、用户级 RLS、私有 `knowledge-media` Bucket 和 Realtime publication。

前端只能使用 Supabase Publishable/anon 公钥。绝不能将 `service_role` 或 `sb_secret` 密钥放进浏览器、源码或 GitHub Pages。

## 导入完整源码

请按 [docs/IMPORT-FULL-SOURCE.md](docs/IMPORT-FULL-SOURCE.md) 操作：
1. 下载并解压完整工程 ZIP。
2. 将 `zhixing-workspace-next/` 目录内容复制到仓库根目录。
3. 执行 `npm install`、`npm run typecheck`、`npm test`、`npm run test:legacy` 和 `npm run build`。
4. 提交生成的 `package-lock.json` 和所有源码到 `main`。

## 正式切换原则

旧版站点、旧 Supabase 项目和本地 ZIP 备份必须保留，直到新版本全部模块、附件、跨设备同步及恢复流程通过验收。当前阶段不代表所有业务模块均已完成 Vue 重写。
