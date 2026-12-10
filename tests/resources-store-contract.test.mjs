import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const store = fs.readFileSync(new URL('../src/stores/workspace.ts', import.meta.url), 'utf8');
const page = fs.readFileSync(new URL('../src/views/ResourcesView.vue', import.meta.url), 'utf8');

test('resource create and update are committed through the atomic workspace mutation path', () => {
  assert.match(store, /async function createResource\([\s\S]*?return commitMutation\(/);
  assert.match(store, /async function updateResource\([\s\S]*?return commitMutation\(/);
  assert.match(store, /findDuplicateResource\(draft\.resources, clean\.url/);
  assert.match(store, /expectedResource && JSON\.stringify\(current\) !== JSON\.stringify\(expectedResource\)/);
});

test('resource delete keeps an indexed undo snapshot and restore checks for duplicate IDs', () => {
  assert.match(store, /async function deleteResource\([\s\S]*?resourceUndoItems\.value = \[\.\.\.resourceUndoItems\.value, entry\]/);
  assert.match(store, /async function undoDeleteResource\([\s\S]*?draft\.resources\.some\(\(resource\) => resource\.id === entry\.resource\.id\)/);
  assert.match(store, /findDuplicateResource\(draft\.resources, entry\.resource\.url\)/);
  assert.match(store, /restoreResourceUndoQueue\(\)/);
  assert.match(store, /clearResourceUndoQueue\(\)/);
});

test('resource page exposes full CRUD, query/category/tag filtering and safe external links', () => {
  assert.match(page, /store\.createResource\(clean\)/);
  assert.match(page, /store\.updateResource\(selectedId\.value, clean/);
  assert.match(page, /store\.deleteResource\(resource\.id\)/);
  assert.match(page, /store\.undoDeleteResource\(entry\.id\)/);
  assert.match(page, /v-model="filters\.query"/);
  assert.match(page, /aria-label="按分类筛选"/);
  assert.match(page, /aria-label="按标签筛选"/);
  assert.match(page, /rel="noopener noreferrer"/);
  assert.match(page, /!parsed\.username/);
  assert.match(page, /latestUndo && notice\.includes\('删除'\)/);
});
