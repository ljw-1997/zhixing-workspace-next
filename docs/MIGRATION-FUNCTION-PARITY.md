# V21.2.10 → Vue 功能移植验收矩阵

基线：`main` @ `9b7a237ec156ba5cef147f5b8a2f360e18810628`（PR #51 同浏览器多标签本地并发保护页面级验收合并后；PR #51 不修改应用业务逻辑）  
目标：逐项证明功能迁移，而不是仅确认 Vue 页面存在。

状态定义：
- **已迁移**：在 Vue 代码中已有明确实现入口。
- **自动化已覆盖**：仓库存在相关 Node/Vitest/合同测试；这不等同真实浏览器验收。
- **真实验收待完成**：需要实际浏览器、真实 Auth 会话、跨标签或真实网络。
- **行为调整**：新版有意改变旧版行为，必须把变化写入说明并验证安全边界。

| 业务域 | 旧版功能/操作 | Vue 新实现入口 | 现有自动化依据 | 真实验收 |
|---|---|---|---|---|
| 总览 | 欢迎称呼、本周记录/投入/领域统计、工作区计数、最近 5 条记录、最近 3 张知识卡片、前 3 条收藏资源、快速新增记录/知识卡片 | `src/views/DashboardView.vue`、`KnowledgeView.vue`、Workspace store | PR #44 Vue Chromium：空状态、欢迎区快捷新增、周统计/领域数、工作区计数、记录/知识/资源最近内容顺序与详情跳转、刷新持久化 | 本地首页页面级验收纳入本批；云端同步与跨设备首页数据刷新仍待真实 Auth 环境 |
| 日常记录 | 新建、查看、编辑、删除、撤销、月历/日期跳转、领域筛选、统计 | `RecordsView.vue`、`records-domain`、Workspace store | `records-domain.test.mjs` + Vue Chromium：创建跨月/跨日多领域记录，核对月历标记、日期选择、月份切换、领域筛选、记录数/时长统计及刷新后 IndexedDB 持久化 | PR #42 Run #180 本地页面级日历/日期/领域筛选 Chromium 验收已通过；真实云同步、跨标签/多设备冲突与云端持久化仍待专用环境 |
| 记账 | 记账人、收支类别、事项模板、交易增改删、时间/人员/类型筛选、历史快照 | `LedgerView.vue`、ledger domain/store | `ledger-domain.test.mjs`、`ledger-store-contract.test.mjs` + PR #35 Vue Chromium：模板默认类别复用、模板改名/删除与交易历史快照、收入/支出/结余、类别/人员统计、月份/季度/全部时间和类型/人员筛选、刷新持久化 | 本地浏览器验收已通过；真实云端/跨设备账目验收待专用环境 |
| 资源收藏 | 新建、详情、编辑、删除/撤销/立即永久删除、HTTP(S) 网址规范化与验证、重复链接拦截、自定义分类/标签、分类/标签/全文搜索和安全外链 | `src/views/ResourcesView.vue`、`src/domain/resources/resource-utils.mjs`、Workspace store | `resources-domain.test.mjs`、`resources-store-contract.test.mjs` + PR #47 Vue Chromium（Run #194/#195）：空状态/统计、URL canonical duplicate 与凭据拒绝、组合筛选和多字段搜索、详情/安全外链、编辑重复校验、删除确认/撤销/永久删除和刷新持久化 | 本地页面级验收已通过并合并；真实 Auth/云端同步/多用户和跨设备更新仍待专用环境 |
| 知识库 | 知识卡片 CRUD、正文编辑、图片/附件、引用安全 | `KnowledgeView.vue`、`KnowledgeEditor.vue`、knowledge/media services | `knowledge-domain.test.mjs`、`knowledge-store-contract.test.mjs`、媒体测试；PR #37 Run #159 完整 toolbar parity matrix 通过 | 本地浏览器编辑/保存/重载/媒体验收已通过；真实 Auth/RLS、云端私有附件和跨设备验收待专用测试账号 |
| 富文本工具 | 标题/段落、粗体、斜体、下划线、删除线、上下标、文字样式、对齐/缩进、列表、链接、表格、代码块、媒体、撤销/重做 | `src/components/knowledge/KnowledgeEditor.vue`、`knowledgeExtensions.ts` | `migration-copy-parity.test.mjs`、知识库合同测试；PR #37 Run #159：56 项旧版 toolbar 操作 + undo/redo、格式组合、输入校验、保存/重载和媒体下载 Chromium 矩阵通过 | 本地 toolbar 行为已由 Vue Chromium 矩阵验证；真实云端媒体/多用户仍待验收 |
| 全局搜索 | 跨日常记录、知识卡片、资源收藏检索 | `SearchView.vue`、workspace-search domain | `workspace-search.test.mjs`；PR #38 Run #165/#167 Vue Chromium：顶部入口、三类结果顺序/计数、正文与元数据字段、空/无结果、精确实体跳转、刷新后重检索 | 本地 IndexedDB 页面级浏览器验收已通过并随 PR #38 合并、Pages Run #168 发布；真实 Auth/云端多用户与跨设备索引刷新仍待专用环境 |
| 个人偏好 | 显示称呼、默认值、持久化 | `SettingsView.vue`、profile domain | `profile-name.test.mjs` + PR #40 Run #172 Vue Chromium（默认值、dirty/save、空格规范化、30 字限制、首页/头像同步、刷新持久化、空白回退） | 本地浏览器验收已通过并随 PR #40 合并；Pages Run #175 build/deploy 均成功；真实云端同步和跨设备偏好刷新仍待专用环境 |
| 本地保存 | 断网可用、刷新后恢复、媒体 Blob 持久化、旧版 localStorage 镜像兼容 | Dexie `zhixing-workspace-next`、`mediaStore.mjs`（媒体 DB v5）、Workspace store | `media-store-*`、`workspace-normalizer.test.mjs` + PR #49 Vue Chromium Run #203：offline 状态创建知识/上传 PNG+TXT；只读核验 Workspace V5 active row、legacy mirror、Blob 原始字节与稳定引用；联网后刷新/下载复核 | 单浏览器离线写入、镜像和媒体 Blob 字节完整性已验收；同一浏览器三标签的通知冻结、未保存草稿保留、通知丢失后的 IndexedDB fingerprint CAS 拒绝陈旧写入已由 PR #51 Chromium 验收；Quota/系统回收与真实云同步仍需专用验收 |
| JSON 备份 | 导出/导入结构化工作区（不包含媒体二进制） | `SettingsView.vue`、`workspaceMigration.ts` | 领域/Store 合同 + Vue Chromium 下载、V5 导入、损坏文件拒绝及刷新恢复 | 浏览器验收通过；附件二进制归档由 ZIP 承担 |
| 完整 ZIP | 附件收集、manifest、CRC32、边界校验、恢复及媒体复用 | `workspaceZipBackupService`、ZIP archive services | ZIP 单元/合同测试 + Vue Chromium 下载、manifest/字节/CRC 校验、损坏归档 fail-closed、全新 IndexedDB 环境恢复与刷新后下载 | 本地 ZIP 全链路浏览器验收通过；云端媒体仍待专用账号验收 |
| 数据恢复 | 损坏数据保护、原始快照导出、Recovery snapshot、JSON/ZIP 恢复、显式空工作区重置 | `RecoveryRequiredView.vue`、Workspace store、Settings | `recovery-mode-ui.test.mjs`、`workspace-reset.test.mjs` + Vue Chromium 损坏 localStorage、原文下载、无效备份拒绝、JSON/ZIP 恢复和重置验收 | Vue Recovery mode UI 闭环浏览器验收通过；真实账号/多设备恢复另验 |
| Supabase 认证 | 配置、注册、登录、退出、密码找回/更新 | `SettingsView.vue`、Supabase Auth service | `auth-capacity-contract.test.mjs` | 真实邮件/会话待验收 |
| 首次云迁移 | 明确选择首次上传/恢复方向 | sync coordinator、Settings | `sync-coordinator-contract.test.mjs` | 待完成 |
| 多设备同步 | Realtime、revision CAS、过期 revision 冲突保护 | `workspaceSyncCoordinator.ts`、Supabase workspace service | sync coordinator 与 conflict-resolution 合同测试 | 两设备真实验收待完成 |
| 自动推送 | 一致基线后 debounce 推送、媒体准备、CAS 确认、有限重试 | sync coordinator、`workspaceMediaSyncService.ts` | `auto-sync-utils.test.mjs`、`workspace-media-sync-contract.test.mjs` | 网络故障注入待完成 |
| 外部更新保护 | 其他标签页更新、未保存草稿、冲突时暂停覆盖 | sync coordinator、Workspace store | coordinator 合同测试及 PR #51 三标签 Chromium：BroadcastChannel/storage 冻结、未保存表单保留、屏蔽通知后 Dexie fingerprint CAS 拒绝陈旧写入 | 同一浏览器多标签本地场景已验收；两设备 Supabase revision CAS/云端冲突仍待专用验收 |
| 密码恢复保护 | PASSWORD_RECOVERY 会话验证后设置新密码 | Auth service、Settings | Auth contract tests | 邮件链路待完成 |
| 媒体上传/下载 | 私有对象、稳定 ID、字节核验复用、签名 URL | `mediaStorage.ts`、knowledge media repository | private media utils/storage contract tests | 真实账号隔离待完成 |
| 本地附件回收 | 完整引用扫描、双重扫描、Undo/编辑器/跨标签租约保护、60 秒宽限 | `mediaReclamationService.ts` | `media-reclamation-contract.test.mjs`、媒体测试 | 真浏览器多标签待完成 |
| 云端附件盘点 | 对象分页、引用来源、队列、完整性状态 | `CloudMediaInventory.vue`、`cloudMediaRepository.ts` | cloud media service/inventory contracts | 待完成 |
| 云端附件删除 | 旧版自动队列回收 → 新版完整扫描、双重核对、人工确认、最多 100 个、删除后复核 | `cleanupCloudMediaCandidates()` | `cloud-media-cleanup-contract.test.mjs` | disposable Auth 用户实测待完成；行为调整 |
| 项目容量 | 数据库、工作区表、Storage 文件数量/大小 | `usage-monitor` Edge Function + Settings | `auth-capacity-contract.test.mjs`、`project-usage.test.mjs` | 白名单用户真实调用待完成 |
| 云端/本地配置 | Supabase URL、publishable key、旧配置兼容 | `supabase/config.ts`、Settings | Auth / security contracts | 已部署账号实测待完成 |

