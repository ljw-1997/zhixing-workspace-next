# 架构与迁移设计

## 一、阶段一的目标

阶段一先把项目边界、数据访问边界和失败恢复边界稳定下来，不在同一个发布周期内同时重写全部交互、数据库结构、附件协议与同步协议。

```text
Vue Views
  └─ Pinia Workspace Store
       ├─ Workspace Migration Service
       │    ├─ V21.2.10 localStorage reader
       │    ├─ Schema V5 validator / normalizer
       │    └─ Recovery snapshots
       ├─ IndexedDB Repository (Dexie)
       ├─ Media Repository
       │    ├─ typed legacy IndexedDB adapter
       │    ├─ stable local / private Storage references
       │    └─ reference inventory and leases
       ├─ Full Backup Service
       │    ├─ V21.2.10 ZIP32 manifest compatibility
       │    ├─ CRC32 / path / size / reference validation
       │    └─ staged media restore + fingerprint-guarded workspace replace
       └─ Supabase Workspace Service
            ├─ Auth
            ├─ revision compare-and-swap
            └─ Realtime revision notice
```

## 二、保留的数据契约

| 项目 | 当前兼容约束 |
|---|---|
| 工作区版本 | Schema V5 |
| 本地旧版 key | `embedded-lab-workspace-v1` |
| 云端表 | `public.embedded_learning_workspaces` |
| 云端数据形态 | 每个 Auth 用户一行，`state` 为 JSONB |
| 并发字段 | `revision`，严格 compare-and-swap |
| 云端附件 Bucket | `knowledge-media`，private |
| 媒体引用 | `indexeddb-media://` / `supabase-storage://` |
| 记账金额 | 整数分 `amountCents` |
| 记账历史名称 | `personName` / `itemName` / `categoryName` 快照保留 |

## 三、迁移和恢复策略

- 首次启动：读取旧 `localStorage` → 严格 Schema 校验 → 写入 IndexedDB。
- 已有新工作区：如果旧版 fingerprint 不同，只提示旧版有更新，不自动覆盖。
- 非法 JSON 或 Schema 错误：原始字符串写入 Recovery 表，界面进入恢复提示。
- 显式导入旧版快照：先对当前 Dexie 状态建立恢复快照，再应用旧版数据。
- 显式导入 JSON：检查文件大小、校验 Schema、先创建恢复快照再写入。
- 显式导出完整 ZIP：固定一份 Workspace V5 快照，解析知识卡片媒体节点，读取本地 IndexedDB Blob 或当前用户拥有的私有 Storage 对象，写入兼容 V21.2.10 的 `manifest.json` 和 `media/` 文件。
- 显式导入完整 ZIP：复用旧版无压缩 ZIP32 读取器校验中央目录、CRC32、路径边界与条目布局；严格核对 manifest 与实际媒体引用。恢复媒体先进入本地 IndexedDB 或当前 Supabase 用户的私有 Bucket，随后以预先检查的 Workspace fingerprint 做原子替换；替换和 Recovery 快照在同一 IndexedDB 事务中提交。失败时只回收本次新建的暂存对象，不删除去重命中的既有媒体。
- 显式拉取云端：先读取远端，再经用户确认，以本地快照保护后替换。
- 显式推送云端：必须读取已检查的 `revision`；更新时 `WHERE user_id = 当前用户 AND revision = expectedRevision`。如果 Realtime 收到更新事件，已检查的 revision 失效，需要重新读取。
- 底层 `supabaseWorkspaceService.pushWorkspaceWithRevision` 仍拒绝 `indexeddb-media://`、`data:` 或 `blob:` 引用。Vue 设置页的手动推送和云端恢复都会先调用 `workspaceMediaSyncService`：手动推送在固定快照上传媒体并重写引用后执行 revision CAS；云端恢复则将远端旧媒体引用迁移后再 CAS 更新云端行，并复核 revision 后才应用本地快照。所有引用都进行 owner 校验。自动推送仍未启用。

## 四、为什么保留旧版运行时

旧版富文本编辑器、媒体去重、自动回收和同步重试仍有较多边界行为，因此完整旧版运行文件继续作为兼容模块保留。新版 ZIP 备份/恢复界面已迁移到 Vue，但复用 `public/legacy/backup-archive.js` 中经过回归验证的 ZIP32 编解码器，避免引入第二套归档实现。新旧应用运行在同一 origin 下，共享 localStorage、IndexedDB 和 Supabase auth session；新设置页保存 Supabase 配置时会同步写入旧版配置键。

阶段八增加当前用户私有 Bucket 的云端只读盘点。扫描只调用 Storage `.list()` 和工作区 SELECT，联合本地/云端状态、Dexie 恢复快照、撤销数据、编辑器草稿及活动租约；Phase 10.4 进一步把 Vue 的 owner-scoped 媒体待核验队列接入盘点，分别显示旧版 GC 候选和新版 reconciliation 候选。没有上传、移动或删除 API。引用保护源有任何一项不可读时，扫描不把未匹配对象列为待复核候选。新版暂存附件回收 guard 也将恢复快照和远端工作区作为额外保护根。

## 五、下一阶段迁移次序

1. 领域命令层与表单校验：记录、资源、记账 CRUD。
2. Tiptap 编辑器：实现当前旧版工具矩阵的逐项 parity test，再切换笔记编辑入口。
3. Media Repository：已建立共享 IndexedDB 媒体库适配器、本地只读盘点、云端只读盘点及恢复快照保护。自动媒体回收和云端孤儿删除仍未迁移。
4. ZIP 备份：复用既有 ZIP32 编解码器，将清单、媒体引用、暂存恢复和并发保护迁移到 Vue 设置页；已完成。
5. Sync Coordinator：统一旧版/新组件写入通知，保持单向快照、revision CAS、草稿冲突保护和重试退避。
6. 逐模块切换新入口；每个模块需通过原版对照测试和 Playwright e2e 后才移除旧入口。

## 六、目前没有宣称完成的事项

新架构已迁移日常记录、记账、资源收藏、知识库、本地与云端只读媒体盘点、完整 ZIP 备份/恢复，以及 Vue 手动推送时的媒体准备与引用替换。媒体自动同步、持久待核验对象的实际回收、Supabase Storage 孤儿对象清理/重试仍由 `public/legacy/` 承接。Phase 10.3 和 10.4 没有删除队列或任何媒体对象；Phase 10.4 只将 Vue 待核验记录纳入只读盘点。媒体盘点只提供“未发现引用、待人工复核”，不会自动删除对象。


## 七、Sync Coordinator（阶段九）

应用级 workspaceSyncCoordinator 统一新版 Realtime / revision 轮询、跨标签页变化感知和有限重试；本地写入仍由 Dexie 原子事务与 fingerprint 控制。新版推送/拉取仍需用户明确操作，不自动覆盖云端。旧版 V21.2.10 的媒体同步协议完整保留；共享 localStorage 快照只有在旧版内存、dirty、上传状态与草稿均可验证为干净时才接收，否则进入 external-change 并冻结写入，要求先导出草稿再刷新。本阶段不修改 Supabase Schema、RLS 或 Storage 对象。
