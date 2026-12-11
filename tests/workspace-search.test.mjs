import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultWorkspace } from '../src/domain/workspace/workspace-normalizer.mjs';
import { searchWorkspace } from '../src/domain/search/workspace-search.mjs';

function workspaceFixture() {
  const workspace = defaultWorkspace();
  workspace.notes = [{
    id: 'note-1',
    title: '系统设计复盘',
    category: '工程',
    content: '<h2>Supabase</h2><p>Revision CAS 与 <strong>RLS</strong> 隔离。</p><script>stolen-secret</script>',
  }];
  workspace.resources = [{
    id: 'resource-1',
    title: 'PostgreSQL 文档',
    url: 'https://www.postgresql.org/docs/',
    category: '资料与教程',
    tag: 'database',
    desc: '数据库索引与事务隔离',
  }];
  workspace.records = [{
    id: 'record-1',
    title: '上线前检查',
    date: '2026-12-10',
    minutes: 30,
    domain: '工作',
    category: '发布',
    content: '检查数据库回滚流程',
    next: '补充浏览器验收',
  }];
  return workspace;
}

test('workspace search includes notes, resources, and daily records in legacy collection order', () => {
  const results = searchWorkspace(workspaceFixture(), '数据库');
  assert.deepEqual(results.map((item) => item.type), ['resource', 'record']);
  assert.equal(results[0].target.name, 'resources');
  assert.equal(results[1].target.name, 'records');
});

test('knowledge HTML is converted to plain text before matching and scripts are excluded', () => {
  const results = searchWorkspace(workspaceFixture(), 'revision');
  assert.equal(results.length, 1);
  assert.equal(results[0].type, 'note');
  assert.match(results[0].excerpt, /Revision CAS/);
  assert.doesNotMatch(results[0].excerpt, /stolen-secret/);
});

test('search is case-insensitive, trims input, and supports resource URL and tag fields', () => {
  const results = searchWorkspace(workspaceFixture(), '  POSTGRESQL  ');
  assert.deepEqual(results.map((item) => item.id), ['resource-1']);
  assert.equal(searchWorkspace(workspaceFixture(), 'DATABASE').length, 1);
});

test('empty queries, malformed workspaces, and zero result limits are safe', () => {
  assert.deepEqual(searchWorkspace(workspaceFixture(), '   '), []);
  assert.deepEqual(searchWorkspace(null, 'database'), []);
  assert.deepEqual(searchWorkspace(workspaceFixture(), 'database', 0), []);
});

test('result limits are bounded and input workspace is not mutated', () => {
  const workspace = workspaceFixture();
  workspace.records.push(...Array.from({ length: 100 }, (_, index) => ({
    id: `record-${index + 2}`,
    title: `Database review ${index}`,
    date: '2026-12-10',
    minutes: 0,
    domain: '学习',
    category: '测试',
    content: '',
    next: '',
  })));
  const before = JSON.stringify(workspace);
  const results = searchWorkspace(workspace, 'database', 500);
  assert.equal(results.length, 80);
  assert.equal(JSON.stringify(workspace), before);
});
