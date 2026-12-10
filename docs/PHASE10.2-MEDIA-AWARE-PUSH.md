# Phase 10.2 — Vue 媒体感知手动推送

## 目标与行为

将 V21.2.10 的本地媒体上传准备流程带入 Vue 的**用户主动推送**操作。仍然不增加自动云端推送；用户必须先读取当前云端 revision，再在设置页明确确认推送。

## 新增实现

- `src/services/workspaceMediaSyncService.ts`：从 Workspace v5 知识卡片 HTML 收集真实媒体引用；验证当前登录用户；读取本机 IndexedDB Blob 和元数据；使用本地媒体 UUID 构建确定性 Storage 路径；将旧版 data URL 转为 Blob；最多两个并发 worker 上传；重写引用并严格验证转换后的工作区。
- `src/domain/media/workspace-media-sync-utils.mjs`：Base64 附件解析、ZIP MIME 别名规范化和有界并发。
- `src/domain/media/media-reconciliation-queue.mjs`：每个用户、每个 Storage 对象独立存储待核验 key，避免多个标签页同时更新一个 JSON 数组产生读改写丢失。
- `SettingsView.vue`：手动推送时先准备媒体，再调用现有 revision CAS 推送服务。仅当云端确认后，才尝试把同一版本的本地引用替换为云端引用。
- `workspace.ts`：新增 `applyMediaReferenceRewrite`，以 IndexedDB 当前 fingerprint 执行原子替换并生成 Recovery snapshot；保留 Undo 队列和本地媒体 Blob。

## 关键顺序

1. 读取本地 Workspace 的稳定快照及 fingerprint。
2. 识别本地 IndexedDB / 旧版 Base64 / 当前账号私有 Storage 引用；外部账号 Storage 引用直接拒绝。
3. 在任何 Storage 上传开始前，将本次所有候选 Storage 引用写入当前用户隔离的持久核验队列。
4. 按稳定对象 ID 上传媒体，最多两个并发；已有确定性对象只有经下载并逐字节比较后才复用。
5. 在内存中重写 snapshot 的媒体引用；检查不再包含 IndexedDB、data 或 blob 引用。
6. 使用原有 `pushWorkspaceWithRetry` 与 revision CAS 提交 JSON。409 冲突不会自动重试覆盖。
7. 只有 CAS 返回确认成功后，才使用本地 fingerprint CAS 更新 IndexedDB 引用，并保留替换前 Recovery snapshot。

## 故障与数据保护

- 上传部分成功、Storage 响应不确定、页面刷新或 CAS 冲突时，候选引用仍留在持久核验队列；本地 IndexedDB 源文件不变。
- CAS 失败不会把新媒体引用写入本地工作区，也不会删除任何云端对象。
- CAS 成功后，如果本地 fingerprint 已变化或旧版镜像检查失败，则不替换本地引用；保留本地新修改，并把云端已确认的 snapshot 指纹作为同步基线。
- 本切片不清理旧版 IndexedDB 原件，不实现云端对象删除，不自动处理核验队列。后续核验必须联合本地、云端、Recovery、Undo 和编辑器引用来源后再决定是否移除队列项/对象。
- 旧版 V21.2.10 自动媒体同步管线保留，不做删除或切换。

## 本阶段不做

- 不自动推送或拉取。
- 不在后台自动合并冲突。
- 不删除 Storage 对象或本地 IndexedDB Blob。
- 不更改 Supabase Schema、Bucket、RLS 或 Storage 策略。
- 不修改旧版同步入口。

## 验收

```bash
npm run typecheck
npm test
npm run test:legacy
npm run build
```
