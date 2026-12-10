import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_RESOURCE_CATEGORIES,
  buildResourceViewModel,
  findDuplicateResource,
  normalizeResourceInput,
  normalizeResourceUrl,
} from '../src/domain/resources/resource-utils.mjs';

const sample = (overrides = {}) => ({
  id: 'resource-1',
  title: 'Supabase 文档',
  url: 'https://supabase.com/docs',
  category: '官方文档',
  tag: '开发',
  desc: '数据库、认证与存储参考。',
  createdAt: '2026-12-01T09:30:00.000Z',
  ...overrides,
});

test('resource input trims text and normalizes a valid HTTP(S) URL', () => {
  const result = normalizeResourceInput({
    title: '  项目文档  ',
    url: ' HTTPS://Example.COM:443/docs ',
    category: ' 工作工具 ',
    tag: ' 开发 ',
    desc: '  使用说明  ',
  });
  assert.deepEqual(result, {
    title: '项目文档',
    url: 'https://example.com/docs',
    category: '工作工具',
    tag: '开发',
    desc: '使用说明',
  });
});

test('resource name is required and length-limited', () => {
  assert.throws(() => normalizeResourceInput({ title: '  ', url: 'https://example.com' }), /资源名称/);
  assert.throws(() => normalizeResourceInput({ title: 'x'.repeat(141), url: 'https://example.com' }), /不能超过/);
});

test('resource URL must be absolute HTTP or HTTPS and must not contain credentials', () => {
  for (const url of ['', 'example.com', 'javascript:alert(1)', 'data:text/plain,x', 'ftp://example.com', 'https://user:pass@example.com']) {
    assert.throws(() => normalizeResourceUrl(url));
  }
  assert.equal(normalizeResourceUrl('http://example.com'), 'http://example.com/');
});

test('resource category, tag and description have explicit length limits', () => {
  assert.throws(() => normalizeResourceInput({ title: 'x', url: 'https://example.com', category: 'c'.repeat(81) }), /分类/);
  assert.throws(() => normalizeResourceInput({ title: 'x', url: 'https://example.com', tag: 't'.repeat(51) }), /标签/);
  assert.throws(() => normalizeResourceInput({ title: 'x', url: 'https://example.com', desc: 'd'.repeat(4001) }), /说明/);
});

test('duplicate comparison canonicalizes scheme and host but preserves case-sensitive paths', () => {
  const resources = [sample()];
  assert.equal(findDuplicateResource(resources, 'HTTPS://SUPABASE.COM:443/docs')?.id, 'resource-1');
  assert.equal(findDuplicateResource(resources, 'https://supabase.com/DOCS'), null);
  assert.equal(findDuplicateResource(resources, 'https://supabase.com/docs', 'resource-1'), null);
});

test('resource categories and tags are derived from live records and keep legacy categories', () => {
  const model = buildResourceViewModel({ resources: [
    sample(),
    sample({ id: 'resource-2', title: '旧工具', category: '工具与调试', tag: '效率' }),
  ] });
  assert.deepEqual(model.categories.slice(0, DEFAULT_RESOURCE_CATEGORIES.length), [...DEFAULT_RESOURCE_CATEGORIES]);
  assert.ok(model.categories.includes('工具与调试'));
  assert.deepEqual(model.tags, ['开发', '效率']);
  assert.equal(model.total, 2);
  assert.equal(model.categoryCount, 2);
});

test('resource filters combine category, tag and full-text search', () => {
  const workspace = { resources: [
    sample(),
    sample({ id: 'resource-2', title: 'Vite 指南', url: 'https://vite.dev/guide', category: '工作工具', tag: '前端', desc: '构建工具' }),
    sample({ id: 'resource-3', title: 'Supabase 安全', tag: '安全', desc: 'RLS 与策略' }),
  ] };
  const model = buildResourceViewModel(workspace, { category: '官方文档', tag: '安全', query: 'rls' });
  assert.deepEqual(model.rows.map((item) => item.id), ['resource-3']);
  assert.equal(model.selectedCategory, '官方文档');
  assert.equal(model.selectedTag, '安全');
});

test('stale category and tag filters safely fall back to all current resources', () => {
  const model = buildResourceViewModel({ resources: [sample()] }, { category: '已删除分类', tag: '已删除标签' });
  assert.equal(model.selectedCategory, '全部');
  assert.equal(model.selectedTag, '');
  assert.equal(model.filteredCount, 1);
});

test('deleting the last resource using a tag removes it from the derived tag index', () => {
  const before = buildResourceViewModel({ resources: [sample()] }, { tag: '开发' });
  const after = buildResourceViewModel({ resources: [] }, { tag: '开发' });
  assert.deepEqual(before.tags, ['开发']);
  assert.deepEqual(after.tags, []);
  assert.equal(after.selectedTag, '');
});
