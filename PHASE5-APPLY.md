# 第五阶段集成说明：知识库迁移

本包以 `main` 上第四阶段 `feat: migrate resources module to Vue` 为基线。

## 集成方式

请先备份当前工程，然后在项目根目录解压 `zhixing-phase5-knowledge-overlay.zip`，保持 ZIP 内目录层级并允许覆盖同名文件。不要删除 `public/legacy/`，也不要删除旧版入口。

ZIP 中的 `src/stores/workspace.ts` 是包含此前阶段完整功能的 Store 文件，不是代码片段；请整文件覆盖，不要手动只复制知识库方法。

## 文件变更

### 覆盖原有文件

- `README.md`
- `index.html`（在 Vue 主入口前加载旧版共享的 `media-store.js`）
- `src/app/router.ts`
- `src/stores/workspace.ts`
- `src/styles/main.css`
- `src/types/legacy-globals.d.ts`

### 新增文件

- `PHASE5-APPLY.md`
- `docs/PHASE5-KNOWLEDGE.md`
- `src/domain/knowledge/knowledge-utils.mjs`
- `src/domain/knowledge/knowledge-utils.d.mts`
- `src/domain/knowledge/knowledge-html.ts`
- `src/domain/knowledge/knowledge-html.test.ts`
- `src/components/knowledge/KnowledgeEditor.vue`
- `src/components/knowledge/knowledgeExtensions.ts`
- `src/services/knowledgeMediaRepository.ts`
- `src/views/KnowledgeView.vue`
- `tests/knowledge-domain.test.mjs`
- `tests/knowledge-store-contract.test.mjs`

## 本地验证

```bash
npm ci
npm run typecheck
npm test
npm run test:legacy
npm run build
```

必须五项全部通过后再提交。

## 提交到 GitHub

```bash
git status
git add -A
git commit -m "feat: migrate knowledge module to Vue"
git push origin main
```

推送后检查 GitHub Actions 的 `Verify and deploy` 工作流为成功，再检查 Pages 上的 `/knowledge`。不要在 CI 失败时合并/发布；将失败日志和具体文件行号一起检查。

## 数据与兼容说明

- 不改变 Workspace Schema V5，不新增 Supabase 表。
- 使用现有私有 `knowledge-media` Bucket 和现有本地 IndexedDB 媒体库。
- 每个文件最大 50 MiB；保存的富文本只包含稳定媒体引用，不把新文件编码成 Base64 写入工作区。
- 旧版 ZIP 备份/恢复、历史媒体整理与 Storage 清理入口继续保留在 V21.2.10 完整工作台。
