# Phase 8 应用说明

本补丁基于 `main` 的 Phase 7 提交 `cf41e8cd4df8c70e949ff010d38549e446feb7da`（ZIP 备份与恢复已合入主线）。请在项目根目录运行。

## 1. 解压覆盖

将 Phase 8 覆盖包中的文件夹和文件复制到 `zhixing-workspace-next` 根目录，允许覆盖同名文件。包内包含新增服务、组件、领域工具、测试和文档。

## 2. 应用现有文件更新

在 PowerShell 或 Git Bash 中执行：

```bash
git apply --check phase8-update.patch
git apply phase8-update.patch
```

此 patch 将：
- 让本地媒体盘点纳入 Dexie Recovery snapshots；
- 在新版暂存附件回收 guard 中加入 Recovery snapshots、远端工作区、旧版撤销快照及活动编辑器引用保护；
- 在设置页显示新的云端只读盘点组件。

## 3. 验证

```bash
git diff --check
npm run typecheck
npm test
npm run test:legacy
npm run build
```

确认设置页登录 Supabase 后，点击“扫描云端媒体”。扫描过程只读取私有 Bucket 对象列表，不读取文件二进制，不会上传、删除、移动或更新对象。

## 4. 提交

所有命令通过后：

```bash
git status
git add -A
git commit -m "feat: add read-only cloud media inventory"
git push origin main
```

检查 GitHub Actions 的 `Verify and deploy` 工作流为成功。

## 5. 本阶段不做的事

不要执行任何 Storage 删除、SQL 删除或批量回收操作。本阶段没有 Supabase SQL migration，也不修改 Bucket 或 RLS policy。遇到“不完整扫描”时，不得把“未发现引用”解释为可删除。
