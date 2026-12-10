import test from 'node:test';
import assert from 'node:assert/strict';
import {
  defaultWorkspace,
  normalizeWorkspace,
  parseWorkspaceBackup,
  workspaceFingerprint,
  collectWorkspaceMediaReferences,
  WORKSPACE_SCHEMA_VERSION,
} from '../src/domain/workspace/workspace-normalizer.mjs';

test('schema v5 default workspace validates and preserves built-in ledger categories', () => {
  const state = defaultWorkspace();
  assert.equal(state.version, WORKSPACE_SCHEMA_VERSION);
  assert.equal(state.version, 5);
  assert.ok(state.ledgerCategories.some((item) => item.name === '餐饮' && item.type === 'expense'));
  assert.deepEqual(normalizeWorkspace(state), state);
});

test('normalizer canonicalizes legacy domain while preserving cent-based amounts and historical snapshots', () => {
  const state = defaultWorkspace();
  state.profileName = '知行用户';
  state.records = [{ id: 'r1', title: '记录', date: '2026-12-10', minutes: 40, domain: 'invalid', category: '项目', content: '正文', next: '下一步' }];
  state.ledgerPeople = [{ id: 'p1', name: '本人' }];
  const builtinCategory = state.ledgerCategories.find((item) => item.name === '餐饮');
  state.ledgerItems = [{ id: 'i1', name: '事项', type: 'expense', categoryId: builtinCategory.id, categoryName: builtinCategory.name }];
  state.ledgerTransactions = [{
    id: 't1', date: '2026-12-10', type: 'expense', amountCents: 12345,
    personId: 'p1', personName: '历史姓名', itemId: 'i1', itemName: '历史事项',
    categoryId: builtinCategory.id, categoryName: '历史分类', note: '备注',
  }];
  const normalized = normalizeWorkspace(state);
  assert.equal(normalized.records[0].domain, '学习');
  assert.equal(normalized.ledgerTransactions[0].amountCents, 12345);
  assert.equal(normalized.ledgerTransactions[0].personName, '历史姓名');
  assert.equal(normalized.ledgerTransactions[0].itemName, '历史事项');
  assert.equal(normalized.ledgerTransactions[0].categoryName, '历史分类');
});

test('strict schema validation rejects malformed business data instead of silently defaulting it', () => {
  const state = defaultWorkspace();
  state.records = [{ id: '', title: '', date: 'bad-date', minutes: -5, domain: '工作' }];
  assert.throws(() => normalizeWorkspace(state), /工作区校验失败/);
});

test('JSON backup accepts the old workspace envelope and validates content', () => {
  const state = defaultWorkspace();
  state.profileName = '备份用户';
  const restored = parseWorkspaceBackup(JSON.stringify({ app: 'zhixing-workspace', version: 5, state }));
  assert.equal(restored.profileName, '备份用户');
  assert.equal(restored.version, 5);
});

test('fingerprint is stable for object key order and changes when business data changes', () => {
  const one = { b: 2, a: { y: 3, x: 1 } };
  const two = { a: { x: 1, y: 3 }, b: 2 };
  assert.equal(workspaceFingerprint(one), workspaceFingerprint(two));
  assert.notEqual(workspaceFingerprint(one), workspaceFingerprint({ ...two, b: 4 }));
});

test('media reference discovery only collects supported internal media protocols', () => {
  const refs = collectWorkspaceMediaReferences({ notes: [{ content: '<img src="indexeddb-media://abc"><a href="supabase-storage://xyz">x</a><img src="https://example.com/a.png"><a href="data:application/pdf;base64,AA==">f</a>' }] });
  assert.deepEqual(refs.sort(), ['data:application/pdf;base64,AA==', 'indexeddb-media://abc', 'supabase-storage://xyz']);
});
