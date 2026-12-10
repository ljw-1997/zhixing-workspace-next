import test from 'node:test';
import assert from 'node:assert/strict';
import {
  collectWorkspaceBackupMediaReferences,
  validateFullBackupManifest,
  rewriteWorkspaceBackupMediaReferences,
  safeBackupFileName,
  MAX_BACKUP_MEDIA_BYTES,
} from '../src/domain/backup/workspace-backup-utils.mjs';

const localRef = 'indexeddb-media://550e8400-e29b-41d4-a716-446655440000';
const cloudRef = 'supabase-storage://knowledge-media/550e8400-e29b-41d4-a716-446655440000/manual.pdf';
const dataRef = 'data:image/png;base64,AA==';

function makeWorkspace(content) {
  return {
    version: 5,
    profileName: '朋友',
    records: [], resources: [], notes: [{ id: 'note-1', title: '测试', category: '资料', content }],
    resourceFilter: '全部', ledgerPeople: [], ledgerCategories: [], ledgerItems: [], ledgerTransactions: [],
  };
}

function manifestFor(reference, archivePath = 'media/000001.pdf', size = 4) {
  return {
    app: 'zhixing-workspace',
    format: 'zhixing-workspace-full-backup',
    formatVersion: 1,
    workspaceVersion: 5,
    exporterVersion: '21.2.10',
    createdAt: '2026-12-10T00:00:00.000Z',
    state: makeWorkspace(`<a class="rich-attachment" download="manual.pdf" href="${reference}">manual.pdf</a>`),
    media: [{ reference, archivePath, name: 'manual.pdf', type: 'application/pdf', size }],
  };
}

test('collects only stable embedded image/attachment references and ignores external images', () => {
  const state = makeWorkspace([
    `<img src="${localRef}" alt="本地图片">`,
    `<img src="https://images.example.test/remote.png" alt="外链">`,
    `<a class="rich-attachment" download="manual.pdf" href="${cloudRef}">manual.pdf</a>`,
    `<a class="rich-attachment" download="old.png" href="${dataRef}">old.png</a>`,
    '<a href="https://example.com">普通链接</a>',
  ].join(''));
  assert.deepEqual(collectWorkspaceBackupMediaReferences(state), [localRef, cloudRef, dataRef]);
});

test('rejects unstable or malformed embedded media URIs', () => {
  const state = makeWorkspace('<img src="blob:https://example.test/temporary-id">');
  assert.throws(() => collectWorkspaceBackupMediaReferences(state), /无效或不稳定/);
  const bad = makeWorkspace('<img src="indexeddb-media://not-a-uuid">');
  assert.throws(() => collectWorkspaceBackupMediaReferences(bad), /无效或不稳定/);
});

test('validates a V21.2.10-compatible strict manifest and media file size', () => {
  const manifest = manifestFor(localRef, 'media/000001.pdf', 4);
  const files = new Map([
    ['manifest.json', new Blob(['{}'])],
    ['media/000001.pdf', new Blob(['test'], { type: 'application/pdf' })],
  ]);
  const result = validateFullBackupManifest(manifest, files, [localRef]);
  assert.equal(result.restoreCount, 1);
  assert.equal(result.totalBytes, 4);
  assert.equal(result.skippedUnreferencedCount, 0);
});

test('rejects a manifest whose workspace references a missing attachment', () => {
  const manifest = manifestFor(localRef);
  manifest.media = [];
  const files = new Map([
    ['manifest.json', new Blob(['{}'])],
  ]);
  assert.throws(() => validateFullBackupManifest(manifest, files, [localRef]), /清单缺少/);
});

