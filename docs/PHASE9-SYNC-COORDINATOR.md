# Phase 9 — Sync Coordinator

## 目标与交付边界

统一新旧工作台的同步状态、跨标签页变更感知、远端版本提示和重试策略，同时保留两套数据写入协议：

- Vue 工作台以 Dexie/IndexedDB 为本地事实来源；云端 JSON 工作区仍只在用户明确操作时推送或拉取。
- Vue 设置页的用户主动推送现在会先准备本地媒体、上传并重写引用，再通过现有 revision CAS 确认；V21.2.10 的旧版自动同步仍完整保留。
- 不尝试把新版 JSON-only 推送器改成媒体上传器，也不让新旧客户端在云端互相盲覆盖。
- 不新增自动云端推送或自动拉取。

## Vue 协调器

src/services/workspaceSyncCoordinator.ts 由 App.vue 在本地工作区初始化后启动，是应用级单例：

1. 订阅当前 Auth 用户自己的 embedded_learning_workspaces Postgres Changes。
2. Realtime 订阅出现 CHANNEL_ERROR / TIMED_OUT / CLOSED 时，采用指数退避重新建立连接（4 秒起，最多 5 分钟，带 jitter）。
3. 每 20 秒只读查询 revision / updated_at；标签页回到前台及网络恢复时立即复核。
4. 首次连接会读取远端完整工作区并与本地 fingerprint 比较；后续远端事件只更新状态，不自动应用。
5. 监听 Pinia 本地 fingerprint、BroadcastChannel 与共享 localStorage 镜像。外部标签页更新会暂停当前 Vue 工作区写入，要求导入最新共享快照或人工处理。
6. 所有订阅、计时器、事件监听、watcher 在应用卸载时清理。

## 并发与重试

- 手动拉取先读取本地 fingerprint，再复查远端 revision 是否在读取期间改变；远端读取完成后通过 replaceWorkspaceIfFingerprint 在 IndexedDB read/write transaction 内再次校验本地状态。期间本地已变化时，拉取取消；成功替换会保存 Recovery snapshot。
- 含未提交表单的页面会通过 data-workspace-draft="true" 告知协调器，禁止直接拉取覆盖。
- 手动推送对固定 snapshot 使用最多 3 次有限网络重试；只对网络 / 超时 / 429 / 5xx 等暂态错误重试，不对 409/CAS 冲突或验证错误重试。
- 若推送请求的响应丢失，重试返回 CAS 冲突时，只有云端当前 fingerprint 与固定待推送 snapshot 完全一致，才按幂等成功确认；否则继续作为冲突拒绝。
- 冲突不会自动合并，也不会自动选择本地或云端版本。

## V21.2.10 兼容桥接

旧版页面收到 embedded-lab-workspace-v1 的跨标签页 storage 事件时，会比较：

- 新快照与旧版当前内存数据；
- StorageEvent.oldValue 与旧版当前内存数据；
- 旧版 dirty 标记、上传中状态及编辑器/表单草稿状态。

只有以上信息均证明旧版无未保存变更时，才通过 EmbeddedLearningApp.applyRemoteState 应用共享快照。若旧版已登录且同步状态为 linked，则继续调用 EmbeddedSync.onLocalSave，复用旧版先处理媒体再 CAS 推送的管线。

任一条件不满足时，旧版进入 external-change 并冻结本地保存、自动上传和远端自动应用；页面提示先导出/复制草稿，再刷新加载最新共享快照。不会静默丢弃草稿。

## 仍未迁移的内容

- 旧版 V21.2.10 自动媒体同步、Storage 孤儿清理/重试仍由 public/legacy/ 维护；Vue 手动推送的媒体准备、上传和引用替换已迁移，持久核验队列暂不触发删除。
- Vue 侧不自动推送/拉取，也不新增数据合并 UI；用户仍须在设置页读取云端版本并明确推送或拉取。
- 本阶段不执行 Supabase SQL migration，不变更项目数据。

## 验收

新增测试命令：
node --test tests/sync-coordinator-utils.test.mjs tests/sync-coordinator-contract.test.mjs

完整验收：
npm run typecheck
npm test
npm run test:legacy
npm run build


## Phase 9.1 — 边界修正

- 移除 Supabase 配置后立即刷新协调器，关闭 Realtime、轮询、Auth listener 和重试定时器，并切换为 local-only。
- JSON 备份导入成功后清除协调器的外部更新锁；导入内容仍标记为本地待推送，用户必须重新读取云端 revision 后再推送。
- Auth 状态事件在协调器已有刷新任务时登记后续刷新，避免登录/退出与慢网络请求重叠时丢失状态更新。
- Realtime 与轮询回调绑定建立时的用户 ID；账号切换后丢弃旧用户未完成的响应，避免旧会话 revision 污染新会话状态。
