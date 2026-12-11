import { Extension, Mark, Node, mergeAttributes } from '@tiptap/core';
import { TextStyle } from '@tiptap/extension-text-style';
import { resolveKnowledgeMediaReference, downloadKnowledgeMedia } from '../../services/knowledgeMediaRepository';

const SAFE_TEXT_COLORS = new Set(['#34463a', '#b42318', '#d97706', '#15803d', '#1d4ed8', '#7e22ce', '#64748b']);
const SAFE_HIGHLIGHTS = new Set(['#fff2a8', '#d9f99d', '#bfdbfe', '#fbcfe8', '#e9d5ff']);
const SAFE_FONTS = new Set([
  'Arial', 'Microsoft YaHei', 'SimHei', 'SimSun', 'KaiTi', 'FangSong', 'LiSu', 'YouYuan', 'Georgia', 'Consolas',
]);
const SAFE_NAMED_COLORS = new Set(['black', 'white', 'red', 'green', 'blue', 'yellow', 'orange', 'purple', 'pink', 'gray', 'grey', 'silver', 'navy', 'teal', 'maroon', 'olive', 'lime', 'aqua', 'fuchsia', 'transparent']);

function cleanFontFamily(value: unknown): string | null {
  const first = String(value || '').split(',')[0].replace(/["']/g, '').trim().toLowerCase();
  return [...SAFE_FONTS].find((font) => font.toLowerCase() === first) || null;
}

function cleanFontSize(value: unknown): string | null {
  const normalized = String(value || '').trim().toLowerCase();
  const match = /^(\d{1,2}(?:\.\d{1,3})?)(px|pt|em|rem)$/.exec(normalized);
  if (!match) return null;
  const size = Number(match[1]);
  return size >= 8 && size <= 48 ? normalized : null;
}

function cleanCssColor(value: unknown): string | null {
  const normalized = String(value || '').trim().toLowerCase();
  if (/^#[0-9a-f]{3,8}$/i.test(normalized)) return normalized;
  if (/^rgba?\(\s*[0-9.%\s,\/]+\)$/i.test(normalized)) return normalized;
  if (/^hsla?\(\s*[0-9.%\s,\/deg]+\)$/i.test(normalized)) return normalized;
  return SAFE_NAMED_COLORS.has(normalized) ? normalized : null;
}

const TextStyleWithKnowledgeAttrs = TextStyle.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      fontFamily: {
        default: null,
        parseHTML: (element: HTMLElement) => cleanFontFamily(element.style.fontFamily),
        renderHTML: (attributes: Record<string, unknown>) => {
          const value = cleanFontFamily(attributes.fontFamily);
          return value ? { style: `font-family: ${value}` } : {};
        },
      },
      fontSize: {
        default: null,
        parseHTML: (element: HTMLElement) => cleanFontSize(element.style.fontSize),
        renderHTML: (attributes: Record<string, unknown>) => {
          const value = cleanFontSize(attributes.fontSize);
          return value ? { style: `font-size: ${value}` } : {};
        },
      },
      color: {
        default: null,
        parseHTML: (element: HTMLElement) => cleanCssColor(element.style.color),
        renderHTML: (attributes: Record<string, unknown>) => {
          const value = cleanCssColor(attributes.color);
          return value ? { style: `color: ${value}` } : {};
        },
      },
      backgroundColor: {
        default: null,
        parseHTML: (element: HTMLElement) => cleanCssColor(element.style.backgroundColor),
        renderHTML: (attributes: Record<string, unknown>) => {
          const value = cleanCssColor(attributes.backgroundColor);
          return value ? { style: `background-color: ${value}` } : {};
        },
      },
      fontWeight: {
        default: null,
        parseHTML: (element: HTMLElement) => {
          const value = String(element.style.fontWeight || '').toLowerCase();
          return ['normal', 'bold', 'bolder', 'lighter'].includes(value) || /^[1-9]00$/.test(value) ? value : null;
        },
        renderHTML: (attributes: Record<string, unknown>) => {
          const value = String(attributes.fontWeight || '').toLowerCase();
          return ['normal', 'bold', 'bolder', 'lighter'].includes(value) || /^[1-9]00$/.test(value) ? { style: `font-weight: ${value}` } : {};
        },
      },
      fontStyle: {
        default: null,
        parseHTML: (element: HTMLElement) => {
          const value = String(element.style.fontStyle || '').toLowerCase();
          return ['normal', 'italic', 'oblique'].includes(value) ? value : null;
        },
        renderHTML: (attributes: Record<string, unknown>) => {
          const value = String(attributes.fontStyle || '').toLowerCase();
          return ['normal', 'italic', 'oblique'].includes(value) ? { style: `font-style: ${value}` } : {};
        },
      },
      textDecorationLine: {
        default: null,
        parseHTML: (element: HTMLElement) => {
          const value = String(element.style.textDecorationLine || element.style.textDecoration || '').toLowerCase().trim();
          return value && value.split(/\s+/).every((token) => ['underline', 'line-through', 'overline'].includes(token)) ? value : null;
        },
        renderHTML: (attributes: Record<string, unknown>) => {
          const value = String(attributes.textDecorationLine || '').toLowerCase().trim();
          return value && value.split(/\s+/).every((token) => ['underline', 'line-through', 'overline'].includes(token)) ? { style: `text-decoration-line: ${value}` } : {};
        },
      },
    };
  },
});