## 已知行为差异（不可隐藏）

### 云端孤儿附件自动回收

旧版 `public/legacy/sync-client.js` 有 pending Storage GC 队列及自动调度/重试；新版改为：

1. 删除知识卡片时仅登记待清理意图；
2. 设置页扫描云端对象及所有本地/云端/恢复/编辑器/撤销引用；
3. 只有扫描完整、账号一致、云端 revision 与本地 fingerprint 一致、无冲突/草稿，且两轮扫描对象元数据一致时，才显示人工清理资格；
4. 用户确认后每批最多删除 100 个，再做一次完整扫描；
5. 只将最终确认不存在的对象从旧队列移除。

这降低自动后台误删风险，但不再是旧版自动清理行为。当前按“安全优先”保留人工确认，不恢复后台自动删除；功能验收中必须明确记录这一差异。

## 真实验收执行清单

- [ ] 旧版 V21.2.10 数据导入：记录/记账/资源/知识卡片数量和关键字段不丢失。
- [ ] 旧版完整 ZIP 导入：manifest、CRC、附件数量/大小/内容一致。
- [ ] Vue 写入后刷新/关闭浏览器重开：工作区和附件仍可用。
- [ ] 登录两个独立 Auth 测试用户：互相不能读取/覆盖 Workspace 或访问对方私有附件。
- [ ] 同账号两个标签：PR #51 已通过同一 Chromium profile 的三标签页面验收（跨标签更新冻结、未保存草稿保留、屏蔽消息后由 IndexedDB fingerprint CAS 拒绝 stale write）；Undo 并发交互与不同设备边界仍需额外验收。
- [ ] 两设备相同 revision 并发提交：只接受一个 CAS 成功。
- [ ] 断网、恢复、上传响应不确定：原始 IndexedDB Blob 和待核验队列都保留。
- [ ] 云端媒体清理：使用 disposable user 和随机测试对象，验证拒绝条件、批次上限、最终状态与队列结果。
- [ ] 浏览器 Console 无未处理 Promise rejection、重复订阅、定时器泄漏和资源泄漏。
- [ ] 所有真实验收证据记录浏览器版本、应用 commit、测试数据别名、revision 前后值及非敏感请求结果。

