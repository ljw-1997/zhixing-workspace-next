# 知行台新架构重构总进度与工程交接

> 本文件是整个渐进式重构项目的总进度台账（single source of truth），不只是最近几次 PR 的记录。每次收到“继续”时，先读取本文件和功能验收矩阵，再从已完成基线推进一个有限批次；本轮的代码、测试、文档和最终合并状态都必须在这里留下记录。

更新日期：2026-12-12（Asia/Taipei）
仓库：`ljw-1997/zhixing-workspace-next`
最近已完成应用代码基线：`main @ 86efe907d8a7f135999082a9c97f5289daad2be9`（PR #49 离线本地保存及媒体 Blob 功能；PR #51 是纯 E2E/CI 验收批次，没有修改应用业务逻辑）
当前 main HEAD：`9b7a237ec156ba5cef147f5b8a2f360e18810628`（PR #51 已合并；Pages Run #210 build/deploy success）
本轮开始主线：`main @ 94bc5471821993e5b0e442ef42cec2fdac4fc3df`
本轮完成批次：PR #51 同一浏览器多标签本地写入、IndexedDB fingerprint CAS 与未保存草稿保护页面级验收（PR Run #209 success；合并后 Pages Run #210 build/deploy success）
Supabase project ref：`aotkbnjdyhsvujlwwycs`
主要审查/路线图：[docs/REFACTOR-AUDIT-AND-ROADMAP.md](docs/REFACTOR-AUDIT-AND-ROADMAP.md)
功能矩阵：[docs/MIGRATION-FUNCTION-PARITY.md](docs/MIGRATION-FUNCTION-PARITY.md)

---

## 1. 项目最初目标与不可破坏的要求

以下按最初重构目标、仓库 README/架构/阶段文档和后续明确执行要求归纳；这些是项目验收标准，不表示所有真实环境验收已经完成。

1. **逐步替换 V21.2.10，而不是一次性重写或直接删除旧工程。** 将主要工作台迁移到 Vue 3 + TypeScript + Vite，保持旧版仍可使用；只有所有业务域、数据、附件、备份恢复和同步行为均有证据后，才考虑退出旧运行时。
2. **功能不缩水、数据不丢失。** 日常记录、记账、资源收藏、知识库、全局搜索、个人偏好、认证、云同步、附件生命周期、导入导出和恢复都要保留原有能力与关键边界。旧 Workspace Schema V5、记账整数分、富文本 HTML、稳定媒体引用及 ZIP32 manifest 契约均须兼容。
3. **本地优先、离线可用。** 新 Vue 版以 Dexie / IndexedDB 为本地事实来源；旧 localStorage key `embedded-lab-workspace-v1` 只是兼容镜像/旧版更新检测，不应成为第二个并行工作区。
4. **云端不能静默覆盖。** Supabase 工作区以用户为边界；推送/拉取使用 revision compare-and-swap（CAS）和本地 fingerprint，冲突必须保留数据并交由用户决定，不做未经确认的覆盖或自动合并。
5. **附件与账号边界不可破坏。** `knowledge-media` 保持 private；云端路径必须归属于当前 Auth user UUID，客户端只使用 Publishable/anon key，绝不把 service_role/secret key 放入浏览器或仓库。
6. **恢复先于破坏性操作。** 任何完整工作区替换先留 Recovery snapshot；损坏数据不得被空白工作区自动覆盖；原始快照、JSON 和完整 ZIP 恢复必须 fail closed；空白重置需要明确确认并与本地基线核对。
7. **旧兼容桥不能提前拆。** 未完成真实旧数据迁移演练前，保留 `public/legacy/`、旧版 IndexedDB 媒体存储、localStorage 镜像、旧 Undo/媒体队列解析和必要的格式适配器。
8. **媒体清理不能误删。** 引用源不完整、身份/版本不一致、并发写入或网络结果不明时一律不删除；当前 Vue 云端孤儿对象清理是完整扫描、双重核对、人工确认的保守流程，与旧版后台自动 GC 行为不同，必须显式记录差异。
9. **工具与成本约束。** 优先使用开源、免费工具与 GitHub-hosted Actions/Pages；不为迁移引入必须订阅的商业 SDK/测试平台。免费套餐限制、数据库备份缺口和运行额度要如实记录。
10. **分批交付与停止点。** 每次“继续”只做一个可审查的小批次，先查代码和文档，再测试、建 PR、CI 通过、合并 main，核对 main HEAD 和部署结果后停下来等待下一次授权。
11. **生产环境操作边界。** 未经明确授权不执行 Supabase 生产 DDL/DML、不改 Auth/RLS/Bucket/Edge Function、不上传/移动/删除生产附件、不读取个人工作区 JSONB 内容；真实跨用户测试只使用专用 disposable 测试账号与随机测试对象。

## 2. 目标架构与数据契约

| 层次 | 当前方案 / 不变约束 |
|---|---|
| 前端 | Vue 3、TypeScript、Vite、Pinia、Vue Router |
| 富文本 | Tiptap、DOMPurify；保留 V21.2.10 HTML/字体/字号/颜色/高亮/表格/媒体引用兼容 |
| 本地数据 | Dexie / IndexedDB，Workspace V5；`workspaceFingerprint` 用于并发/漂移检测 |
| 旧版桥接 | `public/legacy/` 完整 V21.2.10 runtime；旧 localStorage key 作兼容镜像和外部更新提示 |
| 云端工作区 | Supabase PostgreSQL `public.embedded_learning_workspaces`，每用户 owner-scoped 一行、revision CAS |
| 云端媒体 | private `knowledge-media` Bucket；`supabase-storage://` 稳定 owner 路径；单对象 50 MiB 上限 |
| 本地媒体 | 与 V21.2.10 兼容的 IndexedDB DB/store；`indexeddb-media://` 稳定引用 |
| 备份 | JSON V5 只包含结构和媒体引用；完整 ZIP32 无压缩归档包含 manifest 与被引用附件二进制，并校验 CRC32 |
| 自动化 | Node/Vitest 合同测试、旧版 Node/Chromium 回归、Vue Playwright/Chromium smoke、GitHub Actions、Pages |

Supabase 项目目标 ref：`aotkbnjdyhsvujlwwycs`（Tokyo `ap-northeast-1`，PostgreSQL 17）。工作区表使用 owner-scoped SELECT/INSERT/UPDATE；Bucket 为 private，并按对象路径第一段的 Auth UUID 隔离。只允许前端 publishable/anon key。

## 3. 之前工程师已完成的主要工程阶段

