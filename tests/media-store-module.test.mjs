import assert from 'node:assert/strict';
import test from 'node:test';
import mediaStore from '../src/infrastructure/media/mediaStore.mjs';

test('first-party media store preserves the existing IndexedDB contract', () => {
  assert.equal(mediaStore.DB_NAME, 'zhixing-workspace-media');
  assert.equal(mediaStore.MAX_FILE_BYTES, 50 * 1024 * 1024);
  assert.equal(mediaStore.REF_PREFIX, 'indexeddb-media://');
  assert.equal(typeof mediaStore.putManyDeduplicated, 'function');
  assert.equal(typeof mediaStore.getMany, 'function');
  assert.equal(typeof mediaStore.deleteManyIf, 'function');
});

test('first-party media store validates stable local media references', () => {
  const valid = 'indexeddb-media://123e4567-e89b-42d3-a456-426614174000';
  assert.equal(mediaStore.isReference(valid), true);
  assert.equal(mediaStore.parseReference(valid), '123e4567-e89b-42d3-a456-426614174000');
  assert.equal(mediaStore.isReference('indexeddb-media://not-a-uuid'), false);
  assert.equal(mediaStore.parseReference('https://example.com/file.png'), null);
});
