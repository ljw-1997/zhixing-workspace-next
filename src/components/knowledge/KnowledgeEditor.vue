<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { EditorContent, useEditor } from '@tiptap/vue-3';
import StarterKit from '@tiptap/starter-kit';
import Link from '@tiptap/extension-link';
import Underline from '@tiptap/extension-underline';
import Highlight from '@tiptap/extension-highlight';
import { Table } from '@tiptap/extension-table';
import TableRow from '@tiptap/extension-table-row';
import TableHeader from '@tiptap/extension-table-header';
import TableCell from '@tiptap/extension-table-cell';
import {
  KnowledgeAttachment, KnowledgeImage, KnowledgeSubscript, KnowledgeSuperscript,
  KnowledgeTextAlign, KnowledgeTextStyle,
} from './knowledgeExtensions';
import { discardKnowledgeMediaReferences, leaseKnowledgeMediaReferences, releaseKnowledgeMediaLeases, uploadKnowledgeMedia } from '../../services/knowledgeMediaRepository';
import { collectKnowledgeMediaReferences } from '../../domain/knowledge/knowledge-utils.mjs';

const props = withDefaults(defineProps<{ modelValue: string; editable?: boolean; placeholder?: string }>(), {
  editable: true,
  placeholder: '在这里沉淀经验、方法、复盘或代码片段……',
});
const emit = defineEmits<{ 'update:modelValue': [value: string]; error: [message: string]; uploading: [value: boolean] }>();

const refreshKey = ref(0);
const imageInput = ref<HTMLInputElement | null>(null);
const attachmentInput = ref<HTMLInputElement | null>(null);
const uploading = ref(false);
const uploadMessage = ref('');
const activeToolbar = computed(() => refreshKey.value);
const uploadedReferences = new Set<string>();
const newlyCreatedReferences = new Map<string, number | undefined>();
let uploadsCommitted = false;
let disposed = false;
let editorLeasedReferences = collectKnowledgeMediaReferences(props.modelValue || '');
leaseKnowledgeMediaReferences(editorLeasedReferences);

const editor = useEditor({
  content: props.modelValue || '<p></p>',
  editable: props.editable,
  extensions: [
    StarterKit.configure({
      link: false,
      underline: false,
      heading: { levels: [1, 2, 3, 4] },
    }),
    Link.configure({ openOnClick: !props.editable, autolink: true, linkOnPaste: true, HTMLAttributes: { target: '_blank', rel: 'noopener noreferrer' } }),
    Underline,
    Highlight.configure({ multicolor: true }),
    Table.configure({ resizable: true }),
    TableRow,
    TableHeader,
    TableCell,
    KnowledgeTextStyle,
    KnowledgeTextAlign,
    KnowledgeSuperscript,
    KnowledgeSubscript,
    KnowledgeImage,
    KnowledgeAttachment,
  ],
  editorProps: {
    attributes: {
      class: 'knowledge-editor-surface',
      role: 'textbox',
      'aria-multiline': 'true',
      'aria-label': '知识卡片正文',
      'data-placeholder': props.placeholder,
      spellcheck: 'true',
    },
  },
  onUpdate: ({ editor: current }) => {
    emit('update:modelValue', current.getHTML());
    refreshKey.value++;
  },
  onSelectionUpdate: () => { refreshKey.value++; },
  onTransaction: () => { refreshKey.value++; },
});

watch(() => props.editable, (value) => editor.value?.setEditable(value));
watch(() => props.placeholder, (value) => {
  editor.value?.setOptions({ editorProps: { attributes: { 'data-placeholder': value } } });
});
watch(() => props.modelValue, (value) => {
  const nextReferences = collectKnowledgeMediaReferences(value || '');
  const nextSet = new Set(nextReferences);
  const previousSet = new Set(editorLeasedReferences);
  leaseKnowledgeMediaReferences(nextReferences.filter((reference) => !previousSet.has(reference)));
  releaseKnowledgeMediaLeases(editorLeasedReferences.filter((reference) => !nextSet.has(reference)));
  editorLeasedReferences = nextReferences;
  const current = editor.value;
  if (!current || current.getHTML() === value) return;
  current.commands.setContent(value || '<p></p>', { emitUpdate: false });
});