export const KnowledgeTextAlign = Extension.create({
  name: 'knowledgeTextAlign',
  addGlobalAttributes() {
    return [
      {
        types: ['paragraph', 'heading', 'blockquote', 'bulletList', 'orderedList', 'listItem'],
        attributes: {
          textAlign: {
            default: null,
            parseHTML: (element: HTMLElement) => {
              const value = String(element.style.textAlign || element.getAttribute('align') || '').toLowerCase();
              return ['left', 'center', 'right', 'justify'].includes(value) ? value : null;
            },
            renderHTML: (attributes: Record<string, unknown>) => {
              const value = String(attributes.textAlign || '').toLowerCase();
              return ['left', 'center', 'right', 'justify'].includes(value) ? { style: `text-align: ${value}` } : {};
            },
          },
        },
      },
      {
        types: ['paragraph', 'heading', 'blockquote', 'bulletList', 'orderedList'],
        attributes: {
          indentLevel: {
            default: 0,
            parseHTML: (element: HTMLElement) => {
              const margin = Number.parseFloat(element.style.marginLeft || '0');
              return Number.isFinite(margin) ? Math.max(0, Math.min(4, Math.round(margin / 24))) : 0;
            },
            renderHTML: (attributes: Record<string, unknown>) => {
              const level = Math.max(0, Math.min(4, Number(attributes.indentLevel) || 0));
              return level ? { style: `margin-left: ${level * 24}px` } : {};
            },
          },
        },
      },
    ];
  },
});

export const KnowledgeSuperscript = Mark.create({
  name: 'superscript',
  parseHTML: () => [
    { tag: 'sup' },
    { tag: 'span[style*="vertical-align"]', getAttrs: (element) => (element as HTMLElement).style.verticalAlign === 'super' ? {} : false },
  ],
  renderHTML: () => ['sup', {}, 0],
});

export const KnowledgeSubscript = Mark.create({
  name: 'subscript',
  parseHTML: () => [
    { tag: 'sub' },
    { tag: 'span[style*="vertical-align"]', getAttrs: (element) => (element as HTMLElement).style.verticalAlign === 'sub' ? {} : false },
  ],
  renderHTML: () => ['sub', {}, 0],
});

function normalizedMediaRef(element: Element, attr: 'src' | 'href'): string {
  return String(element.getAttribute('data-media-ref')
    || element.getAttribute('data-storage-ref')
    || element.getAttribute(attr)
    || '').trim();
}

