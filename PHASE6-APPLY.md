# 第六阶段集成说明：媒体仓库与资产盘点

本阶段以 GitHub `main` 上第五阶段 `feat: migrate knowledge module to Vue` 为基线：

```text
86f1d38f6e2121725c6f7787fa4f5927ca145bca
```

请先备份原工程，特别是 `src/services/knowledgeMediaRepository.ts` 和 `src/views/SettingsView.vue`。若本地已包含后续提交或自定义改动，应优先使用 PATCH 并检查冲突，不要无差别覆盖。

## 集成方式一：解压 ZIP 覆盖

将本 ZIP 解压到项目根目录，保持目录层级并允许覆盖同名文件。

**覆盖 4 个已有文件：**

- `README.md`
- `docs/ARCHITECTURE.md`
- `src/services/knowledgeMediaRepository.ts`
- `src/views/SettingsView.vue`

**新增 8 个文件：**

- `PHASE6-APPLY.md`
- `docs/PHASE6-MEDIA.md`
- `src/domain/media/media-utils.mjs`
- `src/domain/media/media-utils.d.mts`
- `src/infrastructure/media/legacyMediaStore.ts`
- `src/services/mediaRepository.ts`
- `tests/media-domain.test.mjs`
- `tests/media-store-contract.test.mjs`

## 集成方式二：应用 Git 补丁

在项目根目录执行：

```bash
git apply --check zhixing-phase6-media-repository.patch
git apply zhixing-phase6-media-repository.patch
```

ZIP 覆盖与 Git 补丁两种方式选一种即可，不要重复应用。

## 验证命令

要求 Node.js `>=22.12.0`：

```bash
npm ci
npm run typecheck
npm test
npm run test:legacy
npm run build
```

## 数据和安全边界

- 不修改 Workspace Schema V5，不新增 Supabase 表，不修改 Supabase Storage policy。
- 继续使用 `zhixing-workspace-media` IndexedDB 数据库的现有 V5 schema，不复制 Blob，也不升级数据库版本。
- `public/legacy/media-store.js` 必须保留，因为旧版完整工作台仍共用该数据库和 API。
- 设置页媒体盘点只读。即使显示“未发现引用”，也不会自动删除文件；扫描不完整时会隐藏未引用候选数。
- 本阶段不替换旧版 ZIP 备份/恢复，不执行 Supabase Storage 对象删除。

全部检查通过后再提交：

```bash
git status
git add -A
git commit -m "feat: add shared media repository inventory"
git push origin main
```

推送后检查 GitHub Actions `Verify and deploy` 成功，再检查设置页“媒体资产盘点”。
