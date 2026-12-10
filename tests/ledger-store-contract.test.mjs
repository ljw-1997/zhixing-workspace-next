import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const store = fs.readFileSync(new URL('../src/stores/workspace.ts', import.meta.url), 'utf8');

test('ledger mutations are committed through the IndexedDB transaction boundary', () => {
  for (const name of ['createLedgerTransaction','updateLedgerTransaction','deleteLedgerTransaction','saveLedgerPerson','deleteLedgerPerson','saveLedgerItem','deleteLedgerItem','saveLedgerCategory','deleteLedgerCategory']) {
    assert.match(store, new RegExp(`async function ${name}\\(`), `${name} must exist`);
  }
  assert.match(store, /return commitMutation\(\(draft\)/);
});

test('editing a transaction checks the opening snapshot before replacing it', () => {
  assert.match(store, /JSON\.stringify\(current\) !== JSON\.stringify\(expectedTransaction\)/);
  assert.match(store, /重新打开最新交易再编辑/);
});

test('person rename preserves transaction personName historical snapshots', () => {
  const personSection = store.slice(store.indexOf('async function saveLedgerPerson'), store.indexOf('async function deleteLedgerPerson'));
  assert.match(personSection, /const next = \{ \.\.\.current, name \}/);
  assert.doesNotMatch(personSection, /ledgerTransactions\.forEach|ledgerTransactions\.map/);
});

test('a person with historical transactions cannot be deleted', () => {
  const section = store.slice(store.indexOf('async function deleteLedgerPerson'), store.indexOf('async function saveLedgerItem'));
  assert.match(section, /ledgerTransactions\.some\(\(entry\) => entry\.personId === id\)/);
  assert.match(section, /已有历史记录，不能删除/);
});

test('removing an item template does not delete transaction snapshots', () => {
  const section = store.slice(store.indexOf('async function deleteLedgerItem'), store.indexOf('async function saveLedgerCategory'));
  assert.match(section, /draft\.ledgerItems = draft\.ledgerItems\.filter/);
  assert.doesNotMatch(section, /ledgerTransactions\s*=/);
});

test('default categories cannot be edited or deleted', () => {
  const saveSection = store.slice(store.indexOf('async function saveLedgerCategory'), store.indexOf('async function deleteLedgerCategory'));
  const deleteSection = store.slice(store.indexOf('async function deleteLedgerCategory'), store.indexOf('  return {\n    workspace'));
  assert.match(saveSection, /if \(current\.builtin\) throw new Error\('默认类别不能编辑/);
  assert.match(deleteSection, /if \(category\.builtin\) throw new Error\('默认类别不能删除/);
});

test('used categories cannot change accounting direction or be removed', () => {
  const section = store.slice(store.indexOf('async function saveLedgerCategory'), store.indexOf('  return {\n    workspace'));
  assert.match(section, /current\.type !== clean\.type/);
  assert.match(section, /ledgerTransactions\.some\(\(entry\) => entry\.categoryId === id\)/);
  assert.match(section, /ledgerItems\.some\(\(entry\) => entry\.categoryId === id\)/);
});
