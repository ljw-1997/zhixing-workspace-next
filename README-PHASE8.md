# Phase 8 overlay notes

新增：
- `src/domain/media/cloud-media-utils.mjs` / `.d.mts`
- `src/services/cloudMediaRepository.ts`
- `src/services/mediaReferenceSafety.ts`
- `src/components/settings/CloudMediaInventory.vue`
- `tests/cloud-media-utils.test.mjs`
- `tests/cloud-media-service-contract.test.mjs`
- `docs/PHASE8-MEDIA-LIFECYCLE.md`

应用 `phase8-update.patch` 后，现有本地媒体盘点会保护 Dexie 恢复快照，`knowledgeMediaRepository` 在释放新建的临时媒体前会额外检查恢复快照、远端工作区、旧版撤销记录和活动编辑器草稿，Settings 页显示云端只读盘点。

兼容目标：Supabase JS 2.120.0，项目既有私有 Bucket `knowledge-media` 与用户目录 RLS。没有数据库 migration，没有对象删除逻辑。
