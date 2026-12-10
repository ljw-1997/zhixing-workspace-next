# 阶段一交付状态（2026-12-10）

## 已完成

- 新建 Vue 3 + TypeScript + Vite 工程骨架及 hash 路由。
- 建立 Pinia workspace store 与 Dexie IndexedDB 存储/恢复 Repository。
- 复用 V21.2.10 Schema V5 校验器和归一化字段规则。
- 实现旧 localStorage 首次迁移、变更检测、显式重新导入、JSON 导入/导出与替换前恢复快照。
- 实现 Supabase Auth、每用户工作区读取、revision compare-and-swap 写入、Realtime 变更通知。
- 推送路径阻止未上传的本地/内嵌媒体引用，防止跨设备附件断链。
- 新旧 Supabase 配置键镜像，保留旧版私有媒体同步入口和同域 Auth session。
- 创建新界面：总览、只读记录/资源/知识清单、记账统计只读页、设置/云端管理。
- 原 V21.2.10 运行文件原样保留在 `public/legacy/`，完整旧版功能可继续使用。
- 保留 workspace、storage、usage monitor SQL 和可选 Edge Function。
- 加入 GitHub Actions Pages 自动构建与发布工作流。
- 新架构 Node.js 测试 10/10 通过。
- 原版回归测试在隔离临时目录执行 306/306 通过。

## 尚未完成 / 上线前必须验证

- npm registry 在当前执行环境不可达，`npm install` 超时；尚未生成 `package-lock.json`。
- 尚未执行 `vue-tsc` 真实依赖类型检查、Vite build 和真实浏览器 e2e。
- GitHub 账号当前可见仓库为空，连接器不提供新建空仓库操作；需要在 GitHub 网页创建新仓库并按部署文档 push。
- Supabase 当前项目列表为空。尚未创建新项目、执行 SQL、配置 Auth 回调或做在线 RLS/Storage 验证。
- 新 Vue 编辑体验未全量迁移：记录/资源/知识 CRUD、Tiptap 完整工具栏、媒体上传/清理、ZIP 完整备份恢复、记账 CRUD 与高级统计仍由旧版兼容入口承接。

## 放行条件

只有本地依赖安装、`npm run typecheck`、`npm test`、`npm run test:legacy`、`npm run build` 全部成功，且新 Supabase RLS/Storage/多设备/附件恢复验收通过后，才建议将新站作为唯一正式入口。


## Supabase online deployment update (2026-12-10)

The user's new Supabase project `zhixing` was confirmed as Project Ref `aotkbnjdyhsvujlwwycs` (Tokyo `ap-northeast-1`, PostgreSQL 17, `ACTIVE_HEALTHY`). The two migrations `20261210011211_zhixing_workspace_schema_v1` and `20261210011213_zhixing_private_knowledge_media_v1` were successfully applied and are tracked remotely. Verification confirmed the workspace table shape, authenticated-only grants, three owner-scoped RLS policies, private `knowledge-media` bucket (50 MiB/object), four path-owner storage policies, and Realtime publication membership. Supabase issue checks for security, performance, and health completed with no findings. A real-user Auth end-to-end test is still pending because no test identity was created.


### Verification follow-up

- New architecture Node tests: 10/10 passed (`node --test tests/*.test.mjs`).
- Legacy V21.2.10 Node regression suite: 306/306 passed (`npm run test:legacy`).
- Supabase database metadata verification: workspace schema, RLS policies, role grants, private bucket, storage policies, and Realtime membership all match the intended contract. `anon` has no workspace SELECT/INSERT privileges; `authenticated` has SELECT/INSERT/UPDATE and no DELETE.
- Supabase Security / Performance / Health issue checks completed with no findings.
- `npm install --no-audit --no-fund` timed out against the npm registry in the execution environment. Therefore no lockfile was generated and `vue-tsc` / Vite production build are not yet verified. GitHub Actions now requires `npm ci` and will not publish without the committed lockfile.
