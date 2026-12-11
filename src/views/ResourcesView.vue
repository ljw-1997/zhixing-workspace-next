<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import type { ResourceItem } from '../domain/workspace/types';
import {
  buildResourceViewModel,
  DEFAULT_RESOURCE_CATEGORIES,
  normalizeResourceInput,
} from '../domain/resources/resource-utils.mjs';
import { useWorkspaceStore } from '../stores/workspace';
import { useRoute, useRouter } from 'vue-router';

const store = useWorkspaceStore();
const route = useRoute();
const router = useRouter();
const filters = reactive({ category: '全部', tag: '', query: '' });
const dialogMode = ref<'closed' | 'view' | 'create' | 'edit'>('closed');
const selectedId = ref<string | null>(null);
const expectedResource = ref<ResourceItem | null>(null);
const busy = ref(false);
const pageError = ref('');
const notice = ref('');
const draft = reactive({ title: '', url: '', category: '自定义', tag: '', desc: '' });

const viewModel = computed(() => buildResourceViewModel(store.workspace, filters));
const selectedResource = computed(() => store.workspace.resources.find((item) => item.id === selectedId.value) ?? null);
const selectedExternalUrl = computed(() => selectedResource.value ? safeExternalUrl(selectedResource.value.url) : '');
const latestUndo = computed(() => store.resourceUndoItems.at(-1) ?? null);
const isFormOpen = computed(() => dialogMode.value === 'create' || dialogMode.value === 'edit');

function safeExternalUrl(value: string): string {
  try {
    const parsed = new URL(value);
    return ['http:', 'https:'].includes(parsed.protocol)
      && !parsed.username
      && !parsed.password
      ? parsed.href
      : '';
  } catch {
    return '';
  }
}

function formatDate(value?: string): string {
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'short', day: 'numeric' }).format(date);
}

function resetDraft() {
  Object.assign(draft, { title: '', url: '', category: '自定义', tag: '', desc: '' });
}

function closeDialog() {
  if (busy.value) return;
  dialogMode.value = 'closed';
  selectedId.value = null;
  expectedResource.value = null;
  pageError.value = '';
}

function openCreate() {
  pageError.value = '';
  resetDraft();
  selectedId.value = null;
  expectedResource.value = null;
  dialogMode.value = 'create';
}

function openDetails(resource: ResourceItem) {
  pageError.value = '';
  selectedId.value = resource.id;
  expectedResource.value = null;
  dialogMode.value = 'view';
}

watch(() => route.query.resourceId, (value) => {
  if (typeof value !== 'string') return;
  const resource = store.workspace.resources.find((item) => item.id === value);
  if (resource) openDetails(resource);
  void router.replace({ name: 'resources' });
}, { immediate: true });


function openEdit(resource: ResourceItem) {
  pageError.value = '';
  selectedId.value = resource.id;
  expectedResource.value = JSON.parse(JSON.stringify(resource)) as ResourceItem;
  Object.assign(draft, {
    title: resource.title,
    url: resource.url,
    category: resource.category || '自定义',
    tag: resource.tag || '',
    desc: resource.desc || '',
  });
  dialogMode.value = 'edit';
}

async function saveResource() {
  if (busy.value) return;
  pageError.value = '';
  let clean: ReturnType<typeof normalizeResourceInput>;
  try {
    clean = normalizeResourceInput(draft);
  } catch (error) {
    pageError.value = error instanceof Error ? error.message : '资源信息无效。';
    return;
  }

  busy.value = true;
  try {
    if (dialogMode.value === 'edit' && selectedId.value) {
      await store.updateResource(selectedId.value, clean, expectedResource.value ?? undefined);
      notice.value = `资源「${clean.title}」已更新。`;
      dialogMode.value = 'view';
      expectedResource.value = null;
    } else {
      const created = await store.createResource(clean);
      notice.value = `资源「${created.title}」已收藏。`;
      filters.category = '全部';
      filters.tag = '';
      filters.query = '';
      dialogMode.value = 'closed';
      selectedId.value = null;
    }
  } catch (error) {
    pageError.value = error instanceof Error ? error.message : '保存资源失败，请重试。';
  } finally {
    busy.value = false;
  }
}

