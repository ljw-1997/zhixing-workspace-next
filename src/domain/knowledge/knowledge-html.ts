import DOMPurify from 'dompurify';
import { MAX_KNOWLEDGE_CONTENT_CHARS } from './knowledge-utils.mjs';

const ALLOWED_TAGS = [
  'p', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'span', 'ul', 'ol', 'li',
  'blockquote', 'pre', 'code', 'strong', 'b', 'em', 'i', 'u', 's', 'strike', 'del',
  'sup', 'sub', 'br', 'hr', 'a', 'img', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'caption', 'font',
];
const ALLOWED_ATTR = [
  'style', 'class', 'src', 'href', 'alt', 'title', 'download', 'contenteditable',
  'width', 'height', 'colspan', 'rowspan', 'scope', 'align', 'face', 'size', 'color',
  'data-media-ref', 'data-storage-ref', 'data-mime', 'media-ref', 'storage-ref',
];
const URI_PATTERN = /^(?:(?:https?|mailto|tel):|indexeddb-media:\/\/[0-9a-f-]{36}|supabase-storage:\/\/knowledge-media\/[0-9a-f-]{36}\/[a-z0-9][a-z0-9._-]{0,159}|data:(?:image\/(?:png|jpeg|gif|webp|avif|bmp)|application\/(?:pdf|zip|x-zip-compressed|x-zip|gzip|octet-stream|json|msword|vnd\.ms-excel|vnd\.ms-powerpoint|vnd\.openxmlformats-officedocument\.[a-z0-9.+-]+|vnd\.openxmlformats-office[a-z0-9.+-]+)|text\/(?:plain|csv|markdown));base64,)/i;
const SAFE_MEDIA_REF = /^(?:indexeddb-media:\/\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|supabase-storage:\/\/knowledge-media\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\/[a-z0-9][a-z0-9._-]{0,159})$/i;
const SAFE_LINK = /^(?:https?:\/\/|mailto:|tel:)/i;
const SAFE_REMOTE_ATTACHMENT = /^https:\/\//i;
const TRUSTED_REMOTE_IMAGE_HOSTS = new Set([
  'images.unsplash.com', 'plus.unsplash.com', 'i.imgur.com', 'upload.wikimedia.org',
  'raw.githubusercontent.com', 'avatars.githubusercontent.com', 'user-images.githubusercontent.com',
  'cdn.jsdelivr.net', 'images.pexels.com', 'images.ctfassets.net',
]);
const TRUSTED_REMOTE_IMAGE_SUFFIXES = [
  '.cloudinary.com', '.imgix.net', '.githubusercontent.com', '.wikimedia.org',
  '.gstatic.com', '.akamaized.net',
];

function isSupportedRemoteImage(reference: string): boolean {
  try {
    const url = new URL(reference);
    if (url.protocol !== 'https:' || url.username || url.password) return false;
    const host = url.hostname.toLowerCase();
    // The legacy editor accepted remote image embeds. Keep conventional CDN /
    // image-host subdomains compatible, but do not load arbitrary origins such
    // as ad/tracking hosts embedded in imported HTML. High-confidence providers
    // are listed explicitly above and below.
    const conventionalCdnHost = /^(?:cdn|images|static)\d?\./i.test(host);
    return conventionalCdnHost || TRUSTED_REMOTE_IMAGE_HOSTS.has(host)
      || TRUSTED_REMOTE_IMAGE_SUFFIXES.some((suffix) => host.endsWith(suffix));
  } catch { return false; }
}

function isSafeRemoteAttachment(reference: string): boolean {
  try {
    const url = new URL(reference);
    return SAFE_REMOTE_ATTACHMENT.test(reference) && url.protocol === 'https:' && !url.username && !url.password;
  } catch { return false; }
}
const SAFE_DATA_IMAGE = /^data:image\/(?:png|jpeg|gif|webp|avif|bmp);base64,[a-z0-9+/=]+$/i;
const SAFE_DATA_ATTACHMENT = /^data:(?:application\/(?:pdf|zip|x-zip-compressed|x-zip|gzip|octet-stream|json|msword|vnd\.ms-excel|vnd\.ms-powerpoint|vnd\.openxmlformats-officedocument\.[a-z0-9.+-]+)|text\/(?:plain|csv|markdown)|image\/(?:png|jpeg|gif|webp|avif|bmp));base64,[a-z0-9+/=]+$/i;

