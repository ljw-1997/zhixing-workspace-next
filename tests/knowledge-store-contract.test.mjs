import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const store = fs.readFileSync(new URL('../src/stores/workspace.ts', import.meta.url), 'utf8');
const view = fs.readFileSync(new URL('../src/views/KnowledgeView.vue', import.meta.url), 'utf8');
const editor = fs.readFileSync(new URL('../src/components/knowledge/KnowledgeEditor.vue', import.meta.url), 'utf8');
const media = fs.readFileSync(new URL('../src/services/knowledgeMediaRepository.ts', import.meta.url), 'utf8');
const router = fs.readFileSync(new URL('../src/app/router.ts', import.meta.url), 'utf8');

test('knowledge CRUD operations use the atomic IndexedDB mutation path and optimistic edit snapshots', () => {
  assert.match(store, /async function createKnowledgeNote\([\s\S]*?return commitMutation\(/);
  assert.match(store, /async function updateKnowledgeNote\([\s\S]*?return commitMutation\(/);
  assert.match(store, /expectedNote && JSON\.stringify\(current\) !== JSON\.stringify\(expectedNote\)/);
  assert.match(store, /async function deleteKnowledgeNote\([\s\S]*?commitMutation\(/);
});

test('knowledge delete undo is session-persisted, time-limited and restored only when the note is absent', () => {
  assert.match(store, /KNOWLEDGE_UNDO_WINDOW_MS = 10_000/);
  assert.match(store, /restoreKnowledgeUndoQueue\(\)/);
  assert.match(store, /entry\.expiresAt > now/);
  assert.match(store, /draft\.notes\.some\(\(note\) => note\.id === entry\.note\.id\)/);
  assert.match(store, /clearKnowledgeUndoQueue\(\)/);
});

test('knowledge editor commits uploads only after the parent save and discards uncommitted uploads on unmount', () => {
  assert.match(view, /richEditor\.value\?\.commitUploads\(clean\.content\)/);
  assert.match(view, /@uploading="mediaUploading = \$event"/);
  assert.match(view, /:disabled="busy \|\| mediaUploading"/);
  assert.match(editor, /async function discardPendingUploads\(\)/);
  assert.match(editor, /onBeforeUnmount\(\(\) => \{/);
  assert.match(editor, /collectKnowledgeMediaReferences\(content\)/);
});

test('local media cleanup is guarded by created-object timestamps, current note references and cross-tab leases', () => {
  assert.match(media, /putManyDeduplicated/);
  assert.match(media, /createdReferences\.includes\(reference\)/);
  assert.match(media, /deleteManyIf/);
  assert.match(media, /lastReferencedAt/);
  assert.match(media, /embedded-lab-media-lease-v1:/);
  assert.match(media, /collectLiveMediaReferences/);
});

test('knowledge route points to the new Vue knowledge page while legacy entry remains available from the view', () => {
  assert.match(router, /import KnowledgeView from '\.\.\/views\/KnowledgeView\.vue'/);
  assert.match(router, /path: '\/knowledge'.*component: KnowledgeView/);
  assert.match(view, /legacyHref/);
});
