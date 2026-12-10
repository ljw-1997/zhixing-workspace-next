# Phase 10 — 统一媒体传输与同步

## 本阶段目标

把新版 Vue 工作台内散落在知识媒体上传、签名 URL、云端附件下载中的 Supabase Storage 访问，收敛到一个 owner-scoped transport。先统一鉴权、对象命名、幂等核验和 MIME/大小校验，再分阶段迁移本地 IndexedDB 媒体同步和回收流程。

## Phase 10.1 — 共享私有 Storage 传输层

已交付：


新增：

- `src/domain/media/private-media-utils.mjs` 与类型声明：媒体 UUID、稳定引用解析、私有对象路径生成、MIME allowlist、大小限制和分块二进制比较。
- `src/infrastructure/supabase/mediaStorage.ts`：共享 Storage 上传、下载和签名 URL 接口。
- `tests/private-media-utils.test.mjs`、`tests/private-media-storage-contract.test.mjs`：验证路径、所有者边界、MIME、大小、无覆盖上传、重试时的二进制一致性。
- 本地知识媒体上传、签名 URL 和完整 ZIP 导出的云端附件下载改用共享传输层。

## 安全与兼容约束

- Bucket 固定为私有 `knowledge-media`；每次上传、下载、签名 URL 都从 `auth.getUser()` 获取当前用户，并验证引用中的 owner UUID。
- 单附件继续限制为 50 MiB；只接受现有知识附件支持的图片、PDF、文本、CSV、Markdown、JSON、ZIP、Office 等 MIME。SVG/HTML 等可执行内容不作为媒体对象接受。
- 上传始终使用 `upsert: false`。对象 ID 可由调用方提供稳定 UUID；遇到网络错误或对象已存在时，只有在列表确认对象存在并下载后完成分块逐字节比较，才可判定为已上传/可复用。不会只凭文件名或大小认定相同。
- 下载与签名 URL 必须属于当前登录用户。签名 URL 默认 1 小时，并限制最大 1 小时。
- 新旧工作区媒体引用协议保持不变：`indexeddb-media://<uuid>` 与 `supabase-storage://knowledge-media/<owner-uuid>/<object-name>`。
- Phase 10.1–10.4 不调用 Storage `.remove()`，不执行 Storage 清理，不修改 Supabase Schema、Bucket、RLS 或现有云端数据。

## Phase 10.2 — Vue 媒体感知手动推送

已交付：

- `src/services/workspaceMediaSyncService.ts`：按 Workspace V5 中的真实富文本媒体引用收集本地 IndexedDB 和旧版 data URL 附件；对当前用户的云端引用执行 owner 校验。
- 本地媒体 UUID 被用作确定性 Storage 对象 ID；旧版 ZIP MIME 别名规范化；上传并发上限为 2。
- 每个候选 Storage 对象在上传前写入当前用户隔离的持久核验队列；队列按对象单独存 key，避免跨标签页共享 JSON 队列的读改写覆盖。
- Settings 手动推送先准备媒体和重写快照，再调用已有 revision CAS；只有 CAS 成功后才以本地 fingerprint CAS 替换本地引用。
- 新增的 `applyMediaReferenceRewrite` 为原本地版本保存 Recovery snapshot，并保留 Undo 队列。原 IndexedDB Blob 不删除。
- 上传中断、队列候选、CAS 冲突或本地状态发生变化时，源附件继续保留；持久队列等待后续只读引用核验。

本阶段仍是**手动推送**，没有新增自动推送、自动拉取、Storage 删除或本地 Blob 清理。底层 `supabaseWorkspaceService.pushWorkspaceWithRevision` 仍只接受已经转换完成的 JSON；Settings 页面负责先调用媒体准备服务。旧版 V21.2.10 的自动媒体同步入口仍保留。

## Phase 10.4 — 待核验媒体队列只读可视化

已交付：

- cloudMediaRepository.ts 读取 Phase 10.2 的按 owner 隔离待核验队列，并与当前 Storage 对象列表关联。
- 云端盘点报告分别展示旧版 GC 队列与 Vue 媒体待核验队列；条目会显示是否已出现在 Storage，以及当前工作区、Recovery、Undo、编辑器/租约等保护根是否仍引用该对象。
- 若新队列不可读、格式损坏或包含错误 owner，整个引用盘点标记为不完整；未发现引用的对象不会因此被标为安全候选。
- 盘点仍只读调用 Storage.list() 和工作区 SELECT；不清除队列，不执行 Storage 上传、移动或删除。

Phase 10.4 只增加队列可见性，不是自动垃圾回收器。候选记录即使已显示为未发现引用，也必须等待后续独立的人工复核和完整引用核验。
## 尚未迁移的流程

本切片**没有**替换 V21.2.10 的成熟工作区同步上传管线。旧版 `public/legacy/sync-client.js` 仍负责：

1. 将 IndexedDB / data URL 媒体转换为私有 Storage 对象；
2. 用本地媒体 UUID 生成稳定云端对象路径，避免请求响应丢失后重复创建；
3. 限制并发上传，构建工作区媒体引用映射；
4. 只有云端工作区 revision CAS 确认成功后才更新本机引用；
5. 上传中断或 CAS 失败时，将对象放入待核验队列；后续必须按当前工作区引用重新核验，不能立即删除。

底层 `supabaseWorkspaceService.ts` 仍然拒绝含 `indexeddb-media://`、`data:`、`blob:` 的纯 JSON 云端推送；Vue 设置页现在先调用 Phase 10.2 媒体准备服务，再把已转换的工作区提交给该 JSON CAS 方法。不能移除底层 fail-closed 保护。

## 后续切片顺序

- **Phase 10.3：** 已交付云端恢复前旧媒体引用迁移：先准备/上传 data URL 或可读取的本地 IndexedDB 媒体，再以远端 revision CAS 更新云端行，复查 revision 后才应用本地快照。缺失的本地原附件、其他所有者的 Storage 引用和并发变化均 fail closed；应用本地工作区仍通过 fingerprint CAS + Recovery snapshot。
- **Phase 10.5：** 在两套客户端通过多标签页、多设备、断网、CAS 冲突和恢复测试后，再评估旧版媒体同步代码退役；任何媒体清理/删除都应独立设计授权、二次复检和可回滚机制。

## 验收

```bash
npm run typecheck
npm test
npm run test:legacy
npm run build
```

必须继续通过既有 Phase 6–9 媒体、完整 ZIP、云端盘点、同步 CAS 与 V21.2.10 回归测试。