const SAFE_FONT_NAMES = ['Arial', 'Microsoft YaHei', 'SimHei', 'SimSun', 'KaiTi', 'FangSong', 'LiSu', 'YouYuan', 'Georgia', 'Consolas'];
const SAFE_NAMED_COLORS = new Set([
  'black', 'white', 'red', 'green', 'blue', 'yellow', 'orange', 'purple', 'pink', 'gray', 'grey',
  'silver', 'navy', 'teal', 'maroon', 'olive', 'lime', 'aqua', 'fuchsia', 'transparent',
]);

function safeCssColor(value: string): string {
  const color = String(value || '').trim().toLowerCase();
  if (/^#[0-9a-f]{3,8}$/i.test(color)) return color;
  if (/^rgba?\(\s*[0-9.%\s,\/]+\)$/i.test(color)) return color.replace(/\s+/g, '');
  if (/^hsla?\(\s*[0-9.%\s,\/deg]+\)$/i.test(color)) return color.replace(/\s+/g, '');
  return SAFE_NAMED_COLORS.has(color) ? color : '';
}

function safeFontFamily(value: string): string {
  const first = String(value || '').split(',')[0].replace(/["']/g, '').trim().toLowerCase();
  return SAFE_FONT_NAMES.find((name) => name.toLowerCase() === first) || '';
}

function safeFontSize(value: string): string {
  const size = String(value || '').trim().toLowerCase();
  const match = /^(\d{1,2}(?:\.\d{1,3})?)(px|pt|em|rem)$/.exec(size);
  if (!match) return '';
  const numeric = Number(match[1]);
  return numeric >= 8 && numeric <= 48 ? size : '';
}

function sanitizeStyle(styleValue: string): string {
  const input = document.createElement('span');
  input.setAttribute('style', styleValue);
  const style = input.style;
  const output: string[] = [];
  const push = (property: string, value: string) => output.push(`${property}: ${value}`);
  const font = safeFontFamily(style.fontFamily);
  if (font) push('font-family', font);
  const fontSize = safeFontSize(style.fontSize);
  if (fontSize) push('font-size', fontSize);
  const color = safeCssColor(style.color);
  if (color) push('color', color);
  const background = safeCssColor(style.backgroundColor);
  if (background) push('background-color', background);
  const weight = style.fontWeight.toLowerCase();
  if (['normal', 'bold', 'bolder', 'lighter'].includes(weight) || /^[1-9]00$/.test(weight)) push('font-weight', weight);
  const fontStyle = style.fontStyle.toLowerCase();
  if (['normal', 'italic', 'oblique'].includes(fontStyle)) push('font-style', fontStyle);
  const decoration = (style.textDecorationLine || style.textDecoration || '').toLowerCase().trim();
  if (decoration && decoration.split(/\s+/).every((token) => ['underline', 'line-through', 'overline'].includes(token))) push('text-decoration-line', decoration);
  if (['left', 'center', 'right', 'justify'].includes(style.textAlign)) push('text-align', style.textAlign);
  for (const property of ['marginLeft', 'marginRight']) {
    const value = style[property as 'marginLeft' | 'marginRight'];
    if (/^\d{1,3}px$/.test(value) && Number.parseInt(value, 10) <= 240) push(property === 'marginLeft' ? 'margin-left' : 'margin-right', value);
  }
  for (const property of ['marginTop', 'marginBottom']) {
    const value = style[property as 'marginTop' | 'marginBottom'];
    if (/^\d{1,2}px$/.test(value) && Number.parseInt(value, 10) <= 48) push(property === 'marginTop' ? 'margin-top' : 'margin-bottom', value);
  }
  const width = style.width;
  if (/^\d{1,4}px$/.test(width) || /^\d{1,3}%$/.test(width)) push('width', width);
  const height = style.height;
  if (/^\d{1,4}px$/.test(height) || /^\d{1,3}%$/.test(height)) push('height', height);
  if (['contain', 'cover', 'fill', 'scale-down'].includes(style.objectFit)) push('object-fit', style.objectFit);
  if (['solid', 'dashed', 'dotted', 'double'].includes(style.borderStyle)) push('border-style', style.borderStyle);
  const borderColor = safeCssColor(style.borderColor);
  if (borderColor) push('border-color', borderColor);
  if (/^\d{1,2}px$/.test(style.borderWidth) && Number.parseInt(style.borderWidth, 10) <= 4) push('border-width', style.borderWidth);
  if (/^\d{1,2}px$/.test(style.padding) && Number.parseInt(style.padding, 10) <= 24) push('padding', style.padding);
  if (['top', 'middle', 'bottom', 'super', 'sub'].includes(style.verticalAlign)) push('vertical-align', style.verticalAlign);
  if (style.borderCollapse === 'collapse') push('border-collapse', 'collapse');
  if (style.display === 'inline-block') push('display', 'inline-block');
  if (style.maxWidth === '100%') push('max-width', '100%');
  if (style.resize === 'both') push('resize', 'both');
  if (style.overflow === 'hidden') push('overflow', 'hidden');
  if (style.boxSizing === 'border-box') push('box-sizing', 'border-box');
  return output.join(';');
}

export function sanitizeKnowledgeHtml(source: string): string {
  const raw = String(source || '');
  if (raw.length > MAX_KNOWLEDGE_CONTENT_CHARS) throw new Error(`正文不能超过 ${MAX_KNOWLEDGE_CONTENT_CHARS.toLocaleString('zh-CN')} 个字符。`);
  if (!raw.trim()) return '';
  // Convert legacy FONT attributes before DOMPurify. DOMPurify intentionally
  // drops some obsolete presentational attributes, so converting after
  // sanitization loses face/size/color and silently changes historical notes.
  const sourceDocument = new DOMParser().parseFromString(raw, 'text/html');
  sourceDocument.body.querySelectorAll('font').forEach((fontElement) => {
    const span = sourceDocument.createElement('span');
    const element = fontElement as HTMLElement;
    const family = safeFontFamily(element.getAttribute('face') || element.style.fontFamily || '');
    const fontSizeAttribute = String(element.getAttribute('size') || '').trim();
    const legacySize = ({ '1': '10px', '2': '13px', '3': '16px', '4': '18px', '5': '24px', '6': '32px', '7': '48px' } as Record<string, string>)[fontSizeAttribute] || '';
    const size = safeFontSize(element.style.fontSize || legacySize);
    const color = safeCssColor(element.getAttribute('color') || element.style.color || '');
    const declarations = [element.getAttribute('style') || ''];
    if (family) declarations.push(`font-family: ${family}`);
    if (size) declarations.push(`font-size: ${size}`);
    if (color) declarations.push(`color: ${color}`);
    if (declarations.some((declaration) => declaration.trim())) span.setAttribute('style', declarations.filter(Boolean).join('; '));
    const existingClass = String(element.getAttribute('class') || '').trim();
    const classes = existingClass ? existingClass.split(/\s+/) : [];
    if (size && fontSizeAttribute) classes.push('rich-font-size-fixed');
    if (classes.length) span.setAttribute('class', [...new Set(classes)].join(' '));
    while (fontElement.firstChild) span.appendChild(fontElement.firstChild);
    fontElement.replaceWith(span);
  });
  // Preserve stable app-owned media references through DOMPurify's URI
  // protocol filter. The temporary HTTPS URL is never returned: the validated
  // opaque reference is restored in the post-sanitization pass below.
  const mediaPlaceholder = 'https://knowledge-media.invalid/__private-reference__';
  sourceDocument.body.querySelectorAll('img').forEach((imageElement) => {
    const image = imageElement as HTMLImageElement;
    const reference = image.getAttribute('data-media-ref') || image.getAttribute('data-storage-ref') || image.getAttribute('src') || '';
    if (!SAFE_MEDIA_REF.test(reference)) return;
    image.setAttribute(reference.startsWith('indexeddb-media:') ? 'media-ref' : 'storage-ref', reference);
    image.setAttribute('src', mediaPlaceholder);
  });
  // Use per-anchor HTTPS placeholders and an in-memory map. Custom URI schemes
  // are not accepted by DOMPurify in every browser/parser combination, and
  // non-standard attributes can be discarded during parsing. The placeholder
  // is safe to sanitize, unique per anchor, and never escapes this function.
  const attachmentReferences = new Map<string, { reference: string; filename: string; title: string }>();
  let attachmentIndex = 0;
  sourceDocument.body.querySelectorAll('a.rich-attachment[download]').forEach((anchorElement) => {
    const anchor = anchorElement as HTMLAnchorElement;
    const reference = anchor.getAttribute('data-media-ref') || anchor.getAttribute('data-storage-ref') || anchor.getAttribute('href') || '';
    if (!SAFE_MEDIA_REF.test(reference)) return;
    const placeholder = `https://knowledge-media.invalid/__zhixing_attachment_${attachmentIndex++}__`;
    attachmentReferences.set(placeholder, {
      reference,
      filename: anchor.getAttribute('download') || '附件',
      title: anchor.getAttribute('title') || '',
    });
    anchor.setAttribute('href', placeholder);
  });
  const sanitized = DOMPurify.sanitize(sourceDocument.body.innerHTML, {
    ALLOWED_TAGS,
    ALLOWED_ATTR,
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
    ALLOWED_URI_REGEXP: URI_PATTERN,
    FORBID_TAGS: ['script', 'style', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'textarea', 'svg', 'math'],
    FORBID_ATTR: ['onerror', 'onclick', 'onload', 'onmouseover', 'srcset', 'formaction'],
    RETURN_TRUSTED_TYPE: false,
  }) as string;
  const parsed = new DOMParser().parseFromString(sanitized, 'text/html');
  parsed.body.querySelectorAll('*').forEach((element) => {
    const rawStyle = element.getAttribute('style');
    if (rawStyle) {
      const safe = sanitizeStyle(rawStyle);
      if (safe) element.setAttribute('style', safe);
      else element.removeAttribute('style');
    }
    const className = String(element.getAttribute('class') || '').split(/\s+/).filter((name) =>
      ['rich-image-frame', 'rich-attachment', 'rich-content-table', 'rich-plain-indent', 'rich-font-size-fixed', 'rich-script-size-fixed'].includes(name),
    ).join(' ');
    if (className) element.setAttribute('class', className);
    else element.removeAttribute('class');
    if (element.tagName === 'IMG') {
      const image = element as HTMLImageElement;
      const reference = image.getAttribute('media-ref') || image.getAttribute('storage-ref')
        || image.getAttribute('data-media-ref') || image.getAttribute('data-storage-ref') || image.getAttribute('src') || '';
      image.removeAttribute('media-ref');
      image.removeAttribute('storage-ref');
      if (!(SAFE_MEDIA_REF.test(reference) || SAFE_DATA_IMAGE.test(reference) || isSupportedRemoteImage(reference))) image.remove();
      else {
        image.setAttribute('src', reference);
        if (SAFE_MEDIA_REF.test(reference)) image.setAttribute(reference.startsWith('indexeddb-media:') ? 'data-media-ref' : 'data-storage-ref', reference);
      }
    } else if (element.tagName === 'A') {
      const anchor = element as HTMLAnchorElement;
      const sanitizedHref = anchor.getAttribute('href') || '';
      const attachment = attachmentReferences.get(sanitizedHref);
      const isAttachment = Boolean(attachment)
        || (element.classList.contains('rich-attachment') && element.hasAttribute('download'));
      const reference = attachment?.reference || anchor.getAttribute('media-ref') || anchor.getAttribute('storage-ref')
        || anchor.getAttribute('data-media-ref') || anchor.getAttribute('data-storage-ref') || sanitizedHref;
      anchor.removeAttribute('media-ref');
      anchor.removeAttribute('storage-ref');
      if (isAttachment) {
        if (!(SAFE_MEDIA_REF.test(reference) || SAFE_DATA_ATTACHMENT.test(reference) || isSafeRemoteAttachment(reference))) anchor.replaceWith(...Array.from(anchor.childNodes));
        else {
          anchor.classList.add('rich-attachment');
          anchor.setAttribute('href', reference);
          if (SAFE_MEDIA_REF.test(reference)) anchor.setAttribute(reference.startsWith('indexeddb-media:') ? 'data-media-ref' : 'data-storage-ref', reference);
          const filename = attachment?.filename || anchor.getAttribute('download') || '附件';
          anchor.setAttribute('download', String(filename).replace(/[\\/:*?"<>|]/g, '_').slice(0, 180));
          if (attachment?.title) anchor.setAttribute('title', attachment.title);
          anchor.setAttribute('contenteditable', 'false');
        }
      } else if (!SAFE_LINK.test(reference)) {
        anchor.replaceWith(...Array.from(anchor.childNodes));
      } else {
        anchor.setAttribute('href', reference);
        anchor.setAttribute('target', '_blank');
        anchor.setAttribute('rel', 'noopener noreferrer');
      }
    }
  });
  return parsed.body.innerHTML;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character] || character);
}

export function knowledgeEditorInitialHtml(content: string): string {
  const source = String(content || '');
  if (/<\/?(?:p|div|h[1-6]|span|font|ul|ol|li|blockquote|pre|code|strong|b|em|i|u|s|strike|del|sup|sub|br|hr|a|img|table|thead|tbody|tfoot|tr|th|td)\b/i.test(source)) {
    return sanitizeKnowledgeHtml(source);
  }
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const blocks: string[] = [];
  let paragraph: string[] = [];
  let list: { kind: 'ul' | 'ol'; items: string[] } | null = null;
  let codeLines: string[] | null = null;
  const flushParagraph = () => {
    if (paragraph.length) blocks.push(`<p>${paragraph.map(escapeHtml).join('<br>')}</p>`);
    paragraph = [];
  };
  const flushList = () => {
    if (list) blocks.push(`<${list.kind}>${list.items.map((item) => `<li><p>${escapeHtml(item)}</p></li>`).join('')}</${list.kind}>`);
    list = null;
  };
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line.startsWith('```')) {
      flushParagraph(); flushList();
      if (codeLines) { blocks.push(`<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`); codeLines = null; }
      else codeLines = [];
      continue;
    }
    if (codeLines) { codeLines.push(rawLine); continue; }
    if (!line) { flushParagraph(); flushList(); continue; }
    const heading = /^(#{1,4})\s+(.+)$/.exec(line);
    if (heading) { flushParagraph(); flushList(); const level = heading[1].length; blocks.push(`<h${level}>${escapeHtml(heading[2])}</h${level}>`); continue; }
    if (/^>\s?/.test(line)) { flushParagraph(); flushList(); blocks.push(`<blockquote><p>${escapeHtml(line.replace(/^>\s?/, ''))}</p></blockquote>`); continue; }
    const unordered = /^[-*•]\s+(.+)$/.exec(line);
    const ordered = /^\d+[.)、]\s+(.+)$/.exec(line);
    if (unordered || ordered) {
      flushParagraph();
      const kind = unordered ? 'ul' : 'ol';
      if (list && list.kind !== kind) flushList();
      if (!list) list = { kind, items: [] };
      list.items.push((unordered || ordered)?.[1] || '');
      continue;
    }
    flushList(); paragraph.push(line);
  }
  flushParagraph(); flushList();
  if (codeLines) blocks.push(`<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
  return blocks.join('') || '<p></p>';
}
