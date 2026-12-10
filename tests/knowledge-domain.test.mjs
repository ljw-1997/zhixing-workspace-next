import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_KNOWLEDGE_CATEGORY_CHARS,
  MAX_KNOWLEDGE_CONTENT_CHARS,
  MAX_KNOWLEDGE_MEDIA_BYTES,
  MAX_KNOWLEDGE_TITLE_CHARS,
  collectKnowledgeMediaReferences,
  createKnowledgeExcerpt,
  extractKnowledgePlainText,
  isKnowledgeMediaReference,
  normalizeKnowledgeNoteInput,
} from '../src/domain/knowledge/knowledge-utils.mjs';

const localRef = 'indexeddb-media://550e8400-e29b-41d4-a716-446655440000';
const cloudRef = 'supabase-storage://knowledge-media/550e8400-e29b-41d4-a716-446655440000/notes-image.png';

test('knowledge note input trims fields and preserves rich HTML content', () => {
  const content = '<p><strong>关键结论</strong>：可复用。</p>';
  assert.deepEqual(normalizeKnowledgeNoteInput({ title: ' 复盘 ', category: ' 项目 ', content }), {
    title: '复盘', category: '项目', content,
  });
});

test('knowledge title is required and title, category and content limits are enforced', () => {
  assert.throws(() => normalizeKnowledgeNoteInput({ title: ' ', content: 'x' }), /标题/);
  assert.throws(() => normalizeKnowledgeNoteInput({ title: 't'.repeat(MAX_KNOWLEDGE_TITLE_CHARS + 1), content: 'x' }), /标题/);
  assert.throws(() => normalizeKnowledgeNoteInput({ title: 'x', category: 'c'.repeat(MAX_KNOWLEDGE_CATEGORY_CHARS + 1), content: 'x' }), /分类/);
  assert.throws(() => normalizeKnowledgeNoteInput({ title: 'x', content: 'x'.repeat(MAX_KNOWLEDGE_CONTENT_CHARS + 1) }), /正文/);
});

test('blank category receives a stable fallback without mutating the input', () => {
  const input = { title: '笔记', category: '  ', content: '正文' };
  assert.equal(normalizeKnowledgeNoteInput(input).category, '未分类');
  assert.equal(input.category, '  ');
});

test('plain text extraction removes markup, code fences and list syntax for searchable excerpts', () => {
  assert.equal(extractKnowledgePlainText('<h2>复盘</h2><p>第一步 <strong>核对</strong></p><ul><li>测试</li></ul>'), '复盘 第一步 核对 测试');
  assert.equal(createKnowledgeExcerpt('这是一个用于搜索的较长正文', 7), '这是一个用于搜');
  assert.equal(createKnowledgeExcerpt('正文', -1), '');
});

test('local and private-storage media references are recognized strictly', () => {
  assert.equal(isKnowledgeMediaReference(localRef), true);
  assert.equal(isKnowledgeMediaReference(cloudRef), true);
  assert.equal(isKnowledgeMediaReference('indexeddb-media://not-a-uuid'), false);
  assert.equal(isKnowledgeMediaReference('supabase-storage://public/550e8400-e29b-41d4-a716-446655440000/file.pdf'), false);
  assert.equal(isKnowledgeMediaReference('https://example.com/image.png'), false);
});

test('media collector deduplicates images and downloadable attachments but ignores arbitrary links', () => {
  const html = `<p><img src="${localRef}" data-media-ref="${localRef}"></p>`
    + `<a class="rich-attachment" download="brief.pdf" href="${cloudRef}">brief.pdf</a>`
    + '<a href="https://example.com">external link</a>'
    + `<img src="${localRef}">`;
  assert.deepEqual(collectKnowledgeMediaReferences(html), [localRef, cloudRef]);
});

test('per-file limit remains 50 MiB and the content budget remains compatible with legacy notes', () => {
  assert.equal(MAX_KNOWLEDGE_MEDIA_BYTES, 50 * 1024 * 1024);
  assert.equal(MAX_KNOWLEDGE_CONTENT_CHARS, 1_000_000);
});