test('rejects ZIP path traversal and unexpected archive files', () => {
  const manifest = manifestFor(localRef, 'media/../../evil.pdf', 4);
  const files = new Map([
    ['manifest.json', new Blob(['{}'])],
    ['media/../../evil.pdf', new Blob(['test'])],
  ]);
  assert.throws(() => validateFullBackupManifest(manifest, files, [localRef]), /不安全|media\//);

  const safeManifest = manifestFor(localRef);
  const withExtra = new Map([
    ['manifest.json', new Blob(['{}'])],
    ['media/000001.pdf', new Blob(['test'])],
    ['extra.txt', new Blob(['unexpected'])],
  ]);
  assert.throws(() => validateFullBackupManifest(safeManifest, withExtra, [localRef]), /额外文件/);
});

test('rejects duplicate references and size mismatches', () => {
  const manifest = manifestFor(localRef);
  manifest.media.push({ ...manifest.media[0], archivePath: 'media/000002.pdf' });
  const files = new Map([
    ['manifest.json', new Blob(['{}'])],
    ['media/000001.pdf', new Blob(['test'])],
    ['media/000002.pdf', new Blob(['test'])],
  ]);
  assert.throws(() => validateFullBackupManifest(manifest, files, [localRef]), /重复媒体引用/);

  const sizeManifest = manifestFor(localRef, 'media/000001.pdf', 5);
  assert.throws(() => validateFullBackupManifest(sizeManifest, files, [localRef]), /大小与清单不一致/);
});

test('keeps lenient legacy manifests readable but skips unreferenced legacy files', () => {
  const manifest = manifestFor(localRef);
  delete manifest.exporterVersion;
  manifest.media.push({
    reference: 'indexeddb-media://550e8400-e29b-41d4-a716-446655440001',
    archivePath: 'media/000002.bin', name: 'old-orphan.bin', type: 'application/octet-stream', size: 3,
  });
  const files = new Map([
    ['manifest.json', new Blob(['{}'])],
    ['media/000001.pdf', new Blob(['test'])],
    ['media/000002.bin', new Blob(['old'])],
  ]);
  const result = validateFullBackupManifest(manifest, files, [localRef]);
  assert.equal(result.restoreCount, 1);
  assert.equal(result.skippedUnreferencedCount, 1);
  assert.equal(result.entries[1].restore, false);
});

test('skips legacy false-positive references from ordinary workspace fields', () => {
  const manifest = manifestFor(localRef);
  delete manifest.exporterVersion;
  manifest.media.push({
    reference: 'https://example.test/ordinary-resource-link',
    archivePath: 'media/000002.bin', name: 'legacy-link.bin', type: 'application/octet-stream', size: 3,
  });
  const files = new Map([
    ['manifest.json', new Blob(['{}'])],
    ['media/000001.pdf', new Blob(['test'])],
    ['media/000002.bin', new Blob(['old'])],
  ]);
  const result = validateFullBackupManifest(manifest, files, [localRef]);
  assert.equal(result.restoreCount, 1);
  assert.equal(result.skippedUnreferencedCount, 1);
  assert.equal(result.entries[1].restore, false);

  manifest.exporterVersion = '21.2.10';
  assert.throws(() => validateFullBackupManifest(manifest, files, [localRef]), /不支持的媒体引用协议/);
});

test('rewrites only reference strings and leaves the input workspace immutable', () => {
  const original = makeWorkspace(`<p>保持格式</p><img src="${localRef}" data-media-ref="${localRef}"><a class="rich-attachment" download="manual.pdf" href="${cloudRef}">${cloudRef}</a>`);
  const nextLocal = 'indexeddb-media://550e8400-e29b-41d4-a716-446655440001';
  const nextCloud = 'supabase-storage://knowledge-media/550e8400-e29b-41d4-a716-446655440001/abc.pdf';
  const rewritten = rewriteWorkspaceBackupMediaReferences(original, new Map([[localRef, nextLocal], [cloudRef, nextCloud]]));
  assert.equal(original.notes[0].content.includes(localRef), true);
  assert.equal(rewritten.notes[0].content.includes(localRef), false);
  assert.equal(rewritten.notes[0].content.includes(nextLocal), true);
  assert.equal(rewritten.notes[0].content.includes(nextCloud), true);
  assert.equal(rewritten.notes[0].content.startsWith('<p>保持格式</p>'), true);
});

test('sanitizes restored download names and exposes the 50 MiB single-file limit', () => {
  assert.equal(safeBackupFileName('../private/manual.pdf'), '.._private_manual.pdf');
  assert.equal(safeBackupFileName(''), 'attachment.bin');
  assert.equal(MAX_BACKUP_MEDIA_BYTES, 50 * 1024 * 1024);
});
