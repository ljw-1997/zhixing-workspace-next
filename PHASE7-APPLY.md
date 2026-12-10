# 第七阶段集成说明：完整 ZIP 备份与恢复

本包以 GitHub `main` 上第六阶段 `feat: add shared media repository inventory`（提交 `d5ffad6`）为基线。

## 覆盖已有文件

- `README.md`
- `docs/ARCHITECTURE.md`
- `index.html`
- `src/infrastructure/db/workspaceRepository.ts`
- `src/stores/workspace.ts`
- `src/views/SettingsView.vue`

## 新增文件

- `PHASE7-APPLY.md`
- `docs/PHASE7-BACKUP.md`
- `src/domain/backup/workspace-backup-utils.mjs`
- `src/domain/backup/workspace-backup-utils.d.mts`
- `src/services/workspaceZipBackupService.ts`
- `src/types/backup-archive.d.ts`
- `tests/workspace-backup-utils.test.mjs`
- `tests/workspace-backup-store-contract.test.mjs`
- `tests/legacy-backup-archive.test.mjs`

`public/legacy/backup-archive.js` 和 `public/legacy/backup-crc-worker.js` 已经存在于原工程；本阶段不会覆盖或删除这两个文件。`index.html` 现在会在 Vue 启动前加载 ZIP32 编解码器。新增 `tests/legacy-backup-archive.test.mjs` 会直接回归现有 ZIP32 实现。

## 集成方法

将 ZIP 解压到项目根目录，保持相对目录并允许覆盖同名文件。或使用 `zhixing-phase7-full-backup.patch`：

```bash
git apply --check zhixing-phase7-full-backup.patch
git apply zhixing-phase7-full-backup.patch
```

ZIP 覆盖与 Git 补丁二选一，不要重复应用。

## 验证命令

要求 Node.js `>=22.12.0`：

```bash
npm ci
npm run typecheck
npm test
npm run test:legacy
npm run build
```

通过后：

```bash
git status
git add -A
git commit -m "feat: migrate full ZIP backup and restore"
git push origin main
```

随后确认 GitHub Actions 的 `Verify and deploy` 成功，再用测试工作区验证 ZIP 导入/导出。

## 重要限制

- 完整 ZIP 只打包正文媒体节点实际引用的文件；外部 HTTPS 图片/链接仍是外部链接，不下载第三方网站内容。
- 导入会替换当前本地 Workspace V5；恢复前自动保存当前快照。云端工作区不会自动更新。
- 已登录时附件暂存到当前用户私有 Supabase Storage；未登录时暂存到本地 IndexedDB。
- 恢复遇到 fingerprint 冲突会停止，不覆盖另一标签页的较新工作区。
- 不自动清理历史未引用媒体或云端孤儿对象。
