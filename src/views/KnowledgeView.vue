<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, reactive, ref, watch } from 'vue';
import type { KnowledgeNote } from '../domain/workspace/types';
import type { KnowledgeUndoEntry, KnowledgeNoteInput } from '../stores/workspace';
import { useWorkspaceStore } from '../stores/workspace';
import { createKnowledgeExcerpt, normalizeKnowledgeNoteInput } from '../domain/knowledge/knowledge-utils.mjs';
import { knowledgeEditorInitialHtml, sanitizeKnowledgeHtml } from '../domain/knowledge/knowledge-html';
import KnowledgeEditor from '../components/knowledge/KnowledgeEditor.vue';
import { useRoute, useRouter } from 'vue-router';

const WIDTH_KEY = 'embedded-lab-knowledge-detail-width-v1';
const WIDTH_MIN = 720;
const WIDTH_MAX = 1480;
const WIDTH_DEFAULT = 1080;

const store = useWorkspaceStore();
const route = useRoute();
const router = useRouter();
const filters = reactive({ category: '全部', query: '' });
const dialog = ref<'closed' | 'create' | 'edit' | 'view'>('closed');
const selectedId = ref<string | null>(null);
const expectedNote = ref<KnowledgeNote | null>(null);
const busy = ref(false);
const mediaUploading = ref(false);
const richEditor = ref<{ commitUploads: (content: string) => void; isUploading: () => boolean } | null>(null);
const pageError = ref('');
const notice = ref('');
const draft = reactive({ title: '', category: '', content: '' });
const detailWidth = ref(loadDetailWidth());

const selectedNote = computed(() => store.workspace.notes.find((note) => note.id === selectedId.value) ?? null);
const latestUndo = computed(() => store.knowledgeUndoItems.at(-1) ?? null);
const isFormOpen = computed(() => dialog.value === 'create' || dialog.value === 'edit');
const categories = computed(() => [...new Set(store.workspace.notes.map((note) => (note.category || '未分类').trim() || '未分类'))].sort((a, b) => a.localeCompare(b, 'zh-CN')));
const noteExcerptCache = new WeakMap<KnowledgeNote, { content: string; excerpt: string }>();
function noteExcerpt(note: KnowledgeNote, maxLength = 230): string {
  const content = String(note.content || '');
  let cached = noteExcerptCache.get(note);
  if (!cached || cached.content !== content) {
    cached = { content, excerpt: createKnowledgeExcerpt(content, 4000) };
    noteExcerptCache.set(note, cached);
  }
  return cached.excerpt.slice(0, maxLength);
}
const filteredNotes = computed(() => {
  const query = filters.query.trim().toLocaleLowerCase();
  return [...store.workspace.notes]
    .filter((note) => filters.category === '全部' || (note.category || '未分类').trim() === filters.category)
    .filter((note) => !query || `${note.title} ${note.category} ${noteExcerpt(note, 4000)}`.toLocaleLowerCase().includes(query))
    .sort((a, b) => String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || '')));
});
const groupedNotes = computed(() => {
  const groups = new Map<string, KnowledgeNote[]>();
  for (const note of filteredNotes.value) {
    const name = (note.category || '未分类').trim() || '未分类';
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name)?.push(note);
  }
  return [...groups.entries()];
});

function loadDetailWidth(): number {
  try {
    const value = Number(localStorage.getItem(WIDTH_KEY));
    return Number.isFinite(value) && value > 0 ? Math.max(WIDTH_MIN, Math.min(WIDTH_MAX, Math.round(value))) : WIDTH_DEFAULT;
  } catch { return WIDTH_DEFAULT; }
}
function saveDetailWidth(value: number) {
  detailWidth.value = Math.max(WIDTH_MIN, Math.min(WIDTH_MAX, Math.round(value)));
  try { localStorage.setItem(WIDTH_KEY, String(detailWidth.value)); } catch { /* local preference is optional */ }
}
function formatDate(value?: string): string {
  if (!value) return '尚未记录日期';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '日期未知';
  return new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'short', day: 'numeric' }).format(date);
}
function resetDraft() { Object.assign(draft, { title: '', category: '', content: '' }); }
function closeDialog() {
  if (busy.value || mediaUploading.value) return;
  dialog.value = 'closed';
  selectedId.value = null;
  expectedNote.value = null;
  pageError.value = '';
}
function openCreate() {
  resetDraft();
  expectedNote.value = null;
  selectedId.value = null;
  pageError.value = '';
  dialog.value = 'create';
}
function openDetails(note: KnowledgeNote) {
  selectedId.value = note.id;
  expectedNote.value = null;
  dialog.value = 'view';
  pageError.value = '';
}