## 放行条件

任何模块在没有真实数据迁移验证前，不移除其旧版兼容读取；任何媒体删除功能在无法证明扫描完整、身份和版本一致时 fail closed；任何生产数据库变更必须先验证可恢复备份。

在全部勾选之前，不删除 `public/legacy/`，不更改现有 Storage 路径、Bucket 可见性、Auth user_id、Workspace V5 或 ZIP 格式。


## 浏览器自动化覆盖状态补充

PR #27 至 PR #29 增加了 Vue 新应用的 Chromium 浏览器冒烟测试，覆盖日常记录创建/编辑/删除撤销与 IndexedDB 留存、记账人创建及支出录入、资源收藏新增/编辑/URL 校验/重复拦截/筛选/撤销，以及知识卡片富文本新增/编辑/搜索/持久化/删除撤销。PR #30 继续覆盖结构化 JSON 备份下载、Schema V5 有效包导入、损坏 JSON 拒绝且原工作区不变、刷新后恢复，并确认 JSON 中的本地媒体引用可继续解析。PR #31 进一步覆盖完整 ZIP 导出、manifest 与媒体原始字节/CRC32 校验、篡改附件后 fail-closed、全新浏览器配置下恢复本地图片和文本附件、刷新后图片解码与附件精确下载。PR #29 还覆盖未登录模式的本地图片/文本附件写入 IndexedDB、SVG 图片输入拒绝、刷新后图片解码、附件下载，以及卡片删除撤销后的媒体引用恢复。GitHub Actions 同时运行既有的 V21.2.10 浏览器回归，明确区分“旧版行为基线”和“Vue 新应用回归”。

