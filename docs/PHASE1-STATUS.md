# 知行台重构阶段状态

更新日期：2026-12-10

## 部署基线（阶段一）

- GitHub 仓库：`ljw-1997/zhixing-workspace-next`，默认分支 `main`，GitHub Pages 已由用户发布。
- 最新已确认的阶段一 CI 提交：`e304825915844b0e2f08212baafbbc685c78c430`。
- 该提交的 GitHub Actions `Verify and deploy` workflow 已完成：依赖安装、TypeScript 检查、新架构测试、V21.2.10 回归、Vite 生产构建和 Pages 部署均为 success。
- Supabase 项目 `zhixing` 已在线初始化：Project Ref `aotkbnjdyhsvujlwwycs`，Tokyo `ap-northeast-1`，PostgreSQL 17，`ACTIVE_HEALTHY`。
- 线上迁移：`20261210011211_zhixing_workspace_schema_v1`、`20261210011213_zhixing_private_knowledge_media_v1`。
- 线上工作区表、用户级 RLS、私有 `knowledge-media` Bucket、路径级 Storage policies、Realtime publication 已核验；Supabase Security / Performance / Health 检查未报告问题。
- 真实用户 Auth 登录、跨用户拒绝访问和私有附件下载测试仍需由真实账户完成。

## 阶段一完成范围

- Vue 3 + TypeScript + Vite 工程骨架、Pinia、Vue Router。
- Dexie IndexedDB、Schema v5 兼容、旧版迁移/恢复、JSON 导入导出。
- Supabase Auth、工作区读取、revision compare-and-swap、Realtime 提示。
- 推送前检测尚未云端化的本地媒体引用，避免跨设备附件断链。
- 原版 V21.2.10 运行文件保留于 `public/legacy/`，完整功能入口不断档。
- GitHub Actions Pages 自动构建/部署。

## 阶段二：日常记录模块（本轮已完成实现，待 GitHub CI 验收）

新 Vue `/records` 页面当前包含：

- 月历视图，周一至周日排列；自动计算完整周行。
- 月份前进/后退、日期跳转、工作/学习/生活领域筛选。
- 累计记录数、累计投入、本月记录数/投入、选中日期记录数/投入。
- 日历单日最多显示 3 条记录，超出显示 `+N`。
- 当天列表、记录详情、新增、编辑和删除。
- 10 秒删除撤销；撤销项写入 sessionStorage，同一标签页刷新后可以恢复剩余时间。
- 表单沿用旧版标题 120 字、分类 60 字、日期、分钟 0–1440、正文和下一步等主要约束。
- 使用 Dexie 事务克隆、修改、Schema v5 校验并提交工作区。
- 编辑时比较原记录快照，避免覆盖同一条记录的较新内容。
- 写入时比较当前 IndexedDB fingerprint；事务内还检查旧版 localStorage 镜像。发现旧版/其他标签页已有更新时拒绝写入，不静默覆盖。
- IndexedDB 是新架构本地数据主存储；localStorage 只是旧版兼容镜像。镜像因配额失败时会显示警告，不回滚已经安全提交到 IndexedDB 的内容。

### 本轮本地测试

- CSS 结构检查通过：3 个 CSS/style 源、8 个源码文件。
- 新架构 Node 测试：24/24 通过。
- V21.2.10 原版回归测试：306/306 通过。
- 本次工作目录来自阶段一 ZIP，没有 `node_modules` 和 `package-lock.json`，因此没有声称已在本地完成 Vue typecheck / Vite build。
- 应将本轮补丁应用到含有现有 `package-lock.json` 的 GitHub clone，并 push 到 `main`；随后以 GitHub Actions 的 typecheck/test/build/deploy 结果作为正式放行依据。

## 仍待迁移模块

- 记账完整 CRUD、人员/类别/事项管理、高级统计。
- 资源收藏新增/编辑/去重/筛选/标签生命周期。
- 知识库 Tiptap 富文本工具栏、图片与附件上传/清理/预览。
- 完整 ZIP 媒体备份/恢复，以及完整的多设备媒体同步。

## 后续放行条件

- 每一模块在新 Vue 中完成业务闭环，并保留旧数据兼容。
- 新架构单元/集成测试通过；关键操作具备 Playwright/Chromium E2E。
- GitHub Actions 的 typecheck、tests、legacy regressions、production build 和 Pages deployment 全部成功。
- Supabase 真实账号级 RLS、Storage、revision 冲突与媒体恢复测试通过。
- 完成新旧数据与附件切换演练后，才考虑关闭旧版入口。
