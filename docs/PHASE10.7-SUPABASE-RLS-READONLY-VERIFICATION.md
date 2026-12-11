# Phase 10.7 — Supabase RLS 只读验证与策略回归

## 实际数据库验证（2026-12-11）

项目：zhixing（Project Ref: aotkbnjdyhsvujlwwycs），PostgreSQL 17。

本轮通过 Supabase SQL 工具在真实数据库事务中执行只读 RLS 查询：

- 在事务内切换到 PostgreSQL authenticated 角色，并设置与现有工作区所有者相同的 JWT subject；auth.uid() 返回该 subject。该身份能看到 1 条自己的 embedded_learning_workspaces 记录和 4 个 knowledge-media 对象元数据行。
- 同一事务型测试改用一个不拥有数据的 UUID；该身份能看到 0 条工作区记录和 0 个 knowledge-media 对象元数据行。
- 两段查询均以 ROLLBACK 结束；没有插入、更新、删除、上传或下载任何数据。

该结果验证了当前 PostgreSQL RLS 策略在数据库角色层的实际过滤行为，比单独检查 pg_policies 文本更强。但 JWT subject 是通过 SQL session setting 模拟的，不是从两个真实 Auth 用户的登录请求取得的 access token；也没有通过 Storage HTTP API 发起真实下载。因此这不能替代双真实账号的端到端 RLS 验收。

## 可复跑脚本

文件：supabase/verification/phase10_7_rls-readonly.sql

使用前替换 TEST_USER_A_UUID 和 TEST_USER_B_UUID：
- A 应对应有预置 Workspace 行的专用测试用户。
- B 应是另一个 Auth 用户。
- 若要看到 A 的媒体对象行数大于 0，应预先由 A 通过正常 Storage API 上传一个测试对象。
- 脚本运行在 authenticated 数据库角色，仅执行 SELECT；事务最终 ROLLBACK。它不会创建用户、修改 Workspace 或写入 Storage 元数据。

不要在真实生产数据上执行任何 DML 验收；要测试跨用户 INSERT/UPDATE/Storage 上传拒绝，请使用独立测试项目和两个专用账号，通过正常客户端 API 执行。

## 新增自动化策略回归

文件：tests/supabase-rls-contract.test.mjs，直接读取仓库中实际执行的两份 migration，检查：

- Workspace RLS、SELECT/INSERT/UPDATE 的 owner 限制；
- UPDATE 同时具有 USING 与 WITH CHECK；
- 不存在客户端 Workspace DELETE policy；
- Workspace 只授予 authenticated SELECT/INSERT/UPDATE；
- knowledge-media 仍保持 private、50 MiB；
- Storage 的 SELECT/INSERT/UPDATE/DELETE 四条策略均限制 bucket 和对象路径第一段为 auth.uid()；
- 可复跑 SQL 脚本使用 authenticated role、事务回滚且不执行 DML。

## 尚未达到的最终验收门槛

仍需在独立测试项目中，使用两个真实 Auth access token 和两个真实浏览器/设备完成 Phase 10.6 A–D 的双标签、断网恢复、revision CAS、跨用户 Storage/Workspace API 拒绝测试。当前自动化、真实数据库模拟角色只读测试均不能证明真实浏览器网络链路与 Auth 会话端到端行为。

在这些测试完成前，继续保留 V21.2.10 自动媒体同步模块；不修改生产 RLS/Auth 设置、不创建生产测试用户、不清理 Storage 对象。
