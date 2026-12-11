import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const store = fs.readFileSync(new URL('../src/stores/workspace.ts', import.meta.url), 'utf8');
const records = fs.readFileSync(new URL('../src/views/RecordsView.vue', import.meta.url), 'utf8');
const resources = fs.readFileSync(new URL('../src/views/ResourcesView.vue', import.meta.url), 'utf8');
const knowledge = fs.readFileSync(new URL('../src/views/KnowledgeView.vue', import.meta.url), 'utf8');

test('immediate finalization is blocked during active mutations, legacy changes, and recovery protection', () => {
  assert.match(store, /function assertUndoFinalizationSafe\(\)[\s\S]*?loading\.value \|\| legacyUpdateAvailable\.value \|\| recoveryRequired\.value/);
  assert.match(store, /function finalizeRecordDeletion\(id: string\): boolean[\s\S]*?assertUndoFinalizationSafe\(\)/);
  assert.match(store, /function finalizeResourceDeletion\(id: string\): boolean[\s\S]*?assertUndoFinalizationSafe\(\)/);
  assert.match(store, /function finalizeKnowledgeNoteDeletion\(id: string\): boolean[\s\S]*?assertUndoFinalizationSafe\(\)/);
});

test('record and resource finalization removes only a live undo snapshot for an entity that remains deleted', () => {
  assert.match(store, /function finalizeRecordDeletion\(id: string\): boolean[\s\S]*?entry\.expiresAt <= Date\.now\(\)[\s\S]*?workspace\.value\.records\.some\([\s\S]*?removeUndoEntry\(id\)/);
  assert.match(store, /function finalizeResourceDeletion\(id: string\): boolean[\s\S]*?entry\.expiresAt <= Date\.now\(\)[\s\S]*?workspace\.value\.resources\.some\([\s\S]*?removeResourceUndoEntry\(id\)/);
});

test('knowledge finalization routes media through the guarded reclamation queue rather than deleting Storage objects directly', () => {
  assert.match(store, /function finalizeKnowledgeNoteDeletion\(id: string\): boolean[\s\S]*?expireKnowledgeUndoEntry\(id\)[\s\S]*?workspace\.value\.notes\.some\([\s\S]*?removeKnowledgeUndoEntry\(id\)[\s\S]*?queueRemovedNoteMedia\(entry\.note\.content\)/);
  assert.match(store, /function queueRemovedNoteMedia\(content: string\)[\s\S]*?enqueueRemovedKnowledgeMediaReferences\(references\)[\s\S]*?scheduleLocalMediaReclamation/);
});

test('all three Vue business modules expose an explicit confirmation before ending the undo window', () => {
  assert.match(records, /async function finalizeDelete\(\)[\s\S]*?window\.confirm\([\s\S]*?store\.finalizeRecordDeletion\(target\.id\)/);
  assert.match(resources, /async function finalizeDelete\(\)[\s\S]*?window\.confirm\([\s\S]*?store\.finalizeResourceDeletion\(entry\.id\)/);
  assert.match(knowledge, /async function finalizeDelete\(\)[\s\S]*?window\.confirm\([\s\S]*?store\.finalizeKnowledgeNoteDeletion\(entry\.id\)/);
  assert.match(records, /records-undo-finalize[\s\S]*?立即永久删除/);
  assert.match(resources, /立即永久删除<\/button>/);
  assert.match(knowledge, /立即永久删除<\/button>/);
});

test('the Pinia store publicly exposes all three finalization operations', () => {
  assert.match(store, /deleteRecord, undoDeleteRecord, finalizeRecordDeletion/);
  assert.match(store, /deleteResource, undoDeleteResource, finalizeResourceDeletion/);
  assert.match(store, /deleteKnowledgeNote, undoDeleteKnowledgeNote, finalizeKnowledgeNoteDeletion/);
});
