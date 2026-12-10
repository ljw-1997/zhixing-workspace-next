# Phase 10.3 — 云端恢复前的媒体兼容迁移

## 目标

确保 Vue 设置页的“应用云端版本”不会把旧版云端行中不可跨设备解析的媒体引用直接写入本地工作区。该路径会复用 Phase 10.2 媒体准备服务，在本地覆盖之前将云端快照中的旧媒体引用迁移为当前用户的私有 Storage 引用。

## 恢复顺序

1. 检查当前是否存在活动表单草稿、旧版共享工作区更新或恢复保护状态。
2. 读取本地工作区 fingerprint，读取当前用户云端 Workspace 和 revision，并确认二者一致。
3. 调用 `prepareWorkspaceMediaForCloud(remote.state)`：
   - data URL 被转换为 Blob，再上传到当前用户私有 `knowledge-media`；
   - 云端已有 Storage 引用必须属于当前登录用户；
   - 云端快照中的 IndexedDB 引用只有在当前设备仍有对应附件元数据和 Blob 时才可迁移；缺少原件时 fail closed，不伪造替代附件；
   - 所有候选对象在上传开始前先写入 Phase 10.2 的按 owner 隔离持久核验队列。
4. 如果媒体引用发生变化，使用原始远端 revision 对准备后的快照执行 compare-and-swap。并发冲突会中止恢复，不会继续覆盖本地。
5. CAS 成功后，再读取一次云端 revision，并与确认返回的 revision 比较；若期间产生新版本则取消拉取。
6. 检查草稿和协调器状态后，通过 `store.applyRemote(prepared.state, baseline.fingerprint)` 原子替换本地 Dexie 工作区，并将替换前本地快照保存到 Recovery。
7. 用最终的云端 revision 和本地 fingerprint 更新同步协调器。

## 故障边界

- 本地附件原件缺失、媒体 MIME 不支持或引用属于其他用户：在本地工作区替换前失败。
- 媒体上传成功但云端 revision CAS 冲突：云端工作区行与本地工作区都不被覆盖；新上传对象保留在待核验队列。
- 媒体 CAS 成功但随后云端 revision 再次变化：取消本地恢复，提示用户重新读取最新版本。
- 本地 fingerprint 在准备期间变化：`store.applyRemote` 通过已有 fingerprint CAS 拒绝覆盖。
- ZIP 恢复继续使用既有 staging + Recovery transaction + rollback。云端拉取不会把远端 Storage Blob 复制出第二份到 IndexedDB；本地工作区保留当前账户的私有 Storage 引用，沿用知识媒体服务签发 URL 的读取方式。
- 本切片不调用 Storage `.remove()`，不删除本地 IndexedDB Blob，也不清除持久核验队列。

## 兼容性

- 新版底层 `pushWorkspaceWithRevision` 仍然只接受已经处理好的 JSON 工作区，并继续拒绝残留的 `indexeddb-media://`、`data:`、`blob:` 引用。
- V21.2.10 自动媒体同步仍保留。
- 不变更 Supabase Schema、Bucket、RLS 或现有数据格式。

## 验收

```bash
npm run typecheck
npm test
npm run test:legacy
npm run build
```
