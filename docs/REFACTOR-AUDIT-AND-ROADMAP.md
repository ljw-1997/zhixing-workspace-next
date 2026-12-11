# 知行台重构审查报告与旧工程退出路线图

审查日期：2026-12-11  
审查基线：`main` @ `14cab16c4f58d3d74b2707f010ba9d2b962aff92`  
目标：在不丢失现有业务功能、工作区数据、附件和云同步能力的前提下，逐步退出 V21.2.10 旧运行时。

## 1. 审查结论

当前工程采用渐进式迁移路线。新 Vue 应用已经承接主要业务页面、数据模型、备份恢复、认证和同步能力；旧版仍完整保存在 `public/legacy/`，并由新应用提供显式兼容入口。

**当前状态：核心功能已大量迁移，但旧运行时尚未退出，不能认定为完全重构完成。**

建议保留现有技术路线，不进行无必要的全量重写。后续按业务域逐项做功能等价验证，再拆除旧 UI、旧同步运行时及兼容桥接。数据库表、RLS、Storage Bucket 和历史媒体引用属于数据契约，不能与旧前端运行时代码一起删除。

## 2. 已完成工作

| 领域 | 新架构现状 | 审查判断 |
|---|---|---|
| 工程基础 | Vue 3、TypeScript、Vite、Pinia、Vue Router | 主流、适合当前规模 |
| 本地持久化 | Dexie / IndexedDB、Workspace V5、指纹校验、恢复快照 | 已建立核心数据层 |
| 日常记录 | 日历、领域筛选、详情、增删改、撤销 | 已迁移 |
| 记账 | 记账人、类别、事项、交易、历史名称快照、统计 | 已迁移 |
| 资源收藏 | 资源 CRUD、分类/标签、重复检查和搜索 | 已迁移 |
| 知识库 | Tiptap、格式工具、图片/附件、媒体引用租约 | 已迁移 |
| 数据备份 | JSON 与 ZIP32，CRC 校验、媒体暂存和恢复 | 已迁移 |
| 账户认证 | Supabase Auth、注册/登录/退出、密码找回 | 已迁移 |
| 云同步 | Realtime、revision CAS、自动本地到云端推送、有限重试、外部变更保护 | 核心已迁移 |
| 媒体管理 | 本地双扫描回收、云端盘点、人工清理、删除后复核 | 核心已迁移 |
| 数据恢复 | 损坏数据保护、原始快照导出、JSON/ZIP 恢复、显式重置 | 已迁移 |
| 项目容量 | 受 Auth 与用户 UUID 白名单保护的 Edge Function | 已部署，需验证实际白名单调用 |

截至审查时，PR #1–#26 均已合并到 `main`。最近的 GitHub Actions 工作流 #112 中，`build` 和 `deploy` 均成功。当前 CI 包含 TypeScript 检查、Node/Vitest 测试、旧版 Node 回归、生产构建和 GitHub Pages 部署。

## 3. 当前架构与数据边界

### 3.1 前端

- Vue 3 + TypeScript + Vite
- Pinia 管理工作区状态
- Vue Router 管理页面
- Tiptap 承载知识库富文本
- DOMPurify 处理富文本安全边界
- 业务规则位于 domain，持久化和第三方服务位于 infrastructure，跨域业务流程位于 services

总体分层方向合理。后续不应为了“更现代”而随意引入新的状态库、ORM 或付费平台。

### 3.2 本地数据

当前工作区主表保存在 Dexie / IndexedDB，Schema 为 V5。旧版 localStorage key `embedded-lab-workspace-v1` 仍被用作兼容镜像与跨旧版标签页更新检测。

媒体二进制继续使用与 V21.2.10 兼容的 IndexedDB 数据库名称、版本和对象存储结构；稳定媒体引用不能随旧 UI 一起删除或改写。

### 3.3 Supabase

目标项目：`zhixing`，Project Ref：`aotkbnjdyhsvujlwwycs`，PostgreSQL 17，区域 `ap-northeast-1`。

只读目录检查结果：

- 业务表为 `public.embedded_learning_workspaces`，每个 Auth 用户一行，工作区存放在 JSONB `state` 中，带有 `revision` 和 `updated_at`。
- 当前检查到 1 行工作区数据，revision 为 8；本次未读取或导出该行的个人业务内容。
- 工作区 RLS 有 owner-scoped SELECT / INSERT / UPDATE，UPDATE 同时有 USING 与 WITH CHECK；没有客户端 DELETE policy。
- `knowledge-media` Bucket 为 private，单对象上限 50 MiB；Storage SELECT / INSERT / UPDATE / DELETE policy 均限制对象目录第一段为当前 `auth.uid()`。
- 已部署 `usage-monitor` Edge Function，状态 ACTIVE，`verify_jwt=true`。函数使用服务端身份查询容量，并检查 `USAGE_MONITOR_ALLOWED_USER_IDS` 白名单。当前是否已配置正确白名单仍需实际授权账号调用验证。
- Supabase Advisor 当前报告 Auth 的 Leaked Password Protection 未启用；建议在 Dashboard 评估启用，但本次未修改 Auth 设置。

