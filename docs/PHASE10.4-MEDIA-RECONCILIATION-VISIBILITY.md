# Phase 10.4 — 媒体待核验队列只读可视化

## 目标

把 Phase 10.2 的 Vue owner-scoped 持久媒体待核验队列接入 Phase 8 的云端媒体只读盘点，帮助识别上传响应不确定、媒体 CAS 失败或恢复中断后仍待核验的 Storage 候选对象。

## 交付

- cloudMediaRepository.ts 通过 readMediaReconciliationQueue 读取当前用户的队列 key；队列引用再次验证 owner UUID 和 Storage 路径。
- CloudMediaInventoryReport 分别列出：旧版 V21.2.10 Storage GC 重试队列中的对象、新版 Vue 媒体 reconciliation 队列中的记录数、已在当前私有 Storage 列表中出现的队列对象数，以及当前 Storage 列表中暂未出现的候选对象数。
- 清单行显示该对象是否被工作区/Recovery/Undo/编辑器/活动租约引用，同时标示是否处于新版待核验队列。
- 新队列不可读、格式损坏或 owner 不匹配时，将引用扫描标记为不完整；不能把对象标记为“可清理”。
- 在设置页将新版 reconciliation 与旧版 cleanup 状态分别展示，避免把两类队列混为一谈。

## 安全边界

- 只读：Storage 只调用 .list()；工作区与保护根只执行读取。
- 不调用 Storage .remove()、.move()、.upload()；不清除 localStorage 队列 key。
- 不因某一媒体在当前快照中未发现引用就断言可以删除。
- Storage 对象缺失时只显示“候选未出现在 Storage 列表”，不补写、不重试、不删除。
- 不修改 Supabase Schema、Bucket、RLS、媒体引用协议或用户数据。
- 旧版自动媒体同步管线仍保留。

## 后续

后续任何队列消费或媒体回收都需要一个独立阶段：复核所有引用根与对象归属、对具体候选执行二次确认，并保留可审计的操作记录。Phase 10.4 不提供清理按钮，也不执行自动回收。
