import assert from 'node:assert/strict';
import test from 'node:test';
import backupArchive from '../src/domain/backup/backupArchive.mjs';

test('native ZIP32 writer and reader round-trip manifest and binary media', async () => {
  const original = new Blob(['binary-media-data'], { type: 'application/pdf' });
  const zip = await backupArchive.createZip([
    { name: 'manifest.json', data: JSON.stringify({ format: 'zhixing-workspace-full-backup' }) },
    { name: 'media/000001.pdf', data: original },
  ]);
  assert.equal(zip.type, 'application/zip');
  const files = await backupArchive.readZip(zip);
  assert.equal(files.size, 2);
  assert.equal(await files.get('manifest.json').text(), '{"format":"zhixing-workspace-full-backup"}');
  assert.equal(await files.get('media/000001.pdf').text(), 'binary-media-data');
});

test('native ZIP32 reader verifies CRC32 before returning entry content', async () => {
  const zip = await backupArchive.createZip([{ name: 'media/000001.bin', data: new Blob(['verified bytes']) }]);
  const bytes = new Uint8Array(await zip.arrayBuffer());
  const needle = new TextEncoder().encode('verified bytes');
  let offset = -1;
  outer: for (let start = 0; start <= bytes.length - needle.length; start += 1) {
    for (let index = 0; index < needle.length; index += 1) if (bytes[start + index] !== needle[index]) continue outer;
    offset = start; break;
  }
  assert.notEqual(offset, -1);
  bytes[offset] ^= 1;
  await assert.rejects(() => backupArchive.readZip(new Blob([bytes])), /校验失败/);
});

test('native ZIP32 writer rejects path traversal names', async () => {
  await assert.rejects(
    () => backupArchive.createZip([{ name: 'media/../escape.bin', data: new Blob(['x']) }]),
    /不安全的文件路径/,
  );
});

test('native ZIP32 archive preserves format limits and path normalization', () => {
  assert.equal(backupArchive.MAX_ARCHIVE_BYTES, 512 * 1024 * 1024);
  assert.equal(backupArchive.safePath('media\\folder\\file.pdf'), 'media/folder/file.pdf');
  assert.throws(() => backupArchive.safePath('/root/file.pdf'), /不安全的文件路径/);
});