**重要运维风险：** Dashboard 当前显示 Free Plan，未配置定期数据库备份。任何涉及生产数据或 Schema 的操作前，必须先建立可验证的外部备份/导出方案。此次审查没有执行任何 DDL、DML、Storage 上传或删除。

## 4. 尚未完全退出的旧版内容

### 4.1 旧版完整 UI 和运行时代码仍在仓库

`public/legacy/` 仍包含 V21.2.10 的完整 HTML/CSS/JavaScript 应用，主入口加载旧版 workspace schema、media store、backup archive、app 和 sync client。新应用的侧栏及设置页仍提供旧版入口。

### 4.2 旧版自动云端附件回收与重试尚未按原行为迁移

旧 `public/legacy/sync-client.js` 仍有 owner-scoped pending Storage GC 队列、自动调度、重试退避、引用检查、对象列表及删除流程。

Vue 侧已迁移媒体删除意图的持久化、云端完整盘点与人工清理，但实际云端删除需要用户确认，并执行双重扫描、revision/fingerprint 校验及删除后复核；不再后台自动删除。

这是更保守的安全策略，但与旧版自动清理行为存在差异。后续必须把它作为明确的产品行为变更记录并验收，不可声称行为完全一致。未经验证，不恢复无交互后台删除。

### 4.3 兼容桥接仍然存在

新架构仍有以下旧版兼容协议：

- localStorage 工作区镜像与导入最新旧版快照；
- 旧版 Auth 配置键兼容；
- 旧版媒体撤销队列、租约及 pending-GC 队列读取；
- 与旧版兼容的 IndexedDB 媒体数据库、存储路径及引用格式；
- `workspace-normalizer.mjs` 通过本项目的 `legacy-schema.js` 注册 Schema 校验器全局对象。

这些项目不能一概视为垃圾代码。前四类涉及现有用户数据互通，应先制定一次性迁移/保留方案；最后一类属于代码组织层面的全局耦合，可在功能迁移完成后重构成显式模块导出。

## 5. 测试与质量审查

### 已有自动化

- GitHub Actions：`npm ci`、`typecheck`、`npm test`、`npm run test:legacy`、`npm run build`、Pages 部署。
- 新架构 Node/Vitest 测试包含数据归一化、CRUD、备份、同步协调器、媒体引用与清理、RLS 契约、恢复模式等。
- 旧版 Node 回归覆盖 Workspace V5、IndexedDB 媒体、ZIP、同步、富文本、记账、资源收藏等历史边界。
- 仓库还存在 Python Playwright/Chromium 回归脚本，但当前 CI 的 `test:legacy` 只执行 `*.test.cjs`，不会自动运行这些 Python 浏览器脚本。

### 尚缺少的真实环境验收

仍需使用专用测试用户/测试项目完成：

1. 同一浏览器双标签的冲突与草稿保护；
2. 断网、恢复网络、上传响应异常和待核验队列恢复；
3. 两设备基于同一 revision 并发写入，验证 CAS 拒绝过期写入；
4. 两个真实 Auth 用户之间的 Workspace 与 Storage 隔离；
5. 新版完整备份、恢复、重启浏览器后的 IndexedDB 附件留存；
6. 云端媒体清理的 disposable-user 端到端验收。

模拟 Auth/RLS 的 SQL 测试、mock 测试或绿色构建不能代替这些真实链路验收。

## 6. 问题清单与处理原则

| 优先级 | 项目 | 风险/影响 | 处理原则 |
|---|---|---|---|
| P0 | Supabase 无定期备份 | 生产数据误操作后恢复能力弱 | 先建立并验证外部备份，不先改数据库 |
| P0 | 真实多设备/Auth/Storage 验收未完成 | 无法证明生产网络链路、隔离与竞态完全正确 | 用专用测试账号和随机测试数据验收 |
| P1 | `public/legacy/` 仍是独立完整运行时 | 还不能宣称旧工程已退出 | 分模块验收后再拆除 |
| P1 | 旧版自动 Storage GC 与新版人工清理行为不同 | 存在有意的功能行为变化 | 保留安全的人工确认策略，完善队列状态、失败恢复和验收说明 |
| P1 | README / ARCHITECTURE / Phase 文档有过期或相互矛盾的进度描述 | 维护者可能按错误文档操作 | 按实际代码统一更新 |
| P2 | 全局 Schema 注册与旧式命名 | 依赖隐式初始化，不利于隔离测试 | 最终改为纯模块导入/显式依赖 |
| P2 | 数据库访问类/Schema 定义可能有重复 | 增加维护成本 | 先查清引用关系，再合并无用重复实现 |

## 7. 后续分阶段路线图

### Phase 13 — 冻结基线与功能等价清单

- 建立旧版 V21.2.10 → Vue 页面、操作、约束、异常处理、数据格式的逐项对照表。
- 为每个业务域记录已有测试、缺失测试和真实环境验收状态。
- 锁定 Workspace V5、媒体引用、ZIP manifest、IndexedDB DB/store、Supabase 表与 RLS 契约。
- 暂不删除旧版文件或兼容字段。