function run(action: () => void) {
  if (!props.editable || !editor.value) return;
  action();
  refreshKey.value++;
}
function setBlock(value: string) {
  run(() => {
    if (value === 'paragraph') editor.value?.chain().focus().setParagraph().run();
    else if (value === 'blockquote') editor.value?.chain().focus().toggleBlockquote().run();
    else if (value === 'codeBlock') editor.value?.chain().focus().toggleCodeBlock().run();
    else editor.value?.chain().focus().toggleHeading({ level: Number(value.replace('h', '')) as 1 | 2 | 3 | 4 }).run();
  });
}
function setTextStyle(attribute: 'fontFamily' | 'fontSize' | 'color' | 'backgroundColor', value: string) {
  run(() => {
    const current = editor.value;
    if (!current) return;
    if (!value) current.chain().focus().setMark('textStyle', { [attribute]: null }).run();
    else current.chain().focus().setMark('textStyle', { [attribute]: value }).run();
  });
}
function selectionTextAlignment(current: NonNullable<typeof editor.value>): string | null {
  type EditorNode = typeof current.state.doc;
  const textBlockTypes = ['paragraph', 'heading', 'blockquote'];
  const validAlignments = ['left', 'center', 'right', 'justify'];
  const values = new Set<string>();
  const collect = (node: EditorNode) => {
    if (!textBlockTypes.includes(node.type.name)) return;
    const value = String(node.attrs.textAlign || '').toLowerCase();
    values.add(validAlignments.includes(value) ? value : '');
  };
  const { selection, doc } = current.state;
  if (!selection.empty) {
    doc.nodesBetween(selection.from, selection.to, collect);
  } else {
    for (let depth = selection.$from.depth; depth > 0; depth--) {
      const node = selection.$from.node(depth);
      if (textBlockTypes.includes(node.type.name)) {
        collect(node);
        break;
      }
    }
  }
  if (values.size !== 1) return null;
  const [value] = values;
  return value || null;
}

function updateActiveListAlignment(current: NonNullable<typeof editor.value>, value: string) {
  type EditorNode = typeof current.state.doc;
  const listTypes = ['bulletList', 'orderedList', 'listItem', 'paragraph'];
  const { selection, doc } = current.state;
  let transaction = current.state.tr;
  let visited = false;
  let updated = false;
  const positions = new Set<number>();
  const update = (node: EditorNode, position: number) => {
    if (!listTypes.includes(node.type.name) || positions.has(position)) return;
    positions.add(position);
    visited = true;
    if (node.attrs.textAlign === value) return;
    transaction = transaction.setNodeMarkup(position, undefined, {
      ...node.attrs,
      textAlign: value,
    });
    updated = true;
  };

  if (!selection.empty) {
    doc.nodesBetween(selection.from, selection.to, update);
  }
  if (!visited) {
    for (let depth = selection.$from.depth; depth > 0; depth--) {
      const node = selection.$from.node(depth);
      update(node, selection.$from.before(depth));
      if (node.type.name === 'bulletList' || node.type.name === 'orderedList') break;
    }
  }
  if (updated) current.view.dispatch(transaction);
}

