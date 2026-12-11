# Phase 10.6 — 浏览器与 Supabase 验收

## 自动化覆盖（本提交）

新增文件：src/services/workspaceSyncCoordinator.browser-acceptance.test.ts。该测试在 Vitest/jsdom 中运行真实协调器代码，并用隔离的 BroadcastChannel / localStorage / Auth / Realtime mock 构造浏览器上下文。验证：

- 同一 origin 下另一个标签页发出工作区变化消息时，本页进入 external-change 保护，不静默覆盖。
- 当前标签页的 BroadcastChannel 回声、相同 fingerprint 的快照不会触发误报。
- 没有 BroadcastChannel 时，兼容 localStorage storage 事件仍可检测旧版工作区写入。
- 另一个标签页写入非法 JSON 时 fail closed，暂停编辑并要求恢复检查。
- 浏览器从 offline 恢复 online 后，协调器会重新读取会话并重建 Realtime 订阅；不会因恢复网络而自动推送工作区。
- stop/dispose 会关闭 BroadcastChannel 并移除监听。

这些是协调器逻辑的自动化浏览器 API 模拟，不等于真实 Chrome/Firefox 双标签或跨设备验收，也不证明 Supabase Realtime 的真实网络投递成功。

## 当前 Supabase 项目只读检查结果（2026-12-11）

检查项目：zhixing，Project Ref aotkbnjdyhsvujlwwycs，状态 ACTIVE_HEALTHY，PostgreSQL 17。

只读目录查询确认：

- public.embedded_learning_workspaces 启用了 RLS。
- storage.objects 启用了 RLS。
- 工作区策略：workspace_select_own 只允许当前 auth.uid() 读取自己的 user_id；workspace_insert_own 限制插入行的 user_id；workspace_update_own 同时以 USING 和 WITH CHECK 限制当前所有者。当前没有工作区 DELETE policy。
- 媒体策略：knowledge_media_read_own、knowledge_media_upload_own、knowledge_media_update_own、knowledge_media_delete_own 均限制 bucket 为 knowledge-media 且对象路径第一段等于当前 auth.uid()。
- knowledge-media Bucket 当前是私有（public = false），单对象限制 52,428,800 bytes（50 MiB）。
- 安全 advisor 当前返回一项警告：Auth 的 Leaked Password Protection 未启用；应在 Supabase Dashboard 的 Auth / Password Security 中评估启用。

此处仅检查了数据库目录、RLS policy 定义、bucket 元数据和 advisor 结果。没有用两个真实 Auth 用户发起 Storage 请求，也没有修改数据库、Auth 设置或 Bucket。

## 必须完成的真实环境验收

请使用专门的测试 Supabase 项目和两个专用测试账号。不要使用真实工作区账号执行跨用户写入测试，不要改动生产用户的 Workspace 行。所有测试附件使用带随机 UUID 的 phase10-acceptance/ 测试名称；完成后由各自对象所有者删除测试附件。

### A. 同一浏览器的双标签页

1. 在同一浏览器 Profile 打开两个相同部署 origin 的 Vue 工作台标签页，登录同一测试账号。
2. 标签页 A 修改一条无媒体的测试记录并保存本地；观察标签页 B。
3. B 应检测外部变化、冻结写入并显示冲突/恢复提示；不能自动覆盖 A，也不能自动推送云端。
4. 在 B 选择导出/恢复所需快照后，按产品流程人工处理冲突。
5. 重载两个标签页，确认协调器重启后正常工作，浏览器 Console 不出现持续订阅或未处理异常。

### B. 断网与恢复

1. 使用测试账号建立一条带附件的测试知识卡片，先完成完整 ZIP 备份。
2. 开启 DevTools Network Offline，执行明确的手动媒体推送；应显示失败，不应确认云端 revision 已保存。
3. 检查本地原始附件仍可打开，待核验队列仍存在，且不会自动删除本地 Blob 或云端对象。
4. 恢复网络，观察状态回到 connected；由用户再次明确发起推送。
5. 验证相同本地媒体 UUID 生成相同 Storage 路径，已存在对象只有在下载并逐字节比较通过后才复用。
6. 注意：DevTools Offline 不能单独模拟“服务器已经接收上传、但响应在回程中丢失”。该分支由 Phase 10.5 的 Storage mock 故障注入测试覆盖；真实网络代理故障注入应在测试项目独立执行。

### C. 两设备 revision CAS

1. 两台设备登录同一专用测试账号，读取同一个 revision N。
2. 设备 A 修改并手动推送，确认 revision 变为 N+1。
3. 设备 B 在不重新读取的情况下推送旧快照 N。
4. B 必须收到 conflict，并保留本地数据；远端 N+1 不得被覆盖。
5. B 显式读取云端版本，确认 Recovery 快照和人工合并/导入流程正常。

### D. 跨用户 RLS / Storage 隔离

1. 用两个独立测试 Auth 用户 A 和 B。A 在私有 knowledge-media 下上传对象，路径位于 A 的 UUID 目录。
2. B 使用自己的 authenticated session 尝试下载 A 的对象：必须无法读取。
3. B 尝试把对象上传到 A 的 UUID 目录：必须被 RLS 拒绝；B 上传到 B 自己的 UUID 目录应成功。
4. B 对 embedded_learning_workspaces 使用 user_id = A 的 SELECT 应返回零行；B 对 A 的 revision UPDATE 不得修改行。
5. A 的工作区和对象应仍可正常读取。测试完毕只清理 A/B 自己创建的随机测试对象。
6. 不要使用 service_role / secret key 执行这些验证；必须使用用户 A、B 各自的真实 access token / authenticated client。

## 通过门槛

- 新增浏览器上下文模拟测试、既有 Vitest、Node tests、TypeScript、旧版 V21.2.10 回归、生产构建全部通过。
- 完成上述 A–D 的真实环境人工验收并记录实际结果（含浏览器版本、测试账号标识的非敏感别名、revision 前后值、对象路径 UUID、请求结果）。
- 如 Auth / Storage 有失败，先定位权限或网络原因；不得以 service_role 绕过 RLS。
- 在 A–D 未全部通过前，继续保留 V21.2.10 自动同步管线和旧版入口；不执行孤儿对象删除、不迁移自动 GC、不改变生产 Supabase schema、RLS 或 bucket 设置。