### Phase 14 — 剩余旧版生命周期逻辑收口

- 梳理旧版自动 Storage GC、pending queue 和重试语义。
- 新版保持 fail-closed：引用来源不可读、账号不一致、revision/fingerprint 不一致或扫描不完整时，一律不删除。
- 默认采用人工确认删除；对失败或不确定请求保留队列并要求重新盘点，不盲目重试删除。
- 通过专项测试后才决定旧版 GC 代码是否可以下线。

### Phase 15 — 业务模块逐项最终验收

依次核对：日常记录、记账、资源收藏、知识库编辑器、搜索、用户偏好、JSON/ZIP、数据恢复、Auth、云同步、媒体上传/下载/清理。

每个模块都必须满足：旧数据可读、关键操作闭环、失败可恢复、单元/集成测试通过、浏览器 E2E 通过。

### Phase 16 — 退出旧版 UI 与运行时

- 先停止新应用到旧版页面的入口，保留有期限、可审计的一次性旧数据导入能力。
- 移除旧版独立 HTML/CSS/业务运行时代码和旧 SDK 初始化。
- 将仍需保留的数据格式兼容逻辑迁入独立 migration/adapter 模块。
- 经真实用户数据迁移演练后，再移除 localStorage 镜像和旧版同步桥接。
- 不删除 Supabase 历史数据、私有附件或仍被引用的媒体。

### Phase 17 — 最终清理与发布验收

- 清理无引用代码、重复定义和过期文档。
- 增加可重复的 Playwright E2E 到 CI（使用免费 GitHub-hosted runner 与开源工具，注意免费额度）。
- 执行生产构建、回归、数据导入/导出、跨账号隔离、双设备冲突与恢复验收。
- 在所有放行条件满足后，才宣布完成旧工程退出。

## 8. 免费工具与依赖策略

继续优先采用：
- GitHub Free + GitHub Actions / Pages；
- Supabase Free（以 Dashboard 实际配额为准）；
- Vue、TypeScript、Vite、Pinia、Vue Router、Tiptap、Dexie、Vitest、Playwright 等开源工具；
- 浏览器原生 IndexedDB / Web Worker / BroadcastChannel。

不新增付费托管、付费测试平台或必须订阅的商业 SDK。免费服务的额度、备份和可用性限制需要写入运维手册，不能把“免费”误当作“有备份或无容量上限”。

## 9. 本次审查的操作边界

本次只读审查 GitHub 源码、PR/CI、Supabase 项目元数据、表/RLS/Bucket/函数定义及已打开的 Dashboard 页面。

- 未修改 `main`；
- 未修改 Supabase Schema、Auth、RLS、Edge Function 或 Storage；
- 未读取工作区 JSONB 中的个人业务数据；
- 未上传、移动或删除任何附件；
- 新建的后续工作应在独立分支和 Pull Request 中进行，CI 通过后再合并。

**完成定义：** 用户日常操作不再加载或依赖 V21.2.10 业务运行时；所有功能、数据、媒体、恢复和同步契约完成逐项验收；旧版数据一次性迁移与兼容策略有明确终点；真实浏览器/多设备测试通过；旧版运行时代码和入口被安全移除。


## 10. 浏览器测试基础设施补强（PR #27 后续提交）

审查发现原有 12 个 `legacy-tests/*-chromium.py` 脚本使用仓库根目录查找 V21.2.10 文件，但旧版应用已迁到 `public/legacy/`；同时这些 Python/Playwright 测试未纳入原 GitHub Actions，原 `npm run test:legacy` 只执行 Node 测试。

本阶段在独立分支修正旧版浏览器脚本的源码根路径，改用 Playwright 安装的 Chromium，而不依赖 runner 上的系统路径；将 12 个旧版 Chromium 回归纳入 GitHub Actions，并新增 Vue 新应用日常记录浏览器冒烟测试，覆盖创建、编辑、删除撤销和刷新后的本地持久化。Vue E2E 构建显式清空 Supabase URL/key，避免测试连接生产项目。

该测试补强仍不等同于完整功能迁移验收：Vue 的记账、资源、知识库、完整 ZIP、真实 Auth/RLS、双设备及断网恢复测试仍需按功能矩阵逐步扩充。


## 11. 旧版“立即删除”功能差异修复

旧版 V21.2.10 的全局删除提示除撤销外，还支持在 Undo 倒计时内选择“立即删除”。Vue 版原先只提供撤销和定时过期，形成实际功能差异。本阶段补回记录、资源和知识卡片的立即永久删除入口：

- 二次确认，并保留取消路径；
- store 层要求没有正在进行的数据操作、旧版更新或恢复保护；
- 已过期或已被其他流程恢复的 Undo 项不会被误报为已永久删除；
- 知识卡片媒体引用交由既有安全回收流程处理，绝不直接删除 Storage 对象；
- 新 Vue Playwright 冒烟测试覆盖取消确认、确认删除及刷新后验证。

该改动恢复了旧版显式功能，同时在不可逆操作前增加确认；附件物理回收仍独立执行安全校验。
