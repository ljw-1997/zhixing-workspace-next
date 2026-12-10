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
- 显式拉取云端：先读取远端，再经用户确认，以本地快照保护后替换。
- 显式推送云端：必须读取已检查的 `revision`；更新时 `WHERE user_id = 当前用户 AND revision = expectedRevision`。如果 Realtime 收到更新事件，已检查的 revision 失效，需要重新读取。
- 新 Vue 同步服务在发现 `indexeddb-media://`、`data:` 或 `blob:` 本地/内嵌媒体引用时拒绝推送，因为它当前只同步 JSON、不负责上传媒体二进制；必须先通过旧版完整工作台同步附件，再拉取转换后的云端快照。

## 四、为什么保留旧版运行时

旧版富文本、媒体去重、附件生命周期、ZIP32 备份/恢复和同步重试有较多边界行为。阶段一直接保留完整旧版运行文件作为兼容模块，使用户在新界面迁移期间仍能完成全部既有操作。新旧应用运行在同一 origin 下，共享 localStorage、IndexedDB 和 Supabase auth session；新设置页保存 Supabase 配置时会同步写入旧版配置键。

## 五、下一阶段迁移次序

1. 领域命令层与表单校验：记录、资源、记账 CRUD。
2. Tiptap 编辑器：实现当前旧版工具矩阵的逐项 parity test，再切换笔记编辑入口。
3. Media Repository：先建立共享 IndexedDB 媒体库的强类型适配器与只读引用盘点；已完成第一步。下一步再迁移 ZIP 备份/恢复与完整引用回收。
4. ZIP 备份：将现有 ZIP 读写实现封装成 service，再迁移 UI；在完整校验前不替换旧实现。
5. Sync Coordinator：统一旧版/新组件写入通知，保持单向快照、revision CAS、草稿冲突保护和重试退避。
6. 逐模块切换新入口；每个模块需通过原版对照测试和 Playwright e2e 后才移除旧入口。

## 六、目前没有宣称完成的事项

新架构已迁移日常记录、记账、资源收藏、知识库和共享媒体库的第一阶段盘点；完整 ZIP 备份/恢复、历史媒体自动回收、Supabase Storage 孤儿对象清理与高级同步协调仍由 `public/legacy/` 承接。媒体盘点当前为只读，不会将“未发现引用”自动解释为可安全删除。