async function deleteSelectedResource() {
  const resource = selectedResource.value;
  if (!resource || busy.value) return;
  const confirmed = window.confirm(`确定删除资源「${resource.title}」吗？删除后可在 10 秒内撤销。`);
  if (!confirmed) return;
  busy.value = true;
  pageError.value = '';
  try {
    const undo = await store.deleteResource(resource.id);
    dialogMode.value = 'closed';
    selectedId.value = null;
    expectedResource.value = null;
    if (filters.tag && !store.workspace.resources.some((item) => String(item.tag || '').trim() === filters.tag)) {
      filters.tag = '';
    }
    if (filters.category !== '全部' && !store.workspace.resources.some((item) => (item.category || '自定义').trim() === filters.category)) {
      filters.category = '全部';
    }
    notice.value = `已删除「${undo.label}」，可在 10 秒内撤销。`;
  } catch (error) {
    pageError.value = error instanceof Error ? error.message : '删除资源失败，请重试。';
  } finally {
    busy.value = false;
  }
}

async function undoLastDelete() {
  const entry = latestUndo.value;
  if (!entry || busy.value) return;
  busy.value = true;
  pageError.value = '';
  try {
    const restored = await store.undoDeleteResource(entry.id);
    if (restored) {
      filters.category = '全部';
      filters.tag = '';
      filters.query = '';
      notice.value = `已恢复资源「${entry.label}」。`;
    } else {
      notice.value = '撤销时间已过，资源未恢复。';
    }
  } catch (error) {
    pageError.value = error instanceof Error ? error.message : '撤销删除失败，请重试。';
  } finally {
    busy.value = false;
  }
}

async function finalizeDelete() {
  const entry = latestUndo.value;
  if (!entry || busy.value) return;
  if (!window.confirm(`立即永久删除资源「${entry.label}」？此操作不可撤销。`)) return;
  busy.value = true;
  pageError.value = '';
  try {
    const finalized = store.finalizeResourceDeletion(entry.id);
    notice.value = finalized ? `资源「${entry.label}」已永久删除。` : '撤销窗口已结束，资源保持删除状态。';
  } catch (error) {
    pageError.value = error instanceof Error ? error.message : '永久删除资源失败，撤销快照已保留。';
  } finally {
    busy.value = false;
  }
}

function resetFilters() {
  filters.category = '全部';
  filters.tag = '';
  filters.query = '';
}
</script>

