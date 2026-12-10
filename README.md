# 知行台 · Zhixing Workspace Next

知行台 V21.2.10 的渐进式重构工程。目标是在不丢失原有功能和用户数据的前提下，将应用迁移到 Vue 3 + TypeScript，并保持离线优先与 Supabase 多设备同步能力。

## 技术栈

- Vue 3、TypeScript、Vite
- Pinia、Vue Router
- Dexie / IndexedDB
- Supabase Auth、PostgreSQL、Realtime、Private Storage
- Vitest、Node.js regression tests
- GitHub Actions + GitHub Pages

## 当前阶段

第一阶段建立新架构与数据兼容层。原版 V21.2.10 保留在 `public/legacy/` 作为完整功能兼容入口；新 Vue 页面逐步替换旧模块。旧版数据 Schema v5 与云端工作区表协议保持兼容。

已部署到 Supabase 项目 `zhixing` 的数据库对象：
- `public.embedded_learning_workspaces`
- 用户所有权 RLS 策略
- `knowledge-media` 私有 Storage Bucket
- 工作区 Realtime publication

## 本地运行

需要 Node.js 22.12 或更高版本。

```bash
npm ci
npm run dev
```

## 检查与构建

```bash
npm test
npm run typecheck
npm run build
```

## 环境变量

复制 `.env.example` 为 `.env.local`，确认 Supabase URL 和 publishable key。只允许使用 publishable/anon key 作为浏览器公开配置；绝不能把 `service_role` 或 `sb_secret` key 放入前端、仓库或 GitHub Pages。

GitHub Pages 项目站点需设置 `VITE_BASE_PATH=/<repository-name>/`。

## 部署文档

- [部署指南](docs/DEPLOYMENT.md)
- [架构说明](docs/ARCHITECTURE.md)
- [阶段状态](docs/PHASE1-STATUS.md)

## 数据安全原则

- 用户工作区属于本地优先数据；导入、恢复和云同步前均须验证数据形状。
- 使用 revision 乐观并发控制，不允许静默覆盖较新的云端快照。
- 私有媒体对象必须放在以 Supabase Auth user UUID 为首段的存储路径下。
- 未完成端到端媒体迁移前，不允许把仍引用本地 Blob/Data URL 的工作区推送到云端。
- 不删除旧版工程和原有数据，直到新旧两套功能完成验收。