watch(() => route.query.noteId, (value) => {
  if (typeof value !== 'string') return;
  const note = store.workspace.notes.find((item) => item.id === value);
  if (note) openDetails(note);
  void router.replace({ name: 'knowledge' });
}, { immediate: true });

watch(() => route.query.create, (value) => {
  if (value !== '1') return;
  openCreate();
  void router.replace({ name: 'knowledge' });
}, { immediate: true });

function openEdit(note: KnowledgeNote) {
  selectedId.value = note.id;
  expectedNote.value = JSON.parse(JSON.stringify(note)) as KnowledgeNote;
  Object.assign(draft, {
    title: note.title,
    category: note.category || '',
    content: knowledgeEditorInitialHtml(note.content || ''),
  });
  pageError.value = '';
  dialog.value = 'edit';
}
function openCreateDraft() {
  openCreate();
}
async function saveNote() {
  if (busy.value || mediaUploading.value) return;
  pageError.value = '';
  let clean: ReturnType<typeof normalizeKnowledgeNoteInput>;
  try {
    const html = sanitizeKnowledgeHtml(draft.content);
    const plainText = createKnowledgeExcerpt(html, 1000);
    const containsMedia = /<img\b|class=["'][^"']*rich-attachment/i.test(html);
    if (!plainText && !containsMedia) throw new Error('请填写正文，或至少插入一张图片/一个附件。');
    clean = normalizeKnowledgeNoteInput({ ...draft, content: html });
  } catch (error) {
    pageError.value = error instanceof Error ? error.message : '知识卡片内容无效。';
    return;
  }
  busy.value = true;
  try {
    const input: KnowledgeNoteInput = clean;
    if (dialog.value === 'edit' && selectedId.value) {
      await store.updateKnowledgeNote(selectedId.value, input, expectedNote.value || undefined);
      notice.value = '知识卡片已保存。';
    } else {
      const created = await store.createKnowledgeNote(input);
      selectedId.value = created.id;
      notice.value = '知识卡片已添加。';
    }
    richEditor.value?.commitUploads(clean.content);
    dialog.value = 'closed';
    expectedNote.value = null;
  } catch (error) {
    pageError.value = error instanceof Error ? error.message : '保存知识卡片失败。';
  } finally { busy.value = false; }
}
async function deleteNote(note: KnowledgeNote) {
  if (busy.value) return;
  if (!window.confirm(`确定删除“${note.title}”吗？删除后可在 10 秒内撤销。`)) return;
  busy.value = true;
  pageError.value = '';
  try {
    const entry = await store.deleteKnowledgeNote(note.id);
    notice.value = `已删除「${entry.label}」。`;
    dialog.value = 'closed';
    selectedId.value = null;
    expectedNote.value = null;
  } catch (error) {
    pageError.value = error instanceof Error ? error.message : '删除知识卡片失败。';
  } finally { busy.value = false; }
}
async function undoDelete(entry: KnowledgeUndoEntry) {
  if (busy.value) return;
  busy.value = true;
  pageError.value = '';
  try {
    const restored = await store.undoDeleteKnowledgeNote(entry.id);
    notice.value = restored ? `已恢复「${entry.label}」。` : '撤销期限已过，这张知识卡片无法恢复。';
  } catch (error) {
    pageError.value = error instanceof Error ? error.message : '恢复知识卡片失败。';
  } finally { busy.value = false; }
}
async function finalizeDelete() {
  const entry = latestUndo.value;
  if (!entry || busy.value) return;
  if (!window.confirm(`立即永久删除知识卡片「${entry.label}」？此操作不可撤销。`)) return;
  busy.value = true;
  pageError.value = '';
  try {
    const finalized = store.finalizeKnowledgeNoteDeletion(entry.id);
    notice.value = finalized
      ? `知识卡片「${entry.label}」已永久删除，附件已进入安全回收流程。`
      : '撤销窗口已结束，知识卡片保持删除状态。';
  } catch (error) {
    pageError.value = error instanceof Error ? error.message : '永久删除知识卡片失败，撤销快照已保留。';
  } finally {
    busy.value = false;
  }
}

function handleMediaError(event: Event) {
  const detail = (event as CustomEvent<string>).detail;
  pageError.value = detail || '附件读取失败。';
}
onMounted(() => window.addEventListener('zhixing-error', handleMediaError));
onBeforeUnmount(() => window.removeEventListener('zhixing-error', handleMediaError));

const legacyHref = `${import.meta.env.BASE_URL}legacy/`;
const settingsHref = `${import.meta.env.BASE_URL}#/settings`;
</script>

<template>
  <div class="page-stack knowledge-page">
    <section class="page-intro">
      <div><span class="overline">KNOWLEDGE LIBRARY</span><h2>我的知识库</h2><p>把项目复盘、方法经验、代码片段和重要想法沉淀成可检索的知识卡片。</p></div>
      <button class="button button-primary" type="button" @click="openCreate">＋ 写一张知识卡片</button>
    </section>

    <div v-if="store.legacyUpdateAvailable" class="notice-panel warning-panel">
      <div><b>检测到旧版数据有更新</b><p>旧版知识卡片可能有新的编辑内容。请先前往设置检查并导入需要保留的快照。</p></div>
      <a :href="settingsHref" class="text-link">前往数据迁移 →</a>
    </div>
    <div v-if="pageError" class="error-panel" role="alert"><b>知识库操作未完成</b><p>{{ pageError }}</p></div>
    <div v-if="notice" class="notice-panel knowledge-notice" role="status"><span>{{ notice }}</span><button type="button" @click="notice = ''">知道了</button></div>
    <div v-if="latestUndo" class="notice-panel knowledge-undo-panel" role="status">
      <span>刚刚删除：{{ latestUndo.label }}</span>
      <button type="button" :disabled="busy" @click="undoDelete(latestUndo)">撤销删除</button>
      <button type="button" class="danger-text" :disabled="busy || mediaUploading || store.loading || store.legacyUpdateAvailable || store.recoveryRequired" @click="finalizeDelete">立即永久删除</button>
      <small>撤销有效期 10 秒</small>
    </div>

    <section class="knowledge-browser content-panel">
      <div class="knowledge-browser-top">
        <div><b>按分类浏览</b><small>选择分类聚焦主题，或使用搜索查找标题和正文内容。</small></div>
        <strong>{{ filteredNotes.length }} <small>/ {{ store.workspace.notes.length }} 张卡片</small></strong>
      </div>
      <div class="knowledge-filter-row" role="group" aria-label="知识卡片分类筛选">
        <button type="button" class="filter-chip" :class="{ active: filters.category === '全部' }" @click="filters.category = '全部'">全部 <span>{{ store.workspace.notes.length }}</span></button>
        <button v-for="category in categories" :key="category" type="button" class="filter-chip" :class="{ active: filters.category === category }" @click="filters.category = category">{{ category }} <span>{{ store.workspace.notes.filter((note) => (note.category || '未分类').trim() === category).length }}</span></button>
      </div>
      <label class="knowledge-search"><span>⌕</span><input v-model="filters.query" type="search" placeholder="搜索标题、分类或正文关键词…" aria-label="搜索知识卡片" /><button v-if="filters.query" type="button" @click="filters.query = ''">清空</button></label>
    </section>

    <section v-if="filteredNotes.length" class="knowledge-results">
      <section v-for="[category, notes] in groupedNotes" :key="category" class="knowledge-category-section">
        <div class="knowledge-category-heading"><div><span class="overline">KNOWLEDGE CATEGORY</span><h3>{{ category }}</h3></div><span>{{ notes.length }} 张卡片</span></div>
        <div class="knowledge-grid">
          <article v-for="note in notes" :key="note.id" class="knowledge-card">
            <button class="knowledge-card-open" type="button" @click="openDetails(note)">
              <span class="knowledge-card-category">{{ note.category || '未分类' }}</span>
              <strong>{{ note.title }}</strong>
              <p>{{ noteExcerpt(note, 230) || '这张卡片包含图片或附件内容。' }}</p>
              <small>{{ formatDate(note.updatedAt || note.createdAt) }}</small>
            </button>
            <div class="knowledge-card-actions"><button type="button" @click="openEdit(note)">编辑</button><button type="button" class="danger-text" @click="deleteNote(note)">删除</button></div>
          </article>
        </div>
      </section>
    </section>
    <section v-else class="knowledge-empty content-panel">
      <span>✦</span>
      <b>{{ store.workspace.notes.length ? '没有找到符合条件的卡片' : '知识库还没有内容' }}</b>
      <p>{{ store.workspace.notes.length ? '尝试调整分类筛选或搜索词。' : '可以从一次项目复盘、一条排错经验或一个值得继续研究的问题开始。' }}</p>
      <button v-if="!store.workspace.notes.length" class="button button-primary" type="button" @click="openCreateDraft">写第一张卡片</button>
      <button v-else class="button button-secondary" type="button" @click="filters.category = '全部'; filters.query = ''">清除筛选</button>
    </section>

    <section class="knowledge-add-strip">
      <span>✦</span><div><b>持续积累，逐渐形成自己的知识体系</b><small>新增内容会自动保存在本机工作区；媒体附件按用户权限存储。</small></div>
      <button type="button" class="text-link" @click="openCreate">新建卡片 →</button>
    </section>
    <p class="knowledge-legacy-footnote">如需处理尚未迁移的历史媒体或完整 ZIP 备份，请使用 <a :href="legacyHref">V21.2.10 完整工作台</a>。本阶段保留旧媒体引用格式，不会删除旧附件。</p>

    <div v-if="isFormOpen" class="knowledge-modal-backdrop" @click.self="closeDialog">
      <section class="knowledge-edit-modal" role="dialog" aria-modal="true" :aria-label="dialog === 'create' ? '新增知识卡片' : '编辑知识卡片'">
        <header class="knowledge-modal-head"><div><span class="overline">KNOWLEDGE NOTE</span><h2>{{ dialog === 'create' ? '新建知识卡片' : '编辑知识卡片' }}</h2><p>标题和分类用于整理与检索，正文支持富文本及媒体附件。</p></div><button type="button" class="modal-close" aria-label="关闭" :disabled="busy || mediaUploading" @click="closeDialog">×</button></header>
        <form data-workspace-draft="true" class="knowledge-edit-form" @submit.prevent="saveNote">
          <label>标题 <span>*</span><input v-model="draft.title" required maxlength="160" placeholder="例如：项目复盘的五个关键问题" /></label>
          <label>分类 / 标签<input v-model="draft.category" maxlength="80" placeholder="例如：方法、项目复盘、排错经验" /></label>
          <div class="knowledge-editor-label">正文与格式 <span>*</span></div>
          <KnowledgeEditor ref="richEditor" v-model="draft.content" :editable="true" @error="pageError = $event" @uploading="mediaUploading = $event" />
          <p v-if="pageError" class="knowledge-form-error" role="alert">{{ pageError }}</p>
          <footer class="knowledge-modal-actions"><button type="button" class="button button-secondary" :disabled="busy || mediaUploading" @click="closeDialog">取消</button><button type="submit" class="button button-primary" :disabled="busy || mediaUploading">{{ mediaUploading ? '附件处理中…' : busy ? '保存中…' : '保存知识卡片' }}</button></footer>
        </form>
      </section>
    </div>

    <div v-if="dialog === 'view' && selectedNote" class="knowledge-modal-backdrop" @click.self="closeDialog">
      <section class="knowledge-detail-modal" role="dialog" aria-modal="true" aria-label="知识卡片详情" :style="{ '--knowledge-detail-width': `${detailWidth}px` }">
        <header class="knowledge-modal-head knowledge-detail-head"><div><span class="knowledge-card-category">{{ selectedNote.category || '未分类' }}</span><h2>{{ selectedNote.title }}</h2><p>创建于 {{ formatDate(selectedNote.createdAt) }}<span v-if="selectedNote.updatedAt"> · 更新于 {{ formatDate(selectedNote.updatedAt) }}</span></p></div><button type="button" class="modal-close" aria-label="关闭" @click="closeDialog">×</button></header>
        <div class="knowledge-detail-body"><KnowledgeEditor :model-value="knowledgeEditorInitialHtml(selectedNote.content || '')" :editable="false" /></div>
        <footer class="knowledge-detail-footer">
          <button type="button" class="button button-danger-ghost" @click="deleteNote(selectedNote)">删除卡片</button>
          <div class="knowledge-detail-width"><label for="knowledge-detail-width">阅读宽度</label><input id="knowledge-detail-width" type="range" :min="WIDTH_MIN" :max="WIDTH_MAX" step="1" :value="detailWidth" @input="saveDetailWidth(Number(($event.target as HTMLInputElement).value))" /><output>{{ detailWidth }} px</output><button type="button" @click="saveDetailWidth(WIDTH_DEFAULT)">默认</button></div>
          <div class="knowledge-detail-actions"><button type="button" class="button button-secondary" @click="closeDialog">关闭</button><button type="button" class="button button-primary" @click="openEdit(selectedNote)">编辑内容</button></div>
        </footer>
      </section>
    </div>
  </div>
</template>