<template>
  <div class="page-stack resources-page">
    <section class="page-intro">
      <div>
        <span class="overline">RESOURCE LIBRARY</span>
        <h2>资源收藏</h2>
        <p>集中收藏文档、工具、文章与常用链接，让有价值的资料随时可查。</p>
      </div>
      <button class="button button-primary" type="button" @click="openCreate">＋ 添加资源</button>
    </section>

    <div v-if="store.legacyUpdateAvailable" class="notice-panel warning-panel">
      <div><b>检测到旧版数据有更新</b><p>为避免新旧版本互相覆盖，当前已暂停编辑。请先前往设置检查或导入旧版快照。</p></div>
    </div>
    <div v-if="pageError" class="error-panel" role="alert">{{ pageError }}</div>
    <div v-if="notice" class="notice-panel" role="status">
      <span>{{ notice }}</span>
      <button v-if="latestUndo && notice.includes('删除')" class="text-link" type="button" :disabled="busy || store.legacyUpdateAvailable" @click="undoLastDelete">撤销删除</button>
      <button v-if="latestUndo && notice.includes('删除')" class="text-link danger-text" type="button" :disabled="busy || store.loading || store.legacyUpdateAvailable || store.recoveryRequired" @click="finalizeDelete">立即永久删除</button>
      <button class="resources-notice-close" type="button" aria-label="关闭提示" @click="notice = ''">×</button>
    </div>

    <section class="resources-summary" aria-label="资源库统计">
      <article><span>收藏资源</span><strong>{{ viewModel.total }}</strong><small>当前工作区总数</small></article>
      <article><span>使用分类</span><strong>{{ viewModel.categoryCount }}</strong><small>包含自定义分类</small></article>
      <article><span>标签数量</span><strong>{{ viewModel.tagCount }}</strong><small>按现有资源自动整理</small></article>
    </section>

    <section class="content-panel resources-browser">
      <div class="resources-browser-head">
        <div><b>资源清单</b><small>显示 {{ viewModel.filteredCount }} / {{ viewModel.total }} 条</small></div>
        <label class="resources-search">
          <span aria-hidden="true">⌕</span>
          <input v-model="filters.query" type="search" maxlength="120" placeholder="搜索名称、链接、说明或标签" aria-label="搜索资源" />
        </label>
      </div>

      <div class="resources-filter-block">
        <span class="resources-filter-label">分类</span>
        <div class="resources-chip-list" role="group" aria-label="按分类筛选">
          <button v-for="category in viewModel.categories" :key="category" type="button" class="filter-chip" :class="{ active: viewModel.selectedCategory === category }" :aria-pressed="viewModel.selectedCategory === category" @click="filters.category = category">{{ category }}</button>
          <button type="button" class="filter-chip" :class="{ active: viewModel.selectedCategory === '全部' }" :aria-pressed="viewModel.selectedCategory === '全部'" @click="filters.category = '全部'">全部</button>
        </div>
      </div>
      <div v-if="viewModel.tags.length" class="resources-filter-block">
        <span class="resources-filter-label">标签</span>
        <div class="resources-chip-list" role="group" aria-label="按标签筛选">
          <button type="button" class="filter-chip" :class="{ active: !viewModel.selectedTag }" :aria-pressed="!viewModel.selectedTag" @click="filters.tag = ''">全部标签</button>
          <button v-for="tag in viewModel.tags" :key="tag" type="button" class="filter-chip" :class="{ active: viewModel.selectedTag === tag }" :aria-pressed="viewModel.selectedTag === tag" @click="filters.tag = tag">{{ tag }}</button>
        </div>
      </div>
      <div class="resources-result-row">
        <span>{{ filters.query ? `搜索“${filters.query}”` : '资源浏览' }} · {{ viewModel.filteredCount }} 条结果</span>
        <button v-if="filters.category !== '全部' || filters.tag || filters.query" type="button" class="text-link" @click="resetFilters">清除筛选</button>
      </div>

      <div v-if="viewModel.rows.length" class="resources-grid">
        <article v-for="resource in viewModel.rows" :key="resource.id" class="resource-tile">
          <button class="resource-tile-main" type="button" @click="openDetails(resource)">
            <span class="resource-tile-top"><span class="resource-tile-icon" aria-hidden="true">{{ resource.category === '工作工具' ? '⌘' : resource.category === '资料与教程' ? '▤' : '↗' }}</span><span class="resource-category">{{ resource.category || '自定义' }}</span></span>
            <strong>{{ resource.title }}</strong>
            <span class="resource-tile-description">{{ resource.desc || resource.url }}</span>
            <span class="resource-tile-url">{{ resource.url }}</span>
          </button>
          <div class="resource-tile-footer">
            <span class="resource-tag" :class="{ 'resource-tag-empty': !resource.tag }">{{ resource.tag || '未添加标签' }}</span>
            <div>
              <button type="button" class="resource-icon-button" :aria-label="`编辑资源：${resource.title}`" @click="openEdit(resource)">编辑</button>
              <a v-if="safeExternalUrl(resource.url)" class="resource-icon-button" :href="safeExternalUrl(resource.url)" target="_blank" rel="noopener noreferrer" :aria-label="`新窗口打开：${resource.title}`" @click.stop>打开 ↗</a>
            </div>
          </div>
        </article>
      </div>
      <div v-else class="empty-state resources-empty">
        <span>✦</span>
        <b>{{ viewModel.total ? '没有找到匹配的资源' : '资源库还是空的' }}</b>
        <p>{{ viewModel.total ? '试试更换分类、标签或搜索关键词。' : '添加一条常用文档、工具或参考资料，建立你的个人资源库。' }}</p>
        <button v-if="viewModel.total" type="button" class="text-link" @click="resetFilters">清除筛选</button>
        <button v-else type="button" class="button button-primary" @click="openCreate">＋ 添加第一条资源</button>
      </div>
    </section>
  </div>

  <div v-if="dialogMode !== 'closed'" class="resources-dialog-backdrop" @click.self="closeDialog" @keydown.esc.stop="closeDialog">
    <section class="resources-dialog" role="dialog" aria-modal="true" :aria-label="dialogMode === 'view' ? '资源详情' : dialogMode === 'edit' ? '编辑资源' : '添加资源'">
      <header class="resources-dialog-head">
        <div>
          <span class="overline">RESOURCE LIBRARY</span>
          <h2>{{ dialogMode === 'view' ? '资源详情' : dialogMode === 'edit' ? '编辑资源' : '添加资源' }}</h2>
          <p>{{ dialogMode === 'view' ? '查看收藏信息、使用说明和原始链接。' : '填写名称和有效链接，之后可通过分类与标签快速检索。' }}</p>
        </div>
        <button type="button" class="resources-dialog-close" aria-label="关闭" :disabled="busy" @click="closeDialog">×</button>
      </header>

      <template v-if="dialogMode === 'view' && selectedResource">
        <div class="resources-detail-meta">
          <span class="resource-category">{{ selectedResource.category || '自定义' }}</span>
          <span class="resource-tag">{{ selectedResource.tag || '未添加标签' }}</span>
          <span v-if="selectedResource.createdAt">收藏于 {{ formatDate(selectedResource.createdAt) }}</span>
        </div>
        <section class="resources-detail-section">
          <h3>{{ selectedResource.title }}</h3>
          <p>{{ selectedResource.desc || '尚未添加说明。可以编辑资源，补充适用场景或注意事项。' }}</p>
        </section>
        <section class="resources-detail-section">
          <h3>资源链接</h3>
          <a v-if="selectedExternalUrl" class="resources-detail-url" :href="selectedExternalUrl" target="_blank" rel="noopener noreferrer">{{ selectedResource.url }} <span>↗</span></a>
          <p v-else>当前资源没有有效的 HTTP/HTTPS 链接，请编辑资源并补充有效地址。</p>
        </section>
        <footer class="resources-dialog-actions">
          <button type="button" class="button button-danger-ghost" :disabled="busy || store.legacyUpdateAvailable" @click="deleteSelectedResource">删除资源</button>
          <span></span>
          <button type="button" class="button button-secondary" @click="closeDialog">关闭</button>
          <button type="button" class="button button-primary" :disabled="busy || store.legacyUpdateAvailable" @click="openEdit(selectedResource)">编辑资源</button>
        </footer>
      </template>

      <form v-else-if="isFormOpen" data-workspace-draft="true" class="resources-form" @submit.prevent="saveResource">
        <div class="field">
          <label for="resource-title">资源名称 *</label>
          <input id="resource-title" v-model="draft.title" autofocus required maxlength="140" autocomplete="off" placeholder="例如：项目规范与接口文档" />
        </div>
        <div class="field">
          <label for="resource-url">链接 URL *</label>
          <input id="resource-url" v-model="draft.url" required type="url" maxlength="4096" autocomplete="url" placeholder="https://example.com" />
          <small>仅支持完整的 HTTP 或 HTTPS 地址；同一链接不能重复收藏。</small>
        </div>
        <div class="field-row">
          <div class="field">
            <label for="resource-category">分类</label>
            <input id="resource-category" v-model="draft.category" list="resource-category-options" maxlength="80" autocomplete="off" placeholder="选择或输入分类" />
            <datalist id="resource-category-options">
              <option v-for="category in [...new Set([...DEFAULT_RESOURCE_CATEGORIES, ...viewModel.categories]) ]" :key="category" :value="category" />
            </datalist>
          </div>
          <div class="field">
            <label for="resource-tag">标签</label>
            <input id="resource-tag" v-model="draft.tag" maxlength="50" autocomplete="off" placeholder="例如：项目 / 设计" />
          </div>
        </div>
        <div class="field">
          <label for="resource-description">资源说明</label>
          <textarea id="resource-description" v-model="draft.desc" maxlength="4000" rows="5" placeholder="这份资源适用于什么场景？有哪些重点章节或注意事项？" />
        </div>
        <p v-if="pageError" class="error-panel" role="alert">{{ pageError }}</p>
        <footer class="resources-dialog-actions">
          <button type="button" class="button button-secondary" :disabled="busy" @click="dialogMode === 'edit' && selectedResource ? openDetails(selectedResource) : closeDialog()">取消</button>
          <span></span>
          <button type="submit" class="button button-primary" :disabled="busy || store.legacyUpdateAvailable">{{ busy ? '正在保存…' : dialogMode === 'edit' ? '保存修改' : '保存资源' }}</button>
        </footer>
      </form>
    </section>
  </div>
</template>
