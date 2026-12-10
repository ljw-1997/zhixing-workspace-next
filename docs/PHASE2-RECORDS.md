# 阶段二 · 日常记录模块

## 迁移目标

保留 V21.2.10 的日常记录字段和主要交互：`id`、`title`、`date`、`minutes`、`domain`、`category`、`content`、`next`、`createdAt`、`updatedAt`。

## 新 Vue 页面

路径：`/records`，组件：`src/views/RecordsView.vue`。

| 功能 | 实现 |
|---|---|
| 日历 | 周一开始；月行自动适配 4/5/6 周 |
| 月份切换 | 上一月 / 下一月 |
| 日期筛选 | 日期输入跳转、日历点选 |
| 领域筛选 | 全部 / 工作 / 学习 / 生活 |
| 日历记录提示 | 领域颜色、最多 3 项、超出 `+N` |
| 统计 | 总数/总分钟、本月数量/分钟、当天数量/分钟 |
| 记录列表 | 按日期和创建时间倒序；同时间保留原始顺序 |
| 详情 | 领域、日期、用时、分类、正文、下一步 |
| 新增/编辑 | 所有原有字段，字段校验，编辑快照冲突保护 |
| 删除/撤销 | 删除确认；10 秒可撤销；sessionStorage 保存撤销期限 |
| 草稿保护 | 关闭有改动的表单前二次确认 |
| 并发保护 | IndexedDB fingerprint compare + 旧版 localStorage 镜像检查 |

## 数据与并发

- 使用 `mutateWorkspace()` 在 Dexie read-write transaction 内读取当前行、核对预期 fingerprint、复制、修改、严格 Schema v5 校验及写回。
- 如果同一浏览器另一个新标签页已提交工作区，新标签页的旧快照将无法通过 fingerprint guard。
- 如果旧版 V21.2.10 在另一个标签页修改 localStorage，新版会将 `legacyUpdateAvailable` 置为 true 并拒绝写入，用户需要刷新后确认是否导入旧版快照。
- 每次成功保存后，新版会更新 `embedded-lab-workspace-v1` 兼容镜像。IndexedDB 是新架构主存储；镜像失败会告警，不会撤销 IndexedDB 已提交的数据。

## 测试

`tests/records-domain.test.mjs` 覆盖：
- 日期合法性（闰年、无效日期、低年份与本地日期格式化）。
- 月份边界切换和日期网格周排列。
- 输入归一化、日期/分钟/长度限制。
- 领域筛选、日/月统计。
- 日期/创建时间排序及并列时稳定顺序。

运行：

```bash
node scripts/check-css-structure.mjs
node --test tests/*.test.mjs
npm run test:legacy
npm run typecheck
npm run build
```

## 当前限制

本轮实现已通过本地可运行的 21 项新架构 Node 测试和 306 项旧版回归测试。Vue 编译、TypeScript 检查和 Vite 生产构建仍需要在装有仓库锁文件和依赖的本机/GitHub Actions 环境验证。完整的浏览器 E2E 尚需补齐。
