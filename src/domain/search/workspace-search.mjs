import { extractKnowledgePlainText } from '../knowledge/knowledge-utils.mjs';

export const MAX_WORKSPACE_SEARCH_RESULTS = 80;

function searchableText(values) {
  return values
    .filter((value) => value !== null && value !== undefined)
    .map((value) => String(value))
    .join(' ')
    .toLocaleLowerCase();
}

function excerpt(value, maxLength = 220) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  if (text.length <= maxLength) return text;
  return `${text.slice(0, Math.max(0, maxLength - 1))}…`;
}

/**
 * Search the same three business collections as the V21.2.10 global search.
 * Results are plain data; rendering and navigation remain in the Vue layer.
 */
export function searchWorkspace(workspace, rawQuery, limit = MAX_WORKSPACE_SEARCH_RESULTS) {
  const query = String(rawQuery || '').trim().toLocaleLowerCase();
  if (!query || !workspace || typeof workspace !== 'object') return [];

  const parsedLimit = Number(limit);
  const resultLimit = Number.isFinite(parsedLimit)
    ? Math.max(0, Math.min(200, Math.floor(parsedLimit)))
    : MAX_WORKSPACE_SEARCH_RESULTS;
  if (resultLimit === 0) return [];

  const results = [];

  for (const note of Array.isArray(workspace.notes) ? workspace.notes : []) {
    const plainContent = extractKnowledgePlainText(note?.content || '');
    if (!searchableText([note?.title, note?.category, plainContent]).includes(query)) continue;
    results.push({
      type: 'note',
      id: String(note.id || ''),
      title: String(note.title || '未命名知识卡片'),
      label: `知识库 · ${String(note.category || '未分类')}`,
      excerpt: excerpt(plainContent),
      target: { name: 'knowledge', query: { noteId: String(note.id || '') } },
    });
  }

  for (const resource of Array.isArray(workspace.resources) ? workspace.resources : []) {
    if (!searchableText([
      resource?.title, resource?.desc, resource?.category, resource?.tag, resource?.url,
    ]).includes(query)) continue;
    results.push({
      type: 'resource',
      id: String(resource.id || ''),
      title: String(resource.title || '未命名资源'),
      label: `资源收藏 · ${String(resource.category || '未分类')}`,
      excerpt: excerpt(resource?.desc || resource?.url || ''),
      target: { name: 'resources', query: { resourceId: String(resource.id || '') } },
    });
  }

  for (const record of Array.isArray(workspace.records) ? workspace.records : []) {
    if (!searchableText([
      record?.title, record?.content, record?.next, record?.category,
      record?.domain, record?.date,
    ]).includes(query)) continue;
    results.push({
      type: 'record',
      id: String(record.id || ''),
      title: String(record.title || '未命名记录'),
      label: `日常记录 · ${String(record.domain || '学习')} · ${String(record.date || '未设置日期')}`,
      excerpt: excerpt(record?.content || record?.next || ''),
      target: { name: 'records', query: { recordId: String(record.id || '') } },
    });
  }

  return results.filter((result) => result.id).slice(0, resultLimit);
}