function setAlignment(value: string) {
  if (!['left', 'center', 'right', 'justify'].includes(value)) return;
  run(() => {
    const current = editor.value;
    if (!current) return;
    if (current.isActive('bulletList') || current.isActive('orderedList')) {
      updateActiveListAlignment(current, value);
      return;
    }
    const target = current.isActive('heading') ? 'heading' : 'paragraph';
    current.chain().focus().updateAttributes(target, { textAlign: value }).run();
  });
}
function toggleList(kind: 'bulletList' | 'orderedList') {
  run(() => {
    const current = editor.value;
    if (!current) return;
    const wasActive = current.isActive(kind);
    const alignment = selectionTextAlignment(current);
    if (kind === 'bulletList') current.chain().focus().toggleBulletList().run();
    else current.chain().focus().toggleOrderedList().run();
    if (!wasActive && alignment) {
      updateActiveListAlignment(current, alignment);
    }
  });
}
function changeIndent(delta: number) {
  run(() => {
    const current = editor.value;
    if (!current) return;
    const target = current.isActive('heading') ? 'heading' : 'paragraph';
    const old = Number(current.getAttributes(target).indentLevel) || 0;
    current.chain().focus().updateAttributes(target, { indentLevel: Math.max(0, Math.min(4, old + delta)) }).run();
  });
}
function insertLink() {
  const current = editor.value;
  if (!current) return;
  const previous = current.getAttributes('link').href as string | undefined;
  const url = window.prompt('输入链接地址（https://…）', previous || 'https://');
  if (url === null) return;
  const clean = url.trim();
  if (!/^https?:\/\//i.test(clean)) { emit('error', '链接只允许使用 http:// 或 https:// 地址。'); return; }
  run(() => {
    const chain = current.chain().focus();
    if (current.state.selection.empty) {
      const label = window.prompt('链接显示文字', clean) || clean;
      chain.insertContent({
        type: 'text',
        text: label,
        marks: [{ type: 'link', attrs: { href: clean, target: '_blank', rel: 'noopener noreferrer' } }],
      }).run();
    } else chain.setLink({ href: clean, target: '_blank', rel: 'noopener noreferrer' }).run();
  });
}
function insertTable() {
  const rowsInput = window.prompt('表格行数（1–12）', '3');
  if (rowsInput === null) return;
  const colsInput = window.prompt('表格列数（1–8）', '3');
  if (colsInput === null) return;
  const rows = Number(rowsInput);
  const cols = Number(colsInput);
  if (!Number.isInteger(rows) || rows < 1 || rows > 12 || !Number.isInteger(cols) || cols < 1 || cols > 8) {
    emit('error', '表格行数需为 1–12 的整数，列数需为 1–8 的整数。');
    return;
  }
  run(() => editor.value?.chain().focus().insertTable({ rows, cols, withHeaderRow: true }).run());
}
function openFilePicker(kind: 'image' | 'attachment') {
  if (uploading.value || !props.editable) return;
  if (kind === 'image') imageInput.value?.click();
  else attachmentInput.value?.click();
}
async function handleFileChange(event: Event, kind: 'image' | 'attachment') {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  const currentEditor = editor.value;
  if (!file || !currentEditor) return;
  uploading.value = true;
  emit('uploading', true);
  uploadMessage.value = `正在保存 ${file.name || '文件'}…`;
  try {
    const uploaded = await uploadKnowledgeMedia(file, kind);
    uploadedReferences.add(uploaded.reference);
    if (uploaded.newlyCreated) newlyCreatedReferences.set(uploaded.reference, uploaded.lastReferencedAt);
    if (disposed) {
      if (uploaded.newlyCreated) await discardKnowledgeMediaReferences([uploaded.reference], { [uploaded.reference]: uploaded.lastReferencedAt });
      else releaseKnowledgeMediaLeases([uploaded.reference]);
      uploadedReferences.delete(uploaded.reference);
      newlyCreatedReferences.delete(uploaded.reference);
      return;
    }
    if (kind === 'image') {
      const { width, height } = await imageDimensions(file);
      if (disposed) {
        if (uploaded.newlyCreated) await discardKnowledgeMediaReferences([uploaded.reference], { [uploaded.reference]: uploaded.lastReferencedAt });
        else releaseKnowledgeMediaLeases([uploaded.reference]);
        uploadedReferences.delete(uploaded.reference);
        newlyCreatedReferences.delete(uploaded.reference);
        return;
      }
      currentEditor.chain().focus().insertContent({
        type: 'knowledgeImage',
        attrs: { src: uploaded.reference, alt: uploaded.name, title: uploaded.name, width, height },
      }).run();
    } else {
      currentEditor.chain().focus().insertContent({
        type: 'knowledgeAttachment',
        attrs: { href: uploaded.reference, fileName: uploaded.name, mime: uploaded.mime },
      }).run();
    }
    uploadMessage.value = kind === 'image' ? '图片已插入正文' : '附件已插入正文';
  } catch (cause) {
    const message = (cause as Error)?.message || '文件上传失败。';
    uploadMessage.value = message;
    emit('error', message);
  } finally {
    uploading.value = false;
    emit('uploading', false);
    if (!disposed) {
      window.setTimeout(() => { uploadMessage.value = ''; }, 4500);
      refreshKey.value++;
    }
  }
}
function imageDimensions(file: File): Promise<{ width: number; height: number }> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      const naturalWidth = image.naturalWidth || 320;
      const naturalHeight = image.naturalHeight || 220;
      const scale = Math.min(1, 640 / naturalWidth, 520 / naturalHeight);
      URL.revokeObjectURL(url);
      resolve({ width: Math.max(100, Math.round(naturalWidth * scale)), height: Math.max(70, Math.round(naturalHeight * scale)) });
    };
    image.onerror = () => { URL.revokeObjectURL(url); resolve({ width: 320, height: 220 }); };
    image.src = url;
  });
}
function toolbarPressed(name: string): boolean {
  void activeToolbar.value;
  return Boolean(editor.value?.isActive(name));
}
function undo() { run(() => editor.value?.chain().focus().undo().run()); }
function redo() { run(() => editor.value?.chain().focus().redo().run()); }

