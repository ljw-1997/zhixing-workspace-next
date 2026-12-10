import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_WORKSPACE_MEDIA_CONCURRENCY,
  getWorkspaceMediaDataMime,
  normalizeLegacyWorkspaceMediaMime,
  parseWorkspaceMediaDataUrl,
  runBoundedConcurrent,
} from '../src/domain/media/workspace-media-sync-utils.mjs';

test('legacy ZIP MIME aliases normalize to the canonical application/zip type', () => {
  assert.equal(normalizeLegacyWorkspaceMediaMime('application/x-zip-compressed'), 'application/zip');
  assert.equal(normalizeLegacyWorkspaceMediaMime('application/x-zip'), 'application/zip');
  assert.equal(normalizeLegacyWorkspaceMediaMime('multipart/x-zip'), 'application/zip');
  assert.equal(normalizeLegacyWorkspaceMediaMime('image/jpeg'), 'image/jpeg');
});

test('data URL MIME can be inspected before its payload is decoded', () => {
  const source = 'data:application/x-zip-compressed;base64,' + Buffer.from('hello').toString('base64');
  assert.equal(getWorkspaceMediaDataMime(source), 'application/zip');
});

test('data URL parser decodes the expected bytes and enforces the existing size limit', async () => {
  const source = 'data:text/plain;base64,' + Buffer.from('workspace media').toString('base64');
  const parsed = parseWorkspaceMediaDataUrl(source);
  assert.equal(parsed.mime, 'text/plain');
  assert.equal(await parsed.blob.text(), 'workspace media');
  assert.throws(() => parseWorkspaceMediaDataUrl(source, 2), /50 MiB/);
  assert.throws(() => parseWorkspaceMediaDataUrl('data:text/plain,not-base64'), /Base64/);
});

test('workspace media transfer concurrency is explicitly capped at two workers', async () => {
  assert.equal(MAX_WORKSPACE_MEDIA_CONCURRENCY, 2);
  let active = 0;
  let peak = 0;
  const result = await runBoundedConcurrent([1, 2, 3, 4, 5], async (value) => {
    active += 1;
    peak = Math.max(peak, active);
    await new Promise((resolve) => setTimeout(resolve, 2));
    active -= 1;
    return value * 2;
  });
  assert.deepEqual(result, [2, 4, 6, 8, 10]);
  assert.equal(peak, 2);
});

test('a worker failure stops claiming new work but waits for already-started workers', async () => {
  const started = [];
  await assert.rejects(() => runBoundedConcurrent([1, 2, 3, 4], async (value) => {
    started.push(value);
    await new Promise((resolve) => setTimeout(resolve, value === 1 ? 1 : 5));
    if (value === 1) throw new Error('upload failed');
    return value;
  }), /upload failed/);
  assert.deepEqual(started.sort(), [1, 2]);
});
