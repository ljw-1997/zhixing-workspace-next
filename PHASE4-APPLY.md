# 第四阶段：资源收藏模块集成说明

本阶段以 GitHub `main` 的第三阶段记账提交为基线。请先备份本地项目，特别是 `src/stores/workspace.ts`。

## 集成方式一：覆盖文件

将本 ZIP 解压到项目根目录，允许覆盖同名文件。ZIP 中的 `src/stores/workspace.ts` 是完整文件（包含第三阶段记账逻辑及第四阶段资源逻辑），不是代码片段。

**覆盖已有的 4 个文件：**

- `README.md`
- `src/app/router.ts`
- `src/stores/workspace.ts`
- `src/styles/main.css`

**新增 6 个文件：**

- `docs/PHASE4-RESOURCES.md`
- `src/domain/resources/resource-utils.mjs`
- `src/domain/resources/resource-utils.d.mts`
- `src/views/ResourcesView.vue`
- `tests/resources-domain.test.mjs`
- `tests/resources-store-contract.test.mjs`

`PHASE4-APPLY.md` 为集成说明，可保留在项目根目录。

## 集成方式二：应用 Git 补丁

在项目根目录执行：

```bash
git apply --check zhixing-phase4-resources.patch
git apply zhixing-phase4-resources.patch
```

补丁以第三阶段提交 `ce4d53b` 对应文件为基准。若本地 `src/stores/workspace.ts` 存在未提交的自定义改动，请先备份并人工检查冲突，不要强制覆盖。

## 验证命令

要求 Node.js `>=22.12.0`。从项目根目录执行：

```bash
npm ci
npm run typecheck
npm test
npm run test:legacy
npm run build
```

资源模块复用 Workspace V5 的 `resources` 数组，不需要新增 Supabase 表或运行新的数据库迁移。新版 IndexedDB 是本地写入主存储；所有新增、修改、删除和撤销操作均经过已有工作区事务边界。
