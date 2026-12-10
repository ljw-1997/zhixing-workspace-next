export const DEFAULT_RESOURCE_CATEGORIES = Object.freeze([
  '官方文档',
  '工作工具',
  '资料与教程',
  '自定义',
]);

export const MAX_RESOURCE_TITLE_LENGTH = 140;
export const MAX_RESOURCE_CATEGORY_LENGTH = 80;
export const MAX_RESOURCE_TAG_LENGTH = 50;
export const MAX_RESOURCE_DESCRIPTION_LENGTH = 4000;

/**
 * Normalize a URL once at the domain boundary. Only absolute HTTP(S) URLs are
 * accepted; credentials are rejected to avoid persisting secrets in links.
 */
export function normalizeResourceUrl(value) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error('请输入资源链接。');
  }
  const raw = value.trim();
  if (raw.length > 4096 || /[\u0000-\u001f\u007f]/.test(raw)) {
    throw new Error('资源链接过长或包含不可见控制字符。');
  }
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error('请输入有效的完整链接，例如 https://example.com。');
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error('资源链接只允许使用 HTTP 或 HTTPS 协议。');
  }
  if (!parsed.hostname || parsed.username || parsed.password) {
    throw new Error('资源链接必须包含有效域名，且不能在 URL 中嵌入用户名或密码。');
  }
  return parsed.href;
}

export function normalizeResourceInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('资源信息格式无效。');
  }
  const title = typeof input.title === 'string' ? input.title.trim() : '';
  if (!title) throw new Error('请填写资源名称。');
  if (title.length > MAX_RESOURCE_TITLE_LENGTH) {
    throw new Error(`资源名称不能超过 ${MAX_RESOURCE_TITLE_LENGTH} 个字符。`);
  }

  const category = typeof input.category === 'string' ? input.category.trim() : '';
  if (category.length > MAX_RESOURCE_CATEGORY_LENGTH) {
    throw new Error(`资源分类不能超过 ${MAX_RESOURCE_CATEGORY_LENGTH} 个字符。`);
  }
  const tag = typeof input.tag === 'string' ? input.tag.trim() : '';
  if (tag.length > MAX_RESOURCE_TAG_LENGTH) {
    throw new Error(`资源标签不能超过 ${MAX_RESOURCE_TAG_LENGTH} 个字符。`);
  }
  const desc = typeof input.desc === 'string' ? input.desc.trim() : '';
  if (desc.length > MAX_RESOURCE_DESCRIPTION_LENGTH) {
    throw new Error(`资源说明不能超过 ${MAX_RESOURCE_DESCRIPTION_LENGTH} 个字符。`);
  }

  return {
    title,
    url: normalizeResourceUrl(input.url),
    category: category || '自定义',
    tag,
    desc,
  };
}

function safeUrlKey(value) {
  try {
    return normalizeResourceUrl(String(value ?? ''));
  } catch {
    return '';
  }
}

/** Exact URL duplicates are blocked, while distinct fragments remain distinct links. */
export function findDuplicateResource(resources, url, excludedId = null) {
  const key = safeUrlKey(url);
  if (!key) return null;
  return (Array.isArray(resources) ? resources : []).find((resource) =>
    resource?.id !== excludedId && safeUrlKey(resource?.url) === key,
  ) ?? null;
}

function normalizedCategory(resource) {
  const value = typeof resource?.category === 'string' ? resource.category.trim() : '';
  return value || '自定义';
}

function normalizedTag(resource) {
  return typeof resource?.tag === 'string' ? resource.tag.trim() : '';
}

function containsSearchText(resource, query) {
  if (!query) return true;
  const haystack = [resource?.title, resource?.url, resource?.category, resource?.tag, resource?.desc]
    .map((value) => String(value ?? '').toLocaleLowerCase())
    .join('\n');
  return haystack.includes(query);
}

export function buildResourceViewModel(workspace, filters = {}) {
  const resources = Array.isArray(workspace?.resources) ? workspace.resources : [];
  const categoriesFromData = resources.map(normalizedCategory).filter(Boolean);
  const categories = [...new Set([...DEFAULT_RESOURCE_CATEGORIES, ...categoriesFromData])];
  const tags = [...new Set(resources.map(normalizedTag).filter(Boolean))]
    .sort((left, right) => left.localeCompare(right, 'zh-CN'));

  const category = typeof filters.category === 'string' ? filters.category.trim() : '全部';
  const tag = typeof filters.tag === 'string' ? filters.tag.trim() : '';
  const query = typeof filters.query === 'string' ? filters.query.trim().toLocaleLowerCase() : '';
  const selectedCategory = category === '全部' || categories.includes(category) ? category : '全部';
  const selectedTag = tag && tags.includes(tag) ? tag : '';

  const rows = resources.filter((resource) =>
    (selectedCategory === '全部' || normalizedCategory(resource) === selectedCategory)
    && (!selectedTag || normalizedTag(resource) === selectedTag)
    && containsSearchText(resource, query),
  );

  return {
    rows,
    categories,
    tags,
    selectedCategory,
    selectedTag,
    total: resources.length,
    filteredCount: rows.length,
    categoryCount: categoriesFromData.length ? new Set(categoriesFromData).size : 0,
    tagCount: tags.length,
  };
}