function commitUploads(content: string) {
  uploadsCommitted = true;
  const retained = new Set(collectKnowledgeMediaReferences(content));
  const allReferences = [...uploadedReferences];
  const discarded = [...newlyCreatedReferences.keys()].filter((reference) => !retained.has(reference));
  const stamps = Object.fromEntries(discarded.map((reference) => [reference, newlyCreatedReferences.get(reference)]));
  uploadedReferences.clear();
  newlyCreatedReferences.clear();
  releaseKnowledgeMediaLeases(allReferences.filter((reference) => retained.has(reference)));
  releaseKnowledgeMediaLeases(allReferences.filter((reference) => !discarded.includes(reference) && !retained.has(reference)));
  if (discarded.length) {
    void discardKnowledgeMediaReferences(discarded, stamps).catch((error) => {
      console.error('[ZhixingKnowledge] Failed to clean up media removed before saving.', error);
    });
  }
}

async function discardPendingUploads() {
  if (uploadsCommitted || !uploadedReferences.size) return;
  const references = [...newlyCreatedReferences.keys()];
  const allReferences = [...uploadedReferences];
  const stamps = Object.fromEntries(references.map((reference) => [reference, newlyCreatedReferences.get(reference)]));
  uploadedReferences.clear();
  newlyCreatedReferences.clear();
  try {
    if (references.length) await discardKnowledgeMediaReferences(references, stamps);
    releaseKnowledgeMediaLeases(allReferences.filter((reference) => !references.includes(reference)));
  }
  catch (error) { console.error('[ZhixingKnowledge] Failed to clean up an unsaved media upload.', error); }
}

defineExpose({ commitUploads, isUploading: () => uploading.value });

onBeforeUnmount(() => {
  disposed = true;
  releaseKnowledgeMediaLeases(editorLeasedReferences);
  editorLeasedReferences = [];
  editor.value?.destroy();
  void discardPendingUploads();
});
</script>

