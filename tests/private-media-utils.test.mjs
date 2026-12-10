import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_PRIVATE_MEDIA_BYTES,
  areMediaBlobsEqual,
  assertPrivateMediaBlob,
  buildPrivateMediaObjectPath,
  createPrivateMediaReference,
  getPrivateMediaExtension,
  getStableLocalMediaId,
  isMediaUuid,
  normalizePrivateMediaMime,
  isSupportedPrivateMediaMime,
  parsePrivateMediaReference,
} from '../src/domain/media/private-media-utils.mjs';

const OWNER = '3b241101-e2bb-4255-8caf-4136c566a962';
const MEDIA = '4b241101-e2bb-4255-8caf-4136c566a963';

test('media UUID and reference parsing is strict and owner scoped', () => {
  assert.equal(isMediaUuid(OWNER), true);
  assert.equal(isMediaUuid('not-a-uuid'), false);
  assert.deepEqual(parsePrivateMediaReference('supabase-storage://knowledge-media/' + OWNER + '/photo.png'), {
    ownerId: OWNER,
    objectName: 'photo.png',
    path: OWNER + '/photo.png',
    reference: 'supabase-storage://knowledge-media/' + OWNER + '/photo.png',
  });
  for (const value of [
    'supabase-storage://knowledge-media/' + OWNER + '/../photo.png',
    'supabase-storage://knowledge-media/' + OWNER + '/folder/photo.png',
    'supabase-storage://other-bucket/' + OWNER + '/photo.png',
    'supabase-storage://knowledge-media/not-a-uuid/photo.png',
  ]) assert.equal(parsePrivateMediaReference(value), null);
});

test('local media identifiers map deterministically to owner-scoped Storage paths', () => {
  assert.equal(getStableLocalMediaId('indexeddb-media://' + MEDIA), MEDIA);
  assert.equal(getStableLocalMediaId('indexeddb-media://bad-id'), null);
  assert.equal(buildPrivateMediaObjectPath(OWNER, MEDIA, 'image/png', 'cover.png'), OWNER + '/' + MEDIA + '.png');
  assert.equal(buildPrivateMediaObjectPath(OWNER, MEDIA, 'application/pdf', 'notes.pdf'), OWNER + '/' + MEDIA + '.pdf');
  assert.equal(createPrivateMediaReference(OWNER, MEDIA + '.png'), 'supabase-storage://knowledge-media/' + OWNER + '/' + MEDIA + '.png');
  assert.throws(() => buildPrivateMediaObjectPath('../' + OWNER, MEDIA, 'image/png'), /UUID/);
  assert.throws(() => createPrivateMediaReference(OWNER, '../escape'), /安全/);
});

test('MIME and extension normalization do not accept executable SVG images', () => {
  assert.equal(normalizePrivateMediaMime('IMAGE/PNG; charset=binary'), 'image/png');
  assert.equal(getPrivateMediaExtension('image/jpeg', 'photo.jpeg'), 'jpg');
  assert.equal(getPrivateMediaExtension('application/x-zip-compressed', 'archive.zip'), 'zip');
  assert.equal(getPrivateMediaExtension('application/octet-stream', 'report.bin'), 'bin');
  assert.throws(() => normalizePrivateMediaMime('not-a-mime'), /MIME/);
  assert.throws(() => normalizePrivateMediaMime('image/png\u0000'), /MIME/);
  assert.equal(isSupportedPrivateMediaMime('image/svg+xml'), false);
  assert.equal(isSupportedPrivateMediaMime('text/html'), false);
  assert.equal(isSupportedPrivateMediaMime('application/pdf'), true);
  assert.equal(isSupportedPrivateMediaMime('application/octet-stream'), true);
  assert.equal(getPrivateMediaExtension('application/octet-stream', 'report.pdf'), 'bin');
});

test('single-object size validation enforces the existing 50 MiB Storage cap', () => {
  assert.equal(MAX_PRIVATE_MEDIA_BYTES, 50 * 1024 * 1024);
  assert.throws(() => assertPrivateMediaBlob(new Blob(['']), MAX_PRIVATE_MEDIA_BYTES), /空附件/);
  assert.equal(assertPrivateMediaBlob(new Blob(['abc'])).size, 3);
});

test('chunked byte comparison reuses only exact binary matches', async () => {
  const sameA = new Blob(['a'.repeat(4000) + 'tail']);
  const sameB = new Blob(['a'.repeat(4000) + 'tail']);
  const different = new Blob(['a'.repeat(4000) + 'TAIL']);
  assert.equal(await areMediaBlobsEqual(sameA, sameB, 257), true);
  assert.equal(await areMediaBlobsEqual(sameA, different, 257), false);
  assert.equal(await areMediaBlobsEqual(sameA, new Blob(['different size'])), false);
});
