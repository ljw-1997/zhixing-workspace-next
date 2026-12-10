import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const service = await readFile(new URL('../src/services/cloudMediaRepository.ts', import.meta.url), 'utf8');
const component = await readFile(new URL('../src/components/settings/CloudMediaInventory.vue', import.meta.url), 'utf8');
const safety = await readFile(new URL('../src/services/mediaReferenceSafety.ts', import.meta.url), 'utf8');
const mediaRepository = await readFile(new URL('../src/services/mediaRepository.ts', import.meta.url), 'utf8');

test('cloud inventory includes both local and remote workspace snapshots', () => {
  assert.match(service, /getWorkspaceRow\(\)/);
  assert.match(service, /fetchRemoteWorkspace\(\)/);
  assert.match(service, /listRecoverySnapshots\(\)/);
});

test('cloud inventory protects undo queues, editor drafts and cross-tab leases', () => {
  assert.match(service, /zhixing-workspace-next\.knowledge-delete-undo\.v1/);
  assert.match(service, /embedded-lab-delete-undo-v2/);
  assert.match(service, /embedded-lab-delete-undo-v1/);
  assert.match(service, /embedded-lab-media-lease-v1:/);
  assert.match(service, /data-rich-editor/);
  assert.match(service, /collectRichMediaReferenceCandidates/);
});

test('cloud inventory uses authenticated owner-scoped Storage listing with bounded pagination', () => {
  assert.match(service, /client\.auth\.getUser\(\)/);
  assert.match(service, /\.from\(BUCKET\)\.list\(/);
  assert.match(service, /CLOUD_MEDIA_PAGE_SIZE/);
  assert.match(service, /MAX_CLOUD_MEDIA_SCAN_OBJECTS/);
  assert.match(service, /MAX_CLOUD_MEDIA_SCAN_ENTRIES/);
  assert.match(service, /budget\.entries/);
  assert.match(service, /MAX_CLOUD_MEDIA_FOLDER_DEPTH/);
  assert.match(service, /buildOwnedStoragePath\(ownerId, folderPath, entry\.name\)/);
});

test('recovery snapshots and remote workspace are protected from premature media reclamation', () => {
  assert.match(safety, /listRecoverySnapshots\(\)/);
  assert.match(safety, /fetchRemoteWorkspace\(\)/);
  assert.match(safety, /embedded-lab-delete-undo-v2/);
  assert.match(safety, /embedded-lab-delete-undo-v1/);
  assert.match(safety, /data-rich-editor/);
  assert.match(safety, /格式异常的稳定附件引用/);
  assert.match(mediaRepository, /listRecoverySnapshots\(\)/);
  assert.match(mediaRepository, /本地恢复快照/);
});

test('read-only cloud inventory does not expose object mutation APIs', () => {
  assert.doesNotMatch(service, /\.remove\s*\(/);
  assert.doesNotMatch(service, /\.upload\s*\(/);
  assert.doesNotMatch(service, /\.update\s*\(/);
  assert.match(component, /不会上传、移动、删除或同步任何对象/);
  assert.doesNotMatch(component, /<(?:button|a)\\b[^>]*>[^<]*(?:删除|清理)/i);
  assert.doesNotMatch(component, /@click=\"[^\"]*(?:remove|delete|cleanup|clear)/i);
});

test('incomplete scans explicitly suppress unused-object classification', () => {
  assert.match(service, /const scanComplete = issues\.length === 0/);
  assert.match(service, /reviewAsUnusedObjects/);
  assert.match(component, /引用状态无法判定/);
});