<template>
  <section class="knowledge-editor" :class="{ 'is-readonly': !editable }">
    <div v-if="editable" class="knowledge-toolbar" role="toolbar" aria-label="知识正文格式工具">
      <div class="knowledge-toolbar-row">
        <select aria-label="段落样式" @change="setBlock(($event.target as HTMLSelectElement).value)">
          <option value="paragraph">正文</option><option value="h1">标题 1</option><option value="h2">标题 2</option><option value="h3">标题 3</option><option value="h4">标题 4</option><option value="blockquote">引用</option><option value="codeBlock">代码段</option>
        </select>
        <select aria-label="字体" @change="setTextStyle('fontFamily', ($event.target as HTMLSelectElement).value)">
          <option value="">默认字体</option><option value="Arial">Arial</option><option value="Microsoft YaHei">微软雅黑</option><option value="SimHei">黑体</option><option value="SimSun">宋体</option><option value="KaiTi">楷体</option><option value="FangSong">仿宋</option><option value="LiSu">隶书</option><option value="YouYuan">幼圆</option><option value="Georgia">Georgia</option><option value="Consolas">Consolas</option>
        </select>
        <select aria-label="字号" @change="setTextStyle('fontSize', ($event.target as HTMLSelectElement).value)">
          <option value="">默认字号</option><option value="13px">小号 13px</option><option value="16px">标准 16px</option><option value="18px">大号 18px</option><option value="24px">较大 24px</option><option value="32px">特大 32px</option><option value="48px">超大 48px</option>
        </select>
        <button type="button" title="撤销" aria-label="撤销" @mousedown.prevent @click="undo">↶</button>
        <button type="button" title="重做" aria-label="重做" @mousedown.prevent @click="redo">↷</button>
      </div>
      <div class="knowledge-toolbar-row">
        <button type="button" :class="{ active: toolbarPressed('bold') }" aria-label="加粗" title="加粗" @mousedown.prevent @click="run(() => editor?.chain().focus().toggleBold().run())"><b>B</b></button>
        <button type="button" :class="{ active: toolbarPressed('italic') }" aria-label="斜体" title="斜体" @mousedown.prevent @click="run(() => editor?.chain().focus().toggleItalic().run())"><i>I</i></button>
        <button type="button" :class="{ active: toolbarPressed('underline') }" aria-label="下划线" title="下划线" @mousedown.prevent @click="run(() => editor?.chain().focus().toggleUnderline().run())"><u>U</u></button>
        <button type="button" :class="{ active: toolbarPressed('strike') }" aria-label="删除线" title="删除线" @mousedown.prevent @click="run(() => editor?.chain().focus().toggleStrike().run())"><s>S</s></button>
        <button type="button" :class="{ active: toolbarPressed('superscript') }" aria-label="上标" title="上标" @mousedown.prevent @click="run(() => editor?.chain().focus().toggleMark('superscript').run())">x²</button>
        <button type="button" :class="{ active: toolbarPressed('subscript') }" aria-label="下标" title="下标" @mousedown.prevent @click="run(() => editor?.chain().focus().toggleMark('subscript').run())">x₂</button>
        <select aria-label="文字颜色" @change="setTextStyle('color', ($event.target as HTMLSelectElement).value)"><option value="">文字颜色</option><option value="#34463a">默认深绿</option><option value="#b42318">红</option><option value="#d97706">橙</option><option value="#15803d">绿</option><option value="#1d4ed8">蓝</option><option value="#7e22ce">紫</option><option value="#64748b">灰</option></select>
        <select aria-label="文本高亮" @change="run(() => { const value = ($event.target as HTMLSelectElement).value; if (value && value !== 'transparent') editor?.chain().focus().toggleHighlight({ color: value }).run(); else editor?.chain().focus().unsetHighlight().run(); })"><option value="">高亮</option><option value="#fff2a8">黄</option><option value="#d9f99d">浅绿</option><option value="#bfdbfe">浅蓝</option><option value="#fbcfe8">浅粉</option><option value="#e9d5ff">浅紫</option><option value="transparent">无底色</option></select>
        <button type="button" aria-label="清除格式" title="清除格式" @mousedown.prevent @click="run(() => editor?.chain().focus().unsetAllMarks().clearNodes().run())">Tx</button>
      </div>
      <div class="knowledge-toolbar-row">
        <button type="button" aria-label="左对齐" title="左对齐" @mousedown.prevent @click="setAlignment('left')">⇤</button>
        <button type="button" aria-label="居中" title="居中" @mousedown.prevent @click="setAlignment('center')">≡</button>
        <button type="button" aria-label="右对齐" title="右对齐" @mousedown.prevent @click="setAlignment('right')">⇥</button>
        <button type="button" aria-label="两端对齐" title="两端对齐" @mousedown.prevent @click="setAlignment('justify')">☷</button>
        <button type="button" aria-label="减少缩进" title="减少缩进" @mousedown.prevent @click="changeIndent(-1)">⇤−</button>
        <button type="button" aria-label="增加缩进" title="增加缩进" @mousedown.prevent @click="changeIndent(1)">⇥+</button>
        <button type="button" :class="{ active: toolbarPressed('bulletList') }" aria-label="项目符号列表" title="项目符号列表" @mousedown.prevent @click="toggleList('bulletList')">• 列表</button>
        <button type="button" :class="{ active: toolbarPressed('orderedList') }" aria-label="编号列表" title="编号列表" @mousedown.prevent @click="toggleList('orderedList')">1. 列表</button>
        <button type="button" :class="{ active: toolbarPressed('link') }" aria-label="插入链接" title="插入链接" @mousedown.prevent @click="insertLink">链</button>
        <button type="button" aria-label="插入表格" title="插入 3×3 表格" @mousedown.prevent @click="insertTable">▦ 表格</button>
        <button type="button" aria-label="插入分隔线" title="插入分隔线" @mousedown.prevent @click="run(() => editor?.chain().focus().setHorizontalRule().run())">―</button>
      </div>
      <div class="knowledge-toolbar-row knowledge-toolbar-media-row">
        <button type="button" :disabled="uploading" @mousedown.prevent @click="openFilePicker('image')">▧ 插入图片</button>
        <button type="button" :disabled="uploading" @mousedown.prevent @click="openFilePicker('attachment')">📎 上传附件</button>
        <span v-if="uploading" class="knowledge-upload-status">{{ uploadMessage }}</span>
        <span v-else-if="uploadMessage" class="knowledge-upload-status">{{ uploadMessage }}</span>
      </div>
    </div>
    <input ref="imageInput" class="knowledge-hidden-file" type="file" accept="image/png,image/jpeg,image/gif,image/webp,image/avif,image/bmp" @change="handleFileChange($event, 'image')" />
    <input ref="attachmentInput" class="knowledge-hidden-file" type="file" accept=".pdf,.txt,.csv,.md,.json,.zip,.gz,.doc,.docx,.xls,.xlsx,.ppt,.pptx,image/*" @change="handleFileChange($event, 'attachment')" />
    <EditorContent v-if="editor" :editor="editor" />
    <div v-if="editable" class="knowledge-editor-footnote">支持标题、字体、字号、颜色、上下标、列表、段落对齐、缩进、链接、表格、图片及附件。单个文件最大 50 MiB；未登录时保存在本机 IndexedDB，登录后上传到私有 Supabase Storage。</div>
  </section>
</template>
