# Phase 10.5 — 媒体传输与同步故障注入验证

## 范围

本阶段为 Phase 10 私有媒体传输、媒体恢复和 revision compare-and-swap（CAS）增加自动故障注入测试。测试使用隔离的 Supabase / IndexedDB mock，不连接生产 Supabase 项目，不写入或删除真实 Storage 对象。

## 新增自动化场景

| 区域 | 注入场景 | 预期保护行为 |
| --- | --- | --- |
| Storage 上传 | 服务端已接收对象，但浏览器丢失上传响应 | 按稳定对象路径 list + download，并逐字节比较；一致时复用，不重复覆盖 |
| Storage 上传 | 同名对象存在但二进制不同 | 拒绝复用，明确报错 |
| Storage 上传 | 网络失败后 Storage 不存在对象 | 保留失败状态，不报告成功 |
| Storage 核验 | 上传结果不明且 list 权限/网络失败 | 保持结果未确认，失败关闭 |
| 身份隔离 | 当前账号与对象 owner 不一致 | 不进入 Storage 操作 |
| 工作区媒体准备 | 上传前发生失败 | 先写入 owner-scoped reconciliation queue，失败后队列仍保留 |
| 本地媒体恢复 | 元数据存在但 IndexedDB Blob 读取失败 | 停止快照准备，不生成云端引用，保留待核验记录 |
| 多附件 | 并发准备三个媒体对象 | 实际并发不超过 2 |
| Workspace CAS | 另一写入者先推进 revision | 返回最新远端快照和 conflict，不覆盖竞争写入 |
| Workspace CAS | revision 匹配 | 只有数据库返回更新行时才报告 saved |
| 数据完整性 | JSON 中仍含本地 IndexedDB 媒体 URI | 在数据库连接之前拒绝纯 JSON 推送 |

## 验证边界

这些测试验证服务层的确定性故障处理，不代表真实浏览器多标签页、多设备或真实 Supabase RLS 策略的端到端认证。BroadcastChannel、浏览器 offline/online 事件、真实 Storage RLS、真实 Realtime 交付仍需在具备两个浏览器上下文和测试 Supabase 项目的环境中执行人工验收。

Phase 10.5 不删除旧版 V21.2.10 自动媒体同步模块，不执行 Storage 对象清理，不清空新旧待处理队列，也不更改 Supabase schema、bucket 或 RLS 策略。发生上传结果不明、revision 冲突或本地快照变化时，系统必须保留可恢复数据，不能用“自动清理”掩盖不确定状态。

## 发布门槛

1. TypeScript 类型检查、Node 回归测试、Vitest 和旧版 V21.2.10 回归测试全部通过。
2. 生产构建与 GitHub Pages 部署通过。
3. 只有在后续真实双标签页、双设备和真实 Storage RLS 验收通过后，才重新评估旧版媒体同步路径的退役计划。