知识库与完整 ZIP 浏览器测试覆盖本地 IndexedDB 图片和文本附件流程，但不代表真实 Supabase Storage 验收：私有 Bucket 上传、字节级重复复用、两个 Auth 用户之间隔离、远程下载和远程删除仍需专用测试账号验证。JSON 仅保存媒体引用；ZIP 本地恢复已在全新浏览器配置中验证二进制重建。记账模板与统计已由 PR #35 验收；知识库完整 toolbar 矩阵已由 PR #37 Run #159 验收（本地 IndexedDB 模式，无 Supabase 外部请求），覆盖旧版工具栏操作、格式组合、有效/无效输入、保存重载与媒体下载。全局搜索页面级跨模块行为已由 PR #38 Run #165 Chromium 验收，并由 Run #167 对归档文档提交复验：在隔离本地工作区内验证三类对象检索、字段覆盖、结果计数和稳定顺序、无结果/空输入、精确实体打开及刷新后检索；E2E build/preview 未配置 Supabase URL/Publishable Key，并断言无 Supabase 请求。PR #38 已合并至 main（merge commit `0b2a694e236614f8398ac451161f1ac6b134a2df`），合并后 Pages Run #168 build/deploy 均成功。该结果不代表云端用户隔离或跨设备索引刷新已验收。真实 Supabase 用户隔离、云端私有附件及两设备网络竞态仍需逐项补充；Recovery mode 的本地 UI 闭环已由 PR #33 浏览器验收，云端恢复/双设备恢复仍需专用测试账号验收。


## 立即永久删除行为已补回

审查确认旧版撤销提示同时提供“撤销”和“立即删除”。Vue 版在本阶段补回“立即永久删除”操作：

- 记录、资源和知识卡片均可在 10 秒 Undo 窗口内显式终结撤销快照；
- 操作前二次确认；取消确认不改变 Undo 队列；
- 如果 Undo 已过期、实体已被其他流程恢复、正在执行数据操作，或存在旧版更新/恢复保护，则不会错误报告永久删除成功；
- 知识卡片终结后，附件引用进入现有本地回收与云端安全清理队列，不绕过跨标签租约、引用复核、云端双扫描和人工确认；
- 新版删除对象本身早已从工作区提交；此操作仅永久结束 Undo 能力，不会执行无条件 Storage 删除。

浏览器冒烟测试现覆盖记录“取消立即删除确认后仍可撤销 / 确认后不再可撤销 / 刷新后仍不存在”。记账交易和模板从旧版起即没有此类 Undo 窗口，因此不添加不符合旧行为的删除恢复入口。


个人称呼偏好页面级闭环由 PR #40 Run #172 验收：默认值、保存状态、空格/长度规范化、首页与头像更新、刷新持久化和空白回退均通过；PR #40 已合并（merge commit `01466d7c93c4e9ab07f46c65357f56c059e1fe28`），Pages Run #175 build/deploy success。本地 IndexedDB E2E 不代表真实云端同步或跨设备验收。
