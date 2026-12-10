# 第六阶段：统一媒体仓库与资产盘点

## 目标

把新版知识库对旧版全局媒体对象的直接访问收口到一个强类型适配器，并在设置页提供只读媒体资产盘点。继续复用 V21.2.10 已有的 IndexedDB 数据库，避免新旧应用分别创建数据库或迁移 Blob 时产生双份数据。

## 本阶段包含

- `src/infrastructure/media/legacyMediaStore.ts`：对旧版媒体库提供统一的强类型接口，封装上传、去重上传、Blob/对象 URL 读取、清单、条件删除和存储估算能力。
- `src/services/knowledgeMediaRepository.ts`：不再直接访问 `window.EmbeddedMediaStore`，统一经适配器读取本地媒体库；云端仍通过现有私有 `knowledge-media` Bucket 与签名 URL 访问。
- `src/services/mediaRepository.ts`：扫描当前 Workspace V5、旧版 localStorage 镜像、新版知识撤销队列、旧版两代撤销队列和跨标签页租约，生成媒体引用报告。
- `src/domain/media/media-utils.mjs`：纯函数统计文件数量、占用、引用次数、缺失引用与未引用候选。
- 设置页“媒体资产盘点”：显示本地文件数、占用、当前引用、未发现引用的候选、缺失本地媒体引用和浏览器配额估算。

## 安全边界

1. IndexedDB 数据库名称仍为 `zhixing-workspace-media`，版本仍为 5；本阶段不升级 IndexedDB schema，也不复制附件二进制。
2. 旧版 `public/legacy/media-store.js` 保留为底层存储实现，旧工作台继续使用同一个 API 和同一批媒体对象。
3. 盘点会同时读取当前工作区、旧版镜像、撤销队列和有效跨标签页租约。
4. 只要任一存储区无法读取或撤销/租约数据格式异常，扫描就标记为不完整，并将“未发现引用”候选数置零，避免误判。
5. 本阶段不自动删除本地文件，不删除 Supabase 对象，不生成公开 URL，也不修改任何笔记正文。
6. 云端引用数量来自工作区正文引用，不代表 Supabase Storage 中的实际对象总数。

## 尚未包含

- 完整 ZIP 媒体备份/恢复迁移。
- Supabase Storage 全量对象盘点与孤儿对象回收。
- 本地附件自动垃圾回收。
- 跨设备媒体冲突协调与批量迁移。

这些功能应在 ZIP 备份/恢复具备可验证完整性后，再建立带恢复快照、确认和重试机制的清理流程。

## 验证

```bash
npm run typecheck
npm test
npm run test:legacy
npm run build
```
