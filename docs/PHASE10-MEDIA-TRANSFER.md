# Phase 10 — 统一媒体传输基础层（第一切片）

## 本阶段目标

把新版 Vue 工作台内散落在知识媒体上传、签名 URL、云端附件下载中的 Supabase Storage 访问，收敛到一个 owner-scoped transport。先统一鉴权、对象命名、幂等核验和 MIME/大小校验，再分阶段迁移本地 IndexedDB 媒体同步和回收流程。

## 本切片交付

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
- 当前切片不调用 Storage `.remove()`，不执行 Storage 清理，不修改 Supabase Schema、Bucket、RLS 或现有云端数据。

## 明确尚未迁移的流程

本切片**没有**替换 V21.2.10 的成熟工作区同步上传管线。旧版 `public/legacy/sync-client.js` 仍负责：

1. 将 IndexedDB / data URL 媒体转换为私有 Storage 对象；
2. 用本地媒体 UUID 生成稳定云端对象路径，避免请求响应丢失后重复创建；
3. 限制并发上传，构建工作区媒体引用映射；
4. 只有云端工作区 revision CAS 确认成功后才更新本机引用；
5. 上传中断或 CAS 失败时，将对象放入待核验队列；后续必须按当前工作区引用重新核验，不能立即删除。

新版 `supabaseWorkspaceService.ts` 仍然拒绝含 `indexeddb-media://`、`data:`、`blob:` 的纯 JSON 云端推送。不能仅因传输底层已统一就移除这道保护。

## 后续切片顺序

- **Phase 10.2：** 将旧版“本地媒体准备 → 有界并发上传 → 引用映射 → CAS 确认”抽为可测试的 Vue service，并加入待核验对象持久队列。
- **Phase 10.3：** 统一云端恢复时的媒体 staging、引用重写和本地 IndexedDB 保存，保证中途失败可以回滚且不丢失原对象。
- **Phase 10.4：** 在两套客户端通过多标签页、多设备、断网、CAS 冲突和恢复测试后，再评估旧版媒体同步代码退役；清理/删除仍需单独授权和二次复检。

## 验收

```bash
npm run typecheck
npm test
npm run test:legacy
npm run build
```

必须继续通过既有 Phase 6–9 媒体、完整 ZIP、云端盘点、同步 CAS 与 V21.2.10 回归测试。