这一节汇总 PR #1–#37 的已合并工作。PR 合并不等同于每项真实 Auth/多设备/生产运维验收已经通过；详细行为边界以各阶段文档和功能矩阵为准。

| PR | 已完成工作 |
|---|---|
| [#1](https://github.com/ljw-1997/zhixing-workspace-next/pull/1) | 建立 Vue 工作区同步协调器：Realtime、revision 观察、跨标签页变化感知和冲突保护。 |
| [#2](https://github.com/ljw-1997/zhixing-workspace-next/pull/2) | 修正同步协调器生命周期、定时器/订阅清理及并发刷新边界。 |
| [#3](https://github.com/ljw-1997/zhixing-workspace-next/pull/3) | 建立 owner-scoped private media transport，统一私有媒体上传、下载和签名 URL。 |
| [#4](https://github.com/ljw-1997/zhixing-workspace-next/pull/4) | Vue 工作区手动推送前处理媒体、替换稳定引用，再用 revision CAS 提交。 |
| [#5](https://github.com/ljw-1997/zhixing-workspace-next/pull/5) | 云端工作区恢复前先迁移/准备旧媒体引用，防止云端正文恢复后附件断链。 |
| [#6](https://github.com/ljw-1997/zhixing-workspace-next/pull/6) | 设置页增加媒体核验队列只读盘点与可见性；本阶段不删除 Storage 对象。 |
| [#7](https://github.com/ljw-1997/zhixing-workspace-next/pull/7) | 增加 Phase 10.5 媒体同步/故障注入回归，覆盖网络不确定结果和 CAS/队列语义。 |
| [#8](https://github.com/ljw-1997/zhixing-workspace-next/pull/8) | 增加浏览器与 Supabase 验收手册，区分浏览器模拟测试与真实账号验收。 |
| [#9](https://github.com/ljw-1997/zhixing-workspace-next/pull/9) | 对 Supabase Workspace/Storage RLS 做只读定义核验，保留真实双用户请求测试缺口。 |
| [#10](https://github.com/ljw-1997/zhixing-workspace-next/pull/10) | 强化 Supabase publishable/anon key 的角色识别和密钥校验，防止服务端密钥进入客户端。 |
| [#11](https://github.com/ljw-1997/zhixing-workspace-next/pull/11) | 恢复跨工作区全局搜索和个人称呼偏好。 |
| [#12](https://github.com/ljw-1997/zhixing-workspace-next/pull/12) | 恢复 Auth 密码恢复流程和 Supabase 项目容量指标入口/契约。 |
| [#13](https://github.com/ljw-1997/zhixing-workspace-next/pull/13) | 建立有完整引用扫描与人工确认保护的云端孤儿媒体清理。 |
| [#14](https://github.com/ljw-1997/zhixing-workspace-next/pull/14) | 补齐受保护的媒体感知同步路径；仅在准备媒体与 revision 基线核验后写入。 |
| [#15](https://github.com/ljw-1997/zhixing-workspace-next/pull/15) | 版本化并部署 `usage-monitor` Edge Function；真实 allowlist 用户调用仍需单独验收。 |
| [#16](https://github.com/ljw-1997/zhixing-workspace-next/pull/16) | 恢复受保护的工作区重置：fingerprint、Recovery snapshot、同步保护和显式确认。 |
| [#17](https://github.com/ljw-1997/zhixing-workspace-next/pull/17) | 将旧版媒体 GC 意图纳入新版受保护的孤儿对象清理核验流程。 |
| [#18](https://github.com/ljw-1997/zhixing-workspace-next/pull/18) | 编写 disposable user / browser acceptance runbook，约束真实媒体测试数据和清理边界。 |
| [#19](https://github.com/ljw-1997/zhixing-workspace-next/pull/19) | 移除云媒体清理不必要的 24 小时保留门槛；仍必须满足完整扫描和人工确认。 |
| [#20](https://github.com/ljw-1997/zhixing-workspace-next/pull/20) | 将本地媒体仓库接入 Vue 应用，同时保留兼容 IndexedDB 格式和稳定引用。 |
| [#21](https://github.com/ljw-1997/zhixing-workspace-next/pull/21) | 将 ZIP32 备份/恢复服务迁入 Vue；保持 V21.2.10 manifest/归档兼容。 |
| [#22](https://github.com/ljw-1997/zhixing-workspace-next/pull/22) | 将云端媒体待清理意图持久化并接入 Vue 盘点/治理。 |
| [#23](https://github.com/ljw-1997/zhixing-workspace-next/pull/23) | 将安全本地媒体回收迁入 Vue，加入 Recovery/Undo/编辑器/跨标签租约保护。 |
| [#24](https://github.com/ljw-1997/zhixing-workspace-next/pull/24) | 恢复显式的本地侧同步冲突处理，不在冲突时静默覆盖任一方。 |
| [#25](https://github.com/ljw-1997/zhixing-workspace-next/pull/25) | 补齐知识库编辑器格式工具实现和 Vue 迁移指导的兼容性。 |
| [#26](https://github.com/ljw-1997/zhixing-workspace-next/pull/26) | 将 V21.2.10 损坏工作区 Recovery mode 迁入 Vue，包括原始快照、JSON/ZIP 恢复和受保护的空白重置。 |
| [#27](https://github.com/ljw-1997/zhixing-workspace-next/pull/27) | 完成重构审查和旧运行时退出路线图；补强旧版 Chromium 测试路径/CI，并推进新 Vue 浏览器 smoke 与删除行为差异修复。 |
| [#28](https://github.com/ljw-1997/zhixing-workspace-next/pull/28) | 增加知识库富文本新增、加粗、分类/全文搜索、元数据编辑、刷新留存和删除撤销浏览器验收。 |
| [#29](https://github.com/ljw-1997/zhixing-workspace-next/pull/29) | 增加本地 IndexedDB PNG/文本附件上传、SVG 拒绝、刷新图片解码、附件下载及删除撤销媒体保留验收。 |
| [#30](https://github.com/ljw-1997/zhixing-workspace-next/pull/30) | 增加 JSON V5 备份下载、有效导入、损坏文件拒绝、刷新恢复和本地媒体引用保留验收。 |
| [#31](https://github.com/ljw-1997/zhixing-workspace-next/pull/31) | 增加完整 ZIP manifest/CRC/媒体字节核验、损坏归档 fail-closed、全新浏览器 IndexedDB 媒体恢复验收。 |
| [#32](https://github.com/ljw-1997/zhixing-workspace-next/pull/32) | 建立根目录进度文件并记录 PR #31/CI/Pages 完成状态；本轮将其升级为全项目总进度台账。 |
| [#33](https://github.com/ljw-1997/zhixing-workspace-next/pull/33) | 为已迁入 Vue 的 Recovery mode 增加隔离 Chromium 端到端验收：损坏快照下载、下载前禁用空白重置、无效 JSON/ZIP fail-closed、有效 JSON/ZIP 恢复、附件刷新后下载；同时补全项目级总进度交接文档。 |
| [#34](https://github.com/ljw-1997/zhixing-workspace-next/pull/34) | 文档专用 PR：将 PR #33 的 Recovery mode 验收、CI #137 和 Pages #138 最终结果写入总进度文件，并核实主线基线。 |
| [#35](https://github.com/ljw-1997/zhixing-workspace-next/pull/35) | 为记账模块增加 Vue Chromium 端到端验收：事项模板复用/默认类别、模板编辑删除与交易历史快照、双记账人分布、收入支出结余、类别/人员统计、时间与类型筛选及刷新持久化。 |
| [#36](https://github.com/ljw-1997/zhixing-workspace-next/pull/36) | 文档专用 PR：归档 PR #35 的记账浏览器验收、CI #141、Pages #142 和最新主线基线。 |
| [#37](https://github.com/ljw-1997/zhixing-workspace-next/pull/37) | 修复知识库 Tiptap 列表对齐/选区格式行为，并增加 56 项旧版工具栏 Chromium parity matrix；已合并。 |
| [#38](https://github.com/ljw-1997/zhixing-workspace-next/pull/38) | 为全局搜索增加 Vue 页面级 Chromium 验收：跨知识库、资源、日常记录检索字段，结果顺序/计数、空状态、精确实体跳转及刷新持久化；已合并。 |

### 3.1 关键历史阶段说明

- **Phase 1–7：核心业务及存储/备份基础。** Vue 主框架、Workspace V5、Dexie、日常记录、记账、资源收藏、知识库、媒体仓库和 ZIP32 备份逐步建立。详见 `docs/PHASE1-STATUS.md` 与 `docs/PHASE2-RECORDS.md` 至 `docs/PHASE7-BACKUP.md`。
- **Phase 8–9：媒体生命周期和同步协调。** 媒体引用图覆盖当前工作区、远端工作区、Recovery、Undo、编辑器草稿、跨标签租约和旧版队列；同步协调器管理 Realtime、轮询、外部更新和 revision CAS。
- **Phase 10–11：私有媒体传输、同步与安全清理。** 统一 Storage transport，媒体感知推送/恢复，持久核验队列、故障注入、RLS 只读检查、Auth/容量、手动清理、工作区重置和媒体回收。
- **Phase 12 以后 / PR #20–#26：旧能力迁入 Vue。** 本地媒体、ZIP32、云媒体清理意图、本地回收、冲突解决、编辑器格式及损坏工作区 Recovery mode。
- **PR #27–#38：功能回归、浏览器验收基础设施和整体进度交接。** 旧版 Node/Chromium 基线纳入 CI；Vue E2E 逐项覆盖日常记录、记账基础、资源、知识库、媒体、JSON 和 ZIP。

## 4. 各业务域总体状态（实现与验收分开记录）

| 业务域 | Vue 实现状态 | 已有验证 | 尚缺验证 / 备注 |
|---|---|---|---|
| 总览/导航 | 已迁移 | 构建、路由/领域测试 | 主要模块入口和关键数据统计仍可加浏览器 smoke |
| 日常记录 | 已迁移 | CRUD/撤销合同与 Chromium 创建、编辑、撤销、刷新留存 | 更完整的过滤、边界值和跨标签冲突浏览器验收 |
| 记账 | 已迁移完整 CRUD；人员、类别、事项模板及统计视图在代码/领域层存在 | Node/合同测试 + PR #35 Vue Chromium：模板默认类别复用、改名/删除后的交易快照、收入/支出/结余、类别/人员分布、月/近三个月/全部时间、类型/人员筛选和刷新持久化均通过 | 本地浏览器验收已通过；真实多设备/Auth 与账目数据迁移演练仍待专用环境 |
| 资源收藏 | 已迁移 | 新增/编辑/URL 规范化去重/分类标签/筛选/删除撤销浏览器验收 | 更多键盘、分页/空状态和跨标签边界 |
| 知识库 | 已迁移；Tiptap 保留旧格式词汇，支持本地/云端媒体引用 | 卡片新增/编辑/搜索/持久化/撤销；本地图片/附件与下载 smoke；PR #37 Run #159 完整工具栏矩阵通过 | 本地工具栏矩阵已通过；真实 Auth/RLS、云端私有附件和跨设备验收仍待专用测试账号 |
| 全局搜索 | 已迁移 | `workspace-search.test.mjs`；PR #38 Run #165 Vue Chromium：全局入口、三类结果、字段检索、空/无结果状态、实体打开和刷新持久化 | 本地 IndexedDB 页面级浏览器验收通过；真实 Auth/云端多用户与跨设备索引刷新仍待专用环境 |
| 个人偏好 | 已迁移 | profile-name Node 测试 | 设置页保存/刷新浏览器验收 |
| Auth/密码恢复 | 已迁移 | Auth/capacity 合同测试 | 真实邮件、回调、登录/退出、密码找回会话和两个用户的真实隔离 |
| 项目容量 | Edge Function 和 UI 已建立并版本化部署 | payload/白名单合同测试 | 合法 allowlist 用户真实调用及未授权用户 403 |
| 本地持久化 | 已迁移，IndexedDB 为主存储 | Schema V5、fingerprint、媒体合同和浏览器刷新测试 | 关闭浏览器重启、真实 HTTPS、跨设备迁移演练 |
| JSON 备份 | 已迁移 | PR #30 浏览器验收 | JSON 不包含媒体二进制，完整附件必须用 ZIP |
| 完整 ZIP | ZIP32 服务已迁移 | PR #31 manifest/CRC/路径/原始字节、损坏归档拒绝、新 IndexedDB 恢复及刷新下载 | 旧版归档真实样本和云端私有附件 ZIP 导入/导出账号验收 |
| Recovery mode | 已迁移（PR #26） | Node 合同测试 + PR #33 Vue Chromium 原始快照导出、空白重置保护、坏 JSON/ZIP 拒绝、有效 JSON/ZIP 恢复和刷新后附件下载 | 本地 Recovery mode UI 闭环浏览器验收通过；云端/跨设备损坏恢复仍待真实测试 |
| 同步协调器 | 已迁移核心机制 | coordinator、Realtime 生命周期、CAS、媒体故障注入及模拟浏览器合同 | 同浏览器双标签、两台真实设备 revision CAS、断网恢复和网络响应不确定结果 |
| 云端媒体上传/下载 | owner-scoped private transport 已迁移 | private-media 与 storage 合同测试 | 两个真实 Auth 用户间上传/下载拒绝、字节级复用和签名 URL |
| 本地媒体回收 | 安全回收逻辑已迁移 | 引用图/Undo/Recovery/租约合同 | 真浏览器多标签租约和真实 IndexedDB 长时间运行 |
| 云端孤儿媒体清理 | Vue 已迁移人工确认的完整扫描、双重核验、限量删除、删除后复核 | cloud cleanup contracts 和审查文档 | disposable Auth 用户真实对象验收；有意不同于旧版后台自动 GC |
| 旧版退出 | 尚未完成 | 旧版 Node 及 12 个 Chromium 脚本进入 CI；完整旧 UI 仍保留 | 必须在真实迁移演练、所有数据/媒体/同步验收和兼容期限后才移除 `public/legacy/` |

## 5. 目前明确保留的行为差异与运维风险

### 5.1 云端媒体回收不是旧版自动 GC

旧版 V21.2.10 存在 owner-scoped pending Storage GC 自动队列和重试；新版 Vue 将其改成完整扫描、身份/版本/指纹一致性检查、两轮扫描、人工确认、最多 100 个一批和删除后复核。该策略更保守，但不是逐项行为完全相同。不得为追求表面 parity 而恢复未经确认的后台 Storage 删除。

### 5.2 真实 Auth / Storage / 双设备验收尚未完成

只读 RLS 定义核验、mock、Vitest 或 CI 绿灯不能证明两个真实用户互相隔离，也不能证明两台设备的实时 CAS 网络链路。必须用专用测试项目/账号和随机 disposable 对象。

### 5.3 数据库备份与生产操作

2026-12-11 的只读审查报告记录 Supabase Free Plan 未配置自动数据库备份，Auth Leaked Password Protection 有一项 Advisor 警告。进行任何生产 schema/data 操作前，必须重新核对 Dashboard 当前套餐/Advisor，并先建立可验证的外部备份。上述是审查时的记录，不代表已在本轮重新修改或重新检查生产配置。

### 5.4 未经授权不碰生产数据

此前只读审查没有读取 Workspace JSONB 的个人业务内容，也没有执行 DDL/DML、Auth 设置更改、RLS 变更、Bucket 操作或上传/删除附件。后续继续保持此边界。

## 6. 前一完成批次：Recovery mode 浏览器验收与整体进度归档

**状态：已完成**

- PR：[ #33 ](https://github.com/ljw-1997/zhixing-workspace-next/pull/33)，已于 2026-12-11 合并。
- PR 功能分支 head：`6b5481412f496c17b6cb234d9ba4b7641cad2abf`。
- PR 合并提交 / 当前业务主线：`e52dd9076a024a4fe041d9a457c89cf2196054be`；合并后已核实 `main` HEAD 完全一致。
- PR CI #137：全部通过；Vue Chromium smoke 日志包含本批专用最终 PASS marker。
- 合并后 Pages #138：build、deploy 均成功。
- 本轮新增/更新文件：`tests/e2e/vue-workspace-smoke.py`、`docs/MIGRATION-FUNCTION-PARITY.md`、`legacy-tests/README.md`、`REFACTOR-PROGRESS.md`。

本批 Recovery mode 浏览器验收：
- 通过新浏览器 profile 初始化正常 IndexedDB，再仅损坏旧版 localStorage 镜像，确认进入 RecoveryRequiredView，而非继续呈现普通工作区。
- 下载原始损坏数据，按字节核对导出文件与损坏原文一致；下载前“放弃损坏数据并初始化空工作区”按钮保持禁用。
- 下载原始数据并明确确认重置后，创建空白工作区；原始 Recovery snapshot 仍留在 IndexedDB，重载后正常进入工作区。
- 恢复模式导入非法 JSON：展示错误、拒绝替换、保持恢复保护、原始 Recovery snapshot 不丢失；导入有效 Workspace V5 JSON 后正常退出 Recovery，刷新后仍保留正确数据。
- 恢复模式导入 CRC 损坏 ZIP：fail closed，保持恢复保护和原始 snapshot；导入有效完整 ZIP 后重新建立本地图片/附件，刷新后图片解码，文本附件按原文件名及二进制内容精确下载。
- 浏览器最终日志标记：
  `PASS: Vue daily records, ledger, resources, knowledge local media, JSON V5 and full ZIP recovery, damaged snapshot download/reset, malformed recovery rejection, fresh-profile media restore, CRC fail-closed, reload, and delete-undo browser acceptance.`

安全边界：E2E bundle 构建时清空 Supabase URL / publishable key；本批只测试本地 IndexedDB 与 localStorage，不连接真实 Supabase Auth，不访问云端用户工作区，不上传/删除 Storage 对象，不改业务逻辑、Schema、RLS、Bucket 或生产数据。真实 Auth、云端附件恢复和跨设备恢复仍需专用测试账号。

## 7. 主线与发布状态（PR #37–#39 合并后）

- 本轮开始主线：`a16ef9435ac8ef1452afc50850b4dc202df433a7`（PR #37 合并后）。
- PR #38 head：`1bea4d5abfc465915130e027568d107ff31ba745`；合并提交及当前 `main` HEAD：`0b2a694e236614f8398ac451161f1ac6b134a2df`。
- PR #38 Run #165（代码提交）及 Run #167（文档更新）均 success；TypeScript、单元/回归、旧版 Node/Chromium、生产构建、隔离 Vue E2E、workspace smoke、全局搜索和知识库工具栏矩阵全部通过。
- 合并后 Pages Run #168：build success、deploy success；已核实 `main` HEAD 与 PR #38 merge commit 完全一致。
- PR #37 合并后 Pages Run #162 亦已 build/deploy success。PR #37、#38 均未修改 Supabase 生产 Auth/RLS/Bucket/Edge Function 或个人工作区数据。
- PR #39 仅归档文档，合并提交 / 当时 `main` HEAD：`140fb57ebcb2ae45686b9fbe27920aac180b5153`；合并后 Pages Run #170 build/deploy success。

## 8. 最近完成批次：记账模板复用与统计视图 Chromium 验收

**状态：已完成**

- PR：[ #35 ](https://github.com/ljw-1997/zhixing-workspace-next/pull/35)，已于 2026-12-11 合并。
- PR head：`cfe5b705baead8da00a3fe96e479903d19286955`。
- 合并提交：`b39da883b3e85aede1a00351fd22799344a56969`；合并后已核实 `main` HEAD 与之相同。
- PR CI #141：全部通过；Vue Chromium smoke 包含本批专用 PASS marker。
- 合并后 Pages #142：build 和 deploy 均成功。
- 更新文件：`tests/e2e/vue-workspace-smoke.py`、`docs/MIGRATION-FUNCTION-PARITY.md`、`legacy-tests/README.md`、`REFACTOR-PROGRESS.md`。

本批浏览器验收：
- 创建两名记账人、自定义支出类别与事项模板；录入模板同名事项后自动选中模板指定类别。
- 重命名并删除事项模板后，既有交易仍保留原事项名称与类别名称快照，历史数据不被目录修改回写。
- 创建收入、不同记账人的支出与四个月前历史支出；核验收入、支出、结余，类别分布、人员贡献和六个月趋势。
- 核验本月、近三个月、全部时间范围，以及收入/支出、记账人筛选下的汇总数值和明细。
- 刷新页面后核验交易、历史快照、模板删除状态和当前月份统计仍被保留。

安全边界：E2E bundle 构建时清空 Supabase URL / publishable key；本批只访问本地 IndexedDB，不连接真实 Supabase Auth、不访问生产 Workspace、不执行云端同步/Storage 操作，不修改业务实现、Schema、RLS 或 Bucket。真实云同步、跨设备账目冲突和 Auth 用户隔离仍需专用测试账号验收。

## 9. 下一阶段候选顺序（下一轮单批选择）

1. **已完成并合并（PR #37）**：知识库完整 Tiptap toolbar parity matrix；main 合并提交 `a16ef9435ac8ef1452afc50850b4dc202df433a7`，Pages Run #162 build/deploy 均成功。
2. **已完成并合并（PR #38）**：全局搜索跨日常记录、知识卡片和资源收藏页面级 Chromium 验收；main 合并提交 `0b2a694e236614f8398ac451161f1ac6b134a2df`，Pages Run #168 build/deploy 均成功。
3. **本批个人显示称呼已完成（PR #40）**；其它页面交互仍按单模块逐项验收。
4. 真实 Supabase disposable user 端到端：RLS、私有 Bucket 上传/下载/复用/删除、usage-monitor 白名单。
5. 双标签页/两设备 CAS、断网恢复、上传响应不确定和队列恢复。
6. 旧版数据迁移样本核对、旧 ZIP 样本兼容、关闭旧版入口前的最终迁移演练。
7. 旧版 runtime retirement：只有全部业务和真实环境放行条件满足后才开始，保留数据适配器直至过渡结束。

## 10. 最近完成批次：知识库完整 Tiptap 工具栏验收

**状态：已合并并部署**

- PR：[ #37 ](https://github.com/ljw-1997/zhixing-workspace-next/pull/37)，已合并；分支 `refactor/phase20-knowledge-toolbar-matrix`。
- PR head：`95563a3dfdcb7cfc7707c8b7482572354e86618a`；合并提交 / main HEAD：`a16ef9435ac8ef1452afc50850b4dc202df433a7`。
- PR Actions Run #159 和文档复验 Run #161 均成功；TypeScript、单元/回归、旧版 Node/Chromium、生产构建、隔离 Vue E2E、workspace smoke 和工具栏矩阵全部通过。
- 合并后 Pages Run #162：build 与 deploy 均成功。
- 本地 Chromium 矩阵覆盖 56 项旧版工具栏操作，并验证撤销/重做、格式组合、链接/表格输入校验、标题/列表转换、保存/刷新/重开、IndexedDB 图片/附件恢复和下载。
- 本批未修改 Supabase 生产数据/Auth/RLS/Bucket/Edge Function；真实 Auth、多用户隔离、云端私有附件和双设备同步仍需专用测试环境。

## 11. 最近完成批次：全局搜索页面级浏览器验收

**状态：已合并并部署**

- PR：[ #38 ](https://github.com/ljw-1997/zhixing-workspace-next/pull/38)，已于 2026-12-11 合并；分支 `refactor/phase21-global-search-parity`。
- PR head：`1bea4d5abfc465915130e027568d107ff31ba745`；合并提交 / 当前 `main` HEAD：`0b2a694e236614f8398ac451161f1ac6b134a2df`。
- GitHub Actions Run #165（代码提交）与 Run #167（本批进度文档提交）均 success；TypeScript、单元/回归、旧版 Node/Chromium、生产构建、隔离 Vue E2E build/preview、workspace smoke、全局搜索 browser smoke、知识库 toolbar matrix 全部通过。
- 合并后 GitHub Pages [Run #168](https://github.com/ljw-1997/zhixing-workspace-next/actions/runs/48763406449)：build success、deploy success；main HEAD 已核实与 merge commit 相同。
- 新增 `tests/e2e/vue-global-search-smoke.py`，并接入 `.github/workflows/pages.yml`。浏览器用真实 UI 创建日常记录、资源和知识卡片，验证顶部全局入口、空格裁剪/大小写折叠、三类结果稳定顺序与数量、知识正文/分类、资源说明/标签/URL、记录正文/下一步字段、无结果/空输入、点击结果准确打开对应详情，以及完整刷新后仍可检索。
- E2E 使用全新本地 IndexedDB profile；隔离构建/预览时 Supabase URL 与 Publishable Key 为空，测试断言没有 Supabase 外部请求。该结果证明本地 Vue 页面和本地工作区索引行为，不代表真实 Auth/RLS、多用户隔离、云端同步或跨设备索引刷新。
- 本批未发现需要修改搜索算法的行为缺陷；Run #164 首轮失败是测试 fixture 的 URL 路径使用连字符、查询词误用下划线，已修正测试字符串，Run #165 全绿。没有改动搜索业务实现、旧版 runtime、Supabase 生产资源或工作区数据。

本批已合并、部署并完成归档；下一批个人偏好或其它模块不自动开始。

## 12. 最近完成批次：个人显示称呼浏览器验收

**状态：已合并并部署**

- PR：[ #40 ](https://github.com/ljw-1997/zhixing-workspace-next/pull/40)，已于 2026-12-11 合并；分支 `refactor/phase22-profile-name-browser`。
- PR head：`1642713562eb701d575695d540c732811f29f42d`；合并提交 / 当前 `main` HEAD：`01466d7c93c4e9ab07f46c65357f56c059e1fe28`。
- PR Actions Run #172（浏览器验收代码 head）与 Run #174（最终文档 head）均 success；TypeScript、单元/回归、旧版 V21.2.10 Node/Chromium、生产构建、隔离 Vue E2E、workspace/global-search/profile-preference smoke、知识库 toolbar matrix 全部通过。
- 合并后 GitHub Pages [Run #175](https://github.com/ljw-1997/zhixing-workspace-next/actions/runs/48789424260)：build success、deploy success；已核实 `main` HEAD 与 PR #40 merge commit 完全一致。
- 新增 `tests/e2e/vue-profile-preference-smoke.py`，接入 `.github/workflows/pages.yml`。浏览器验证 Workspace V5 默认称呼“朋友”、输入脏状态与保存按钮、首尾空格规范化、保存成功提示、首页欢迎标题和头像同步、30 字符输入限制、空白回退默认值，以及刷新后持久化。
- 用例使用全新本地 IndexedDB profile；E2E build/preview 清空 Supabase URL / Publishable Key，并断言无 Supabase 外部请求。证明的是本地偏好事务和 UI 行为，不代表云端 Auth/RLS、云同步或跨设备偏好冲突已验收。
- 本批未修改个人偏好业务实现、Workspace Schema、Supabase Auth/RLS/Bucket/Edge Function、生产数据或旧版 runtime；只增加浏览器验收与 CI 接入。

## 14. 最近完成批次：日常记录月历、日期跳转与领域筛选验收

**状态：已合并并部署**

- PR：[ #42 ](https://github.com/ljw-1997/zhixing-workspace-next/pull/42)，已于 2026-12-11 合并；分支 `refactor/phase23-records-calendar-acceptance`。
- PR head：`39b58d47f71726481ebeee9bd00c5bafef03f333`；合并提交 / 当前业务主线：`73b396a0193bc13451597e107dc4fe742cff94d6`。
- PR GitHub Actions Run #180：success。TypeScript、单元/回归测试、旧版 Node/Chromium 回归、生产构建、Vue workspace smoke、日常记录日历 smoke、全局搜索 smoke、个人偏好 smoke、知识库 toolbar matrix 全部通过。
- 合并后 GitHub Pages [Run #181](https://github.com/ljw-1997/zhixing-workspace-next/actions/runs/48805456933)：build success、deploy success。
- 新增 `tests/e2e/vue-records-calendar-smoke.py` 并接入 `.github/workflows/pages.yml`；同步更新 `docs/MIGRATION-FUNCTION-PARITY.md`。
- 浏览器测试在隔离的 UTC Chromium profile 中创建跨月/跨日、多领域记录，验证月历标记、日期选择器跳转、上/下月导航、领域过滤联动、累计记录数/时长、本月统计，以及刷新后 IndexedDB 数据持久化。
- 测试 fixture 使用相对于浏览器当前日期动态生成的日期，并避免把“其他日期”固定为昨天，防止月初跨月导致本月汇总不稳定。
- E2E bundle 构建时 Supabase URL / Publishable Key 为空；断言不产生 Supabase 请求。此次只补充本地浏览器验收和 CI，不修改业务逻辑、Workspace Schema、Supabase Auth/RLS/Bucket/Edge Function、生产用户数据、Storage 对象或旧版 runtime。
- 真实云端 Auth/RLS、跨标签/双设备 CAS、断网恢复与 disposable Storage 清理验收仍未完成；不得将本地浏览器通过等同于云端/多设备验收。


## 15. 最近完成候选批次：首页最近知识、常用资源与快捷创建等价性补齐

**状态：已合并并部署**

- PR：[ #44 ](https://github.com/ljw-1997/zhixing-workspace-next/pull/44)，分支 `refactor/phase24-dashboard-recent-content-parity`。
- 本轮开始主线：`15b92a346cf918947de9edf87a6d8c5db67ffac5`（PR #43 已合并）。
- PR 代码验收 head：`9210a2dc0aff4f17d08d9553ee94b6f91f687b97`；GitHub Actions [Run #187](https://github.com/ljw-1997/zhixing-workspace-next/actions/runs/48808446221) success。
- 对照旧版 `public/legacy/app.js::renderDashboard()`，确认旧版首页包含最近 3 张知识卡片（按 updatedAt/createdAt 倒序）、前 3 条收藏资源（按原 collection 顺序）、最近 5 条日常记录、最近动态/知识/资源的精确跳转，以及新增记录、新建知识卡片快捷入口。此前 Vue 首页只有统计和最近记录，知识/资源数量虽有展示，却缺少对应内容列表；首页也没有快捷新建知识卡片入口。
- 恢复 `DashboardView.vue` 的最近沉淀、常用资源卡片、内容摘要、空状态及链接；保留旧版最近知识排序与资源 collection 顺序，不改变 Workspace V5 Schema。
- 首页最近记录、知识卡片、资源条目分别通过对应模块现有的 route query watcher 打开准确详情；新增日常记录按领域卡片传入领域，知识卡片快捷创建使用 `KnowledgeView.vue` 的 `create=1` 路由入口，仍经过原表单、验证、保存 Store 与 IndexedDB 路径。
- 首页展示本周记录/投入、三领域数量、四项工作区计数等既有统计逻辑维持不变；最近内容只做展示与路由跳转，不创建第二份缓存或并行数据源。
- 新增 `tests/e2e/vue-dashboard-smoke.py` 并接入 `.github/workflows/pages.yml`。隔离 Chromium 测试覆盖首页三类空状态、两个快捷新建入口、各领域快捷记录创建、本周/领域统计、工作区计数、最近 5 条记录/3 张知识卡片/3 条资源顺序、点击后准确打开详情、刷新后 IndexedDB 持久化，并断言无页面异常及无 Supabase 请求。
- PR #44 Run #185 首次失败：详情弹窗存在顶部及底部两个同名“关闭”按钮，测试 selector 未限定目标；将其限定为详情操作区的底部关闭按钮。Run #186 再次失败：Playwright 对 3 个资源行集合执行单元素级 not-to-contain-text 产生 strict-mode 错误；改为过滤第四条资源的 locator 并断言匹配数量为 0。没有通过放宽断言来规避问题。
- Run #187 与最终 Run #188：TypeScript、Node/Vitest、旧版 Node、生产构建、旧版 Chromium、Vue workspace/dashboard/records-calendar/global-search/profile-preference/knowledge toolbar 全部 success。
- 本批未修改 Supabase 生产 Auth/RLS/Bucket/Edge Function、生产用户数据、Storage 对象、Workspace V5 Schema 或旧版 runtime；CI E2E bundle 清空 Supabase URL / Publishable Key，并断言无 Supabase 请求。
- 本批为页面/本地工作区等价性证据，不代表真实 Auth/RLS、多用户隔离、云端同步或跨设备首页数据刷新已完成。
- PR：[ #44 ](https://github.com/ljw-1997/zhixing-workspace-next/pull/44) 已合并；merge commit：`fd9200c645bcc81625b34fe6e635021601093a34`，已核对 PR merge commit 与该批应用代码合并提交一致。
- 合并后 GitHub Pages [Run #189](https://github.com/ljw-1997/zhixing-workspace-next/actions/runs/48809471532)：build success、deploy success。


## 16. 当前候选批次：资源收藏模块 Vue 页面级功能等价验收

**状态：已合并并部署**

- 本轮开始主线：`3f9c686bb2f4a73e48ab85ce1e551ee7db3fdea6`（PR #44 的首页业务代码和 PR #45/#46 的文档归档均已合并）。
- 候选分支：`refactor/phase25-resources-browser-parity`。
- 迁移核对：旧版 `public/legacy/app.js::renderResources()`、`renderResourceDetailModal()` 与资源表单提交/删除事件；新版 `src/views/ResourcesView.vue`、`src/domain/resources/resource-utils.mjs`、Workspace store 的原子 CRUD 与 10 秒 Undo。
- Vue 已具备资源新增、详情、编辑、删除/撤销/立即永久删除、分类/标签筛选、全字段搜索、HTTP(S) URL 规范化、重复链接拦截、凭据 URL 拒绝、自定义分类和安全外链属性。当前缺口主要是该模块尚无独立 Vue Chromium 页面级 CI 验收；本批不改业务实现，先通过真实 UI 对关键路径和异常路径做完整验证。
- 新增候选测试：`tests/e2e/vue-resources-smoke.py`；CI 接入：`.github/workflows/pages.yml` 的 Vue resources browser smoke。
- 测试覆盖：新工作区空状态与统计；有效新增/字段规范化；HTTP(S) canonical duplicate 拒绝；URL 中用户名/密码拒绝；分类 + 标签 + 全文组合筛选；标题/链接/分类/标签/说明字段搜索；无结果与清除筛选；详情与安全外链属性；编辑同链接重复校验及有效更新；删除确认取消、删除后 Undo、显式永久删除；刷新后数据与计数持久化。
- Playwright 使用隔离本地 Chromium profile；E2E build/preview 清空 Supabase URL / Publishable Key，并断言不向 Supabase 发请求。不访问生产 Auth、个人 Workspace JSONB 或 Storage 对象。
- PR #47 代码验收 head：`aed1c8028c300cb37c7bcfc11935a412b8900f11`；最终 PR head / 文档提交：`3422d7a7d7fe8ce6fbb3ea8593ac54a1fe0043aa`；GitHub Actions [Run #194](https://github.com/ljw-1997/zhixing-workspace-next/actions/runs/48907441069) 与最终 [Run #195](https://github.com/ljw-1997/zhixing-workspace-next/actions/runs/48907886786) 均 success。build 中 TypeScript、Node/Vitest、旧版 Node/Chromium、生产构建、Vue workspace/dashboard/resources/records-calendar/global-search/profile-preference/knowledge-toolbar 浏览器用例全部 success。
- Vue resources browser smoke 输出：`PASS: Vue resources empty state, normalized URL and duplicate rejection, category/tag/full-text filters, detail and safe external URL, edit validation, delete confirmation/undo/finalization and IndexedDB persistence.`
- 本批不改 Workspace V5、数据层、Supabase 生产资源、旧版 runtime 或资源业务规则；若浏览器验收发现真实业务缺陷，才在本分支作有针对性的最小修复。
- 云端资源同步、真实 Auth/RLS、多用户隔离与跨设备更新仍不属于本地 Chromium 验收范围，必须保留为单独真实环境待办。
- PR：[ #47 ](https://github.com/ljw-1997/zhixing-workspace-next/pull/47) 已合并；资源模块业务 merge commit：`4a7b327f0d8a273d88f89250bc285d68a8b78aa8`。
- 合并后 GitHub Pages [Run #196](https://github.com/ljw-1997/zhixing-workspace-next/actions/runs/48908222793)：build success、deploy success。
- 后续纯文档 PR #48 已合并，当前 `main` HEAD：`b9944ff9efce2c2c9c6fc661e960fed66c376575`；PR [Run #197](https://github.com/ljw-1997/zhixing-workspace-next/actions/runs/48908714319) 与 Pages [Run #198](https://github.com/ljw-1997/zhixing-workspace-next/actions/runs/48909075917) 全部通过，Pages build/deploy success。


## 17. 当前候选批次：断网本地保存与媒体 Blob 持久化验收

**状态：已合并并部署**

- 本轮开始主线：`b9944ff9efce2c2c9c6fc661e960fed66c376575`（PR #48 为纯文档归档；最近应用代码批次为 PR #47）。
- 候选分支：`refactor/phase26-offline-local-persistence-parity`；PR [#49](https://github.com/ljw-1997/zhixing-workspace-next/pull/49)。
- 功能矩阵明确将“本地保存：断网可用、刷新后恢复、媒体 Blob 持久化”标为待完成。既有工作台 E2E 验证记录保存/撤销/刷新，知识工具矩阵验证媒体上传/刷新/下载；但此前没有一个独立测试证明浏览器真实 offline 状态下，知识内容和附件仍能保存至本地事实源，也没有直接核验 workspace 与媒体两个 IndexedDB 数据库及旧 localStorage 兼容镜像的一致性。
- 新增候选脚本：`tests/e2e/vue-offline-local-save-smoke.py`，接入 `.github/workflows/pages.yml`。
- 验收流程：先加载知识库懒加载组件，再将 Chromium context 置为 offline；离线创建知识卡片、插入 PNG 图片和 TXT 附件并保存；直接只读核对 `zhixing-workspace-next` 的 Workspace V5 active row、`embedded-lab-workspace-v1` 兼容镜像、`zhixing-workspace-media` v5 的 Blob、MIME、字节长度、索引和稳定引用；恢复网络后刷新并验证图片渲染、附件下载字节完全一致；再次刷新确认媒体引用稳定且无重复/丢失。
- E2E 同时监控 Supabase 请求并断言为零；通过 spy 验证打开媒体数据库时调用浏览器 `navigator.storage.persist()`。测试仅使用随机 E2E 数据与隔离 Chromium profile，不访问真实用户工作区或 Supabase 生产数据。
- 本批先验证现有 local-first 实现，不预设必须修改业务代码；若离线 UI、Workspace V5、兼容镜像或媒体 Blob 检查发现真实缺陷，才针对最小范围修复。
- PR #49 代码验收 head：`4f9256c9b39037b30fc49a3435f2ed73233169a8`；GitHub Actions [Run #203](https://github.com/ljw-1997/zhixing-workspace-next/actions/runs/48911473008) success。TypeScript、Node/Vitest、旧版 Node/Chromium、生产构建，以及 Vue workspace/dashboard/resources/records-calendar/global-search/profile-preference/knowledge toolbar/offline local save 全部 success。
- 离线专项日志 PASS：`offline knowledge creation and media upload, Workspace V5 IndexedDB commit, V21.2.10 localStorage mirror parity, version-5 media Blob byte integrity, persistent-storage request, reconnect/reload restoration and exact attachment download.`
- Run #202 首次失败只因验收脚本将 Workspace IndexedDB 物理版本误固定为 1；修正为检查有效正整数，并继续独立严格断言 Workspace Schema V5 与媒体数据库版本 5。另将媒体 URI 检查按稳定引用去重，并在断网前在线预热懒加载哈希 Worker。未发现或修改任何业务逻辑缺陷。
- 多标签页 CAS/冲突、quota exhaustion、浏览器被系统回收后的恢复、真实云端/跨设备同步并不由本地单标签离线测试覆盖，必须继续作为独立验收项。
- PR #49 最终文档 head：`293ae4ee17311c41f84c4048ffe7d902172047ef`；GitHub Actions [Run #204](https://github.com/ljw-1997/zhixing-workspace-next/actions/runs/48911981437) success，build 中全部旧版/新版测试通过。
- PR：[ #49 ](https://github.com/ljw-1997/zhixing-workspace-next/pull/49) 已合并；merge commit / 本批业务 `main` 基线：`86efe907d8a7f135999082a9c97f5289daad2be9`，已核对 PR merge commit 与 main HEAD 一致。
- 合并后 GitHub Pages [Run #205](https://github.com/ljw-1997/zhixing-workspace-next/actions/runs/48912415605)：build success、deploy success。

## 13. 每次继续的执行门槛

1. 先读本文件、功能矩阵、审查路线图和最新 main。
2. 每轮只完成一个有限批次；功能、测试、文档和本文件同批更新。
3. 必须通过 TypeScript、Node/Vitest、旧版 Node、旧版 Chromium、生产构建、Vue Chromium smoke。
4. CI 全绿后核对 PR head 与 CI head 一致，合并 PR。
5. 核实 PR merged、main HEAD 等于 merge commit；检查 Pages build/deploy。
6. 最终更新本文件，使本轮完成情况、验证链接、主线 SHA 和待办对下轮可直接使用；然后停止，不自行开始下一批。


## 18. 同浏览器多标签页并发写入与草稿保护验收

**状态：已合并并部署；同一 Chromium 浏览器配置内的本地并发保护已验收。**

- 本轮开始主线：`94bc5471821993e5b0e442ef42cec2fdac4fc3df`；完成后 `main` HEAD：`9b7a237ec156ba5cef147f5b8a2f360e18810628`。
- 候选分支：`refactor/phase27-multitab-local-cas-parity`；PR [#51](https://github.com/ljw-1997/zhixing-workspace-next/pull/51)；合并方式为 squash。
- 代码审查确认现有本地写入路径已有两道保护：`workspaceSyncCoordinator.ts` 使用 BroadcastChannel 和旧版 localStorage storage event 通知其他标签页；`workspaceRepository.ts::mutateWorkspace` 在 Dexie read/write transaction 内比较 expected fingerprint，避免通知丢失时的陈旧写入。Store 在外部更新锁定后拒绝继续编辑；资源编辑表单通过 `data-workspace-draft` 显式标识未保存草稿。
- 新增真实浏览器脚本：`tests/e2e/vue-multitab-cas-smoke.py`；接入 `.github/workflows/pages.yml` 的 Vue 多标签页 IndexedDB CAS smoke。
- 测试使用一个隔离 Chromium BrowserContext 和三个共享同一 IndexedDB/localStorage 的页面：A 标签新增资源并成功提交；B 标签接收跨标签广播后冻结保存入口，同时标题、URL、说明等未保存表单内容仍完整保留；C 标签通过 init script 屏蔽 BroadcastChannel 与 storage 事件，模拟通知丢失，仍可尝试保存，但由 IndexedDB 事务 fingerprint CAS 拒绝陈旧写入，错误反馈保留表单内容。
- 随后只读检查 Dexie Workspace V5 active row 与 V21.2.10 localStorage mirror，只允许 A 标签的胜出记录存在；重新加载 C 标签后只恢复胜出记录。脚本同时断言无 Vue page error、无 Console error、无 Supabase 网络请求。
- PR #51 首次 Run #208 因测试脚本误假设全新工作区首次初始化时已存在旧版 localStorage 镜像而失败。修正为允许首次写入前镜像不存在，但写入成功后仍严格断言镜像内容与 IndexedDB 完全一致；未修改业务实现或放宽 CAS 断言。
- 最终 PR CI [Run #209](https://github.com/ljw-1997/zhixing-workspace-next/actions/runs/48971209743) success，head：`96c8d960f598500f1ce23bef3e3a49e4ae91245b`。验证覆盖 TypeScript、Node/Vitest、旧版 Node 与 Chromium 回归、生产构建、现有 Vue workspace/dashboard/resources/records-calendar/global-search/profile-preference/knowledge-toolbar/offline smoke，以及新增的三标签多标签 smoke；专项日志明确输出 PASS，证明广播冻结、未保存草稿保留、通知缺失后的 fingerprint CAS 拒绝、单一胜出写入、镜像一致和刷新恢复。
- PR [#51](https://github.com/ljw-1997/zhixing-workspace-next/pull/51) 已合并，merge commit：`9b7a237ec156ba5cef147f5b8a2f360e18810628`；已核实 PR merge commit 与 `main` HEAD 一致。
- 合并后 GitHub Pages [Run #210](https://github.com/ljw-1997/zhixing-workspace-next/actions/runs/48971565796)：build success、deploy success。
- 本批仅新增 E2E 测试和 CI 步骤；不修改应用业务逻辑、Workspace Schema V5、Supabase 生产环境、Auth/RLS/Bucket/Edge Function/Storage，不读取或改写生产用户数据，也不改 `public/legacy/`。
- 验收边界：这是同一浏览器配置内、本地 IndexedDB 的多标签并发验收，不代表两个设备上的 Supabase revision CAS、跨用户 Auth/RLS/私有媒体隔离或云端 Realtime 冲突已完成验收。Quota exhausted、浏览器异常关闭/系统回收后的恢复、Undo 与多标签并发交互、真实双设备同步仍为后续独立待办。