export const KnowledgeImage = Node.create({
  name: 'knowledgeImage',
  inline: true,
  group: 'inline',
  atom: true,
  draggable: true,
  selectable: true,
  addAttributes() {
    return {
      src: { default: '' },
      alt: { default: '插入的图片' },
      title: { default: '' },
      width: { default: 320 },
      height: { default: 220 },
    };
  },
  parseHTML() {
    return [
      {
        tag: 'span.rich-image-frame',
        getAttrs: (element) => {
          const image = (element as HTMLElement).querySelector('img');
          if (!image) return false;
          const width = Number.parseFloat((element as HTMLElement).style.width || image.style.width || '320');
          const height = Number.parseFloat((element as HTMLElement).style.height || image.style.height || '220');
          return {
            src: normalizedMediaRef(image, 'src'),
            alt: image.getAttribute('alt') || '插入的图片',
            title: image.getAttribute('title') || '',
            width: Number.isFinite(width) ? Math.max(100, Math.min(1200, width)) : 320,
            height: Number.isFinite(height) ? Math.max(70, Math.min(900, height)) : 220,
          };
        },
      },
      {
        tag: 'img[src]',
        getAttrs: (element) => ({
          src: normalizedMediaRef(element as Element, 'src'),
          alt: element.getAttribute('alt') || '插入的图片',
          title: element.getAttribute('title') || '',
          width: Number.parseFloat(element.getAttribute('width') || '320') || 320,
          height: Number.parseFloat(element.getAttribute('height') || '220') || 220,
        }),
      },
    ];
  },
  renderHTML({ HTMLAttributes }) {
    const width = Math.max(100, Math.min(1200, Number(HTMLAttributes.width) || 320));
    const height = Math.max(70, Math.min(900, Number(HTMLAttributes.height) || 220));
    return ['span', mergeAttributes({
      class: 'rich-image-frame', contenteditable: 'false',
      style: `display:inline-block;width:${width}px;height:${height}px;max-width:100%;resize:both;overflow:hidden;vertical-align:middle;box-sizing:border-box`,
    }), ['img', {
      src: HTMLAttributes.src,
      'data-media-ref': HTMLAttributes.src,
      alt: HTMLAttributes.alt,
      title: HTMLAttributes.title || undefined,
      style: 'width:100%;height:100%;object-fit:contain;display:block;max-width:100%',
    }]];
  },
  addNodeView() {
    const editor = this.editor;
    return ({ node, getPos }) => {
      let currentNode = node;
      let disposed = false;
      let resizeFrame = 0;
      const dom = document.createElement('span');
      dom.className = 'knowledge-image-node rich-image-frame';
      dom.contentEditable = 'false';
      dom.style.cssText = 'display:inline-block;position:relative;max-width:100%;resize:' + (editor.isEditable ? 'both' : 'none') + ';overflow:hidden;vertical-align:middle;box-sizing:border-box;border:1px solid #e4eae5;border-radius:8px';
      const image = document.createElement('img');
      image.alt = String(node.attrs.alt || '插入的图片');
      image.title = String(node.attrs.title || '');
      image.style.cssText = 'display:block;width:100%;height:100%;max-width:100%;object-fit:contain';
      const closeLightbox = () => {
        document.querySelector('.knowledge-image-lightbox')?.remove();
        document.removeEventListener('keydown', onLightboxKeydown);
      };
      const onLightboxKeydown = (event: KeyboardEvent) => { if (event.key === 'Escape') closeLightbox(); };
      const openLightbox = () => {
        if (editor.isEditable || !image.src) return;
        closeLightbox();
        const overlay = document.createElement('div');
        overlay.className = 'knowledge-image-lightbox';
        overlay.setAttribute('role', 'dialog');
        overlay.setAttribute('aria-modal', 'true');
        overlay.setAttribute('aria-label', '图片预览');
        overlay.style.cssText = 'position:fixed;inset:0;z-index:10000;display:grid;place-items:center;padding:24px;background:rgba(12,20,15,.88);cursor:zoom-out';
        const preview = document.createElement('img');
        preview.src = image.src;
        preview.alt = image.alt;
        preview.style.cssText = 'display:block;max-width:94vw;max-height:92vh;object-fit:contain;border-radius:8px;box-shadow:0 12px 50px rgba(0,0,0,.3)';
        overlay.append(preview);
        overlay.addEventListener('click', closeLightbox);
        document.addEventListener('keydown', onLightboxKeydown);
        document.body.append(overlay);
      };
      image.style.cursor = editor.isEditable ? 'default' : 'zoom-in';
      image.addEventListener('click', openLightbox);
      const message = document.createElement('span');
      message.className = 'knowledge-media-fallback';
      dom.append(image, message);
      const persistSize = () => {
        if (disposed || !editor.isEditable) return;
        if (resizeFrame) cancelAnimationFrame(resizeFrame);
        resizeFrame = requestAnimationFrame(() => {
          resizeFrame = 0;
          const width = Math.max(100, Math.min(1200, Math.round(dom.getBoundingClientRect().width)));
          const height = Math.max(70, Math.min(900, Math.round(dom.getBoundingClientRect().height)));
          if (Math.abs(width - Number(currentNode.attrs.width)) > 1 || Math.abs(height - Number(currentNode.attrs.height)) > 1) {
            // NodeViewRendererProps exposes getPos(), not updateAttributes().
            // Read the current node at its live position before dispatching so a
            // resize cannot overwrite newer attributes from another transaction.
            const position = getPos();
            if (typeof position !== 'number') return;
            const latestNode = editor.state.doc.nodeAt(position);
            if (!latestNode || latestNode.type.name !== 'knowledgeImage') return;
            const transaction = editor.state.tr.setNodeMarkup(position, undefined, {
              ...latestNode.attrs,
              width,
              height,
            });
            editor.view.dispatch(transaction);
          }
        });
      };
      const updateView = async () => {
        const reference = String(currentNode.attrs.src || '');
        const width = Math.max(100, Math.min(1200, Number(currentNode.attrs.width) || 320));
        const height = Math.max(70, Math.min(900, Number(currentNode.attrs.height) || 220));
        dom.style.width = `${width}px`;
        dom.style.height = `${height}px`;
        image.alt = String(currentNode.attrs.alt || '插入的图片');
        message.textContent = '正在读取图片…';
        try {
          const url = await resolveKnowledgeMediaReference(reference);
          if (disposed || currentNode.attrs.src !== reference) return;
          image.src = url;
          message.textContent = '';
          dom.classList.remove('is-unresolved');
        } catch {
          if (disposed) return;
          image.removeAttribute('src');
          message.textContent = '图片引用暂不可读取';
          dom.classList.add('is-unresolved');
        }
      };
      void updateView();
      const observer = typeof ResizeObserver !== 'undefined' && editor.isEditable
        ? new ResizeObserver(persistSize)
        : null;
      observer?.observe(dom);
      return {
        dom,
        update(nextNode) {
          if (nextNode.type.name !== 'knowledgeImage') return false;
          const changed = JSON.stringify(currentNode.attrs) !== JSON.stringify(nextNode.attrs);
          currentNode = nextNode;
          if (changed) void updateView();
          return true;
        },
        ignoreMutation: () => true,
        destroy() { disposed = true; observer?.disconnect(); if (resizeFrame) cancelAnimationFrame(resizeFrame); image.removeEventListener('click', openLightbox); closeLightbox(); },
      };
    };
  },
});

