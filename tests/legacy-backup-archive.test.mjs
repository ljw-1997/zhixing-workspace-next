import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

async function loadLegacyArchive() {
  const source = await readFile(new URL('../public/legacy/backup-archive.js', import.meta.url), 'utf8');
  const sandbox = {
    module: { exports: {} },
    exports: {},
    Blob,
    TextEncoder,
    TextDecoder,
    URL,
    Uint8Array,
    ArrayBuffer,
    DataView,
    Map,
    Set,
    Promise,
    console,
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(source, sandbox, { filename: 'public/legacy/backup-archive.js' });
  return sandbox.module.exports;
}

test('legacy ZIP32 writer and reader round-trip a manifest and binary media blob', async () => {
  const archive = await loadLegacyArchive();
  const original = new Blob(['binary-media-data'], { type: 'application/pdf' });
  const zip = await archive.createZip([
    { name: 'manifest.json', data: JSON.stringify({ format: 'zhixing-workspace-full-backup' }) },
    { name: 'media/000001.pdf', data: original },
  ]);
  assert.equal(zip.type, 'application/zip');
  const files = await archive.readZip(zip);
  assert.equal(files.size, 2);
  assert.equal(await files.get('manifest.json').text(), '{"format":"zhixing-workspace-full-backup"}');
  assert.equal(await files.get('media/000001.pdf').text(), 'binary-media-data');
});

test('legacy ZIP32 reader verifies CRC32 before returning an archive entry', async () => {
  const archive = await loadLegacyArchive();
  const zip = await archive.createZip([{ name: 'media/000001.bin', data: new Blob(['verified bytes']) }]);
  const bytes = new Uint8Array(await zip.arrayBuffer());
  const needle = new TextEncoder().encode('verified bytes');
  let offset = -1;
  outer: for (let start = 0; start <= bytes.length - needle.length; start += 1) {
    for (let index = 0; index < needle.length; index += 1) if (bytes[start + index] !== needle[index]) continue outer;
    offset = start; break;
  }
  assert.notEqual(offset, -1);
  bytes[offset] ^= 1;
  await assert.rejects(() => archive.readZip(new Blob([bytes])), /校验失败/);
});

test('legacy ZIP32 writer refuses path traversal names', async () => {
  const archive = await loadLegacyArchive();
  await assert.rejects(() => archive.createZip([{ name: 'media/../escape.bin', data: new Blob(['x']) }]), /不安全的文件路径/);
});
