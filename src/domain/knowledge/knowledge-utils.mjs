export const MAX_KNOWLEDGE_TITLE_CHARS = 160;
export const MAX_KNOWLEDGE_CATEGORY_CHARS = 80;
export const MAX_KNOWLEDGE_CONTENT_CHARS = 1_000_000;
export const MAX_KNOWLEDGE_MEDIA_BYTES = 50 * 1024 * 1024;

const LOCAL_MEDIA_RE = /^indexeddb-media:\/\/([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i;
const CLOUD_MEDIA_RE = /^supabase-storage:\/\/knowledge-media\/([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\/([a-z0-9][a-z0-9._-]{0,159})$/i;

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function normalizeKnowledgeNoteInput(input) {
  if (!isPlainObject(input)) throw new Error('知识卡片内容格式无效。');
  const title = typeof input.title === 'string' ? input.title.trim() : '';
  const category = typeof input.category === 'string' ? input.category.trim() : '';
  const content = typeof input.content === 'string' ? input.content : '';
  if (!title) throw new Error('请填写知识卡片标题。');
  if (title.length > MAX_KNOWLEDGE_TITLE_CHARS) throw new Error(`标题不能超过 ${MAX_KNOWLEDGE_TITLE_CHARS} 个字符。`);
  if (category.length > MAX_KNOWLEDGE_CATEGORY_CHARS) throw new Error(`分类不能超过 ${MAX_KNOWLEDGE_CATEGORY_CHARS} 个字符。`);
  if (content.length > MAX_KNOWLEDGE_CONTENT_CHARS) throw new Error(`正文不能超过 ${MAX_KNOWLEDGE_CONTENT_CHARS.toLocaleString('zh-CN')} 个字符。`);
  return { title, category: category || '未分类', content };
}

function decodeBasicEntities(value) {
  return String(value || '')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'");
}

export function extractKnowledgePlainText(content) {
  const source = String(content || '');
  if (typeof DOMParser !== 'undefined' && /<\/?[a-z][\s\S]*>/i.test(source)) {
    const document = new DOMParser().parseFromString(source, 'text/html');
    document.querySelectorAll('script,style,template,noscript').forEach((node) => node.remove());
    document.querySelectorAll('img.rich-image-frame, .rich-image-frame').forEach((node) => {
      const alt = node.querySelector?.('img')?.getAttribute('alt') || '';
      node.replaceWith(document.createTextNode(alt ? `[图片：${alt}]` : '[图片]'));
    });
    document.querySelectorAll('a.rich-attachment').forEach((node) => {
      const label = node.textContent?.trim() || node.getAttribute('download') || '附件';
      node.replaceWith(document.createTextNode(`[附件：${label}]`));
    });
    return (document.body.textContent || '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
  }
  return decodeBasicEntities(source
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<br\s*\/?\s*>|<\/(?:p|div|li|h[1-6]|tr|blockquote)>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/```[\s\S]*?```/g, ' [代码片段] ')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[-*•]\s+/gm, '')
    .replace(/^\s*\d+[.)、]\s+/gm, '')
    .replace(/^>\s?/gm, '')
  ).replace(/\s+/g, ' ').trim();
}

export function createKnowledgeExcerpt(content, maxLength = 210) {
  const limit = Number.isFinite(Number(maxLength)) ? Math.max(0, Math.min(2000, Math.floor(Number(maxLength)))) : 210;
  return extractKnowledgePlainText(content).slice(0, limit);
}

export function collectKnowledgeMediaReferences(content) {
  const source = String(content || '');
  const references = new Set();
  if (!source) return [];
  const tagPattern = /<(img|a)\b[^>]*>/gi;
  for (const match of source.matchAll(tagPattern)) {
    const tag = match[1].toLowerCase();
    const markup = match[0];
    if (tag === 'a' && !/\bclass\s*=\s*(['"])[^'"]*\brich-attachment\b[^'"]*\1/i.test(markup)) continue;
    if (tag === 'a' && !/\bdownload(?:\s|=|>)/i.test(markup)) continue;
    const reference = (markup.match(/\bdata-(?:media|storage)-ref\s*=\s*(['"])(.*?)\1/i)?.[2]
      || markup.match(new RegExp(`\\b${tag === 'img' ? 'src' : 'href'}\\s*=\\s*(['"])(.*?)\\1`, 'i'))?.[2]
      || '').trim();
    if (LOCAL_MEDIA_RE.test(reference) || CLOUD_MEDIA_RE.test(reference)) references.add(reference);
  }
  return [...references];
}

export function isKnowledgeMediaReference(reference) {
  const value = String(reference || '');
  return LOCAL_MEDIA_RE.test(value) || CLOUD_MEDIA_RE.test(value);
}