export const KnowledgeAttachment = Node.create({
  name: 'knowledgeAttachment',
  inline: true,
  group: 'inline',
  atom: true,
  selectable: true,
  addAttributes() {
    return { href: { default: '' }, fileName: { default: '附件' }, mime: { default: 'application/octet-stream' } };
  },
  parseHTML() {
    return [{
      tag: 'a.rich-attachment[download]',
      getAttrs: (element) => ({
        href: normalizedMediaRef(element as Element, 'href'),
        fileName: (element.getAttribute('download') || element.textContent || '附件').slice(0, 180),
        mime: element.getAttribute('data-mime') || 'application/octet-stream',
      }),
    }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['a', mergeAttributes({
      class: 'rich-attachment', href: HTMLAttributes.href,
      'data-media-ref': HTMLAttributes.href,
      'data-mime': HTMLAttributes.mime,
      download: HTMLAttributes.fileName,
      title: `下载附件：${HTMLAttributes.fileName}`,
      contenteditable: 'false',
    }), ['span', { class: 'rich-attachment-label' }, `📎 ${HTMLAttributes.fileName} · 下载`]];
  },
  addNodeView() {
    return ({ node }) => {
      let currentNode = node;
      const dom = document.createElement('a');
      dom.className = 'knowledge-attachment-node rich-attachment';
      dom.contentEditable = 'false';
      dom.href = '#';
      dom.setAttribute('role', 'button');
      dom.setAttribute('tabindex', '0');
      const update = () => {
        const name = String(currentNode.attrs.fileName || '附件');
        dom.textContent = `📎 ${name} · 下载`;
        dom.title = `下载附件：${name}`;
      };
      const activate = (event: Event) => {
        event.preventDefault();
        event.stopPropagation();
        void downloadKnowledgeMedia(String(currentNode.attrs.href || ''), String(currentNode.attrs.fileName || '附件'))
          .catch((error: unknown) => window.dispatchEvent(new CustomEvent('zhixing-error', { detail: (error as Error)?.message || '附件下载失败。' })));
      };
      const activateByKeyboard = (event: KeyboardEvent) => {
        if (event.key === 'Enter' || event.key === ' ') activate(event);
      };
      dom.addEventListener('click', activate);
      dom.addEventListener('keydown', activateByKeyboard);
      update();
      return {
        dom,
        update(nextNode) {
          if (nextNode.type.name !== 'knowledgeAttachment') return false;
          currentNode = nextNode;
          update();
          return true;
        },
        stopEvent: () => true,
        ignoreMutation: () => true,
        destroy() { dom.removeEventListener('click', activate); dom.removeEventListener('keydown', activateByKeyboard); },
      };
    };
  },
});

export const KnowledgeTextStyle = TextStyleWithKnowledgeAttrs;
export const KnowledgeSafeColors = { text: SAFE_TEXT_COLORS, highlight: SAFE_HIGHLIGHTS, fonts: SAFE_FONTS };
