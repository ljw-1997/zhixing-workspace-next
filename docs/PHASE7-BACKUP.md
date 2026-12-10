# 第七阶段：完整 ZIP 备份与恢复

## 目标与兼容边界

新版设置页现在提供完整 ZIP 备份与恢复。归档格式保持 V21.2.10 的 `zhixing-workspace-full-backup` / formatVersion 1 / Workspace V5 契约；ZIP 读写复用 `public/legacy/backup-archive.js`，不引入新的 ZIP 依赖，也不改变旧版归档编码方式。

ZIP 为 ZIP32、无压缩（method 0）、UTF-8 文件名，包含：

- `manifest.json`：应用标识、格式版本、Workspace V5 state、媒体清单、导出时间与导出器版本。
- `media/000001.ext` 等：被知识卡片图片节点或可下载附件节点引用的二进制对象。

## 导出行为

- 固定规范化后的 Workspace V5 快照，并记录其 fingerprint。
- 只收集知识卡片富文本中的稳定本地/云端媒体引用，以及兼容旧数据的安全 Base64 data URL；普通外链图片和超链接不打包。
- 本地 `indexeddb-media://` 从共享旧版 IndexedDB 媒体库读取 Blob。
- 云端 `supabase-storage://` 必须由原媒体所有者登录后，从 private `knowledge-media` Bucket 下载；不生成公开 URL，也不使用 service_role。
- 备份生成结束前再次检查 IndexedDB fingerprint；如期间数据发生变化，则中止导出。

## 恢复与事务边界

1. 使用原 ZIP32 读取器检查 EOCD、中央目录、UTF-8、无压缩条目、本地头与中央目录一致性、文件偏移重叠及 CRC32。
2. 验证 manifest app/format/version、Workspace Schema V5、媒体引用闭合集、路径、重复项、文件长度和附件数量/大小上限。
3. 新版导出 manifest 具有 `exporterVersion`，要求媒体清单与正文实际引用精确一致。较早的 V21.2.10 归档没有 exporterVersion，允许忽略历史误计但未被真实媒体节点引用的条目；缺失真实引用仍拒绝恢复。
4. 先把媒体暂存到当前登录用户私有 Storage（已登录）或共享本地 IndexedDB（未登录），并建立旧引用到新引用的映射。
5. 暂存全部完成后再改写笔记 HTML 中的引用；不重新序列化富文本 DOM。
6. 用导入前的 fingerprint 在 Dexie read/write transaction 内进行 compare-and-swap；当前状态未变化才会保存恢复快照并替换 Workspace。
7. 若任何步骤失败，只尝试清理本次新创建的媒体；去重命中的既有对象不删除。恢复快照和工作区替换在同一 IndexedDB 事务内提交。

恢复不会自动推送 Supabase 工作区。云端 revision 未重新读取和比较前，不会执行云端覆盖。登录时，归档附件上传到当前用户私有 Bucket；未登录时保存在本机 IndexedDB。旧 ZIP 里的云端媒体如不属于当前登录用户，导出会拒绝继续。

## 安全上限

- ZIP 归档最大 512 MiB。
- 单个附件最大 50 MiB。
- 媒体条目最多 9,999 项。
- manifest 最大 128 MiB。
- 仅接受 `media/` 下的归档附件路径；拒绝绝对路径、反斜线、`.` / `..` 段和重复路径。
- 不支持跨磁盘 ZIP、压缩 method、额外字段或未声明的额外条目。

## 保留的旧版边界

- 原始 `public/legacy/backup-archive.js` 保留不变，并继续给 V21.2.10 入口使用。
- 旧版完整工作台仍可作为备用 ZIP 入口，且继续共用同一 ZIP32 编解码器。
- 本阶段没有迁移历史媒体自动垃圾回收、Storage 孤儿对象清理/重试及高级同步协调；媒体资产盘点仍是只读诊断。

## 本地验证

```bash
npm ci
npm run typecheck
npm test
npm run test:legacy
npm run build
```

必须检查旧版 306 项回归，以及新增 ZIP manifest/安全测试。部署后，建议在测试工作区分别验证本地附件 ZIP 导出/恢复、Supabase 私有附件 ZIP 导出/恢复、旧版 ZIP 导入、CRC 错误拒绝、路径穿越拒绝和恢复期间并发修改拒绝。
