import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');

test('Knowledge editor supports the legacy transparent/no-highlight option', async () => {
  const editor = await read('../src/components/knowledge/KnowledgeEditor.vue');
  assert.match(editor, /value !== 'transparent'/);
  assert.match(editor, /<select aria-label="文本高亮"/);
  assert.match(editor, /<option value="transparent">无底色<\/option>/);
  assert.match(editor, /unsetHighlight\(\)/);
});

test('Vue backup guidance points to the migrated ZIP archive flow, not the legacy UI', async () => {
  const settings = await read('../src/views/SettingsView.vue');
  assert.match(settings, /本页“导出完整 ZIP 备份”/);
  assert.match(settings, /本页“导入完整 ZIP”/);
  assert.doesNotMatch(settings, /旧版完整 ZIP 备份功能/);
  assert.doesNotMatch(settings, /旧版完整 ZIP 备份\/恢复流程/);
});

test('legacy migration guidance confirms local media binaries remain in the shared IndexedDB database', async () => {
  const settings = await read('../src/views/SettingsView.vue');
  assert.match(settings, /共享 IndexedDB 媒体库/);
  assert.doesNotMatch(settings, /旧版媒体附件仍由兼容工作台负责管理/);
});

test('reset copy distinguishes local timed reclamation from manual cloud cleanup', async () => {
  const settings = await read('../src/views/SettingsView.vue');
  assert.match(settings, /60 秒宽限和完整引用核验后安全回收/);
  assert.match(settings, /云端孤儿对象仍需人工确认后清理/);
});
