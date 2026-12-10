<script setup lang="ts">
import { computed } from 'vue';
import DOMPurify from 'dompurify';
import { useWorkspaceStore } from '../stores/workspace';
import type { KnowledgeNote, ResourceItem, DailyRecord } from '../domain/workspace/types';

type CollectionKey = 'records' | 'resources' | 'notes';
const props = defineProps<{ collection: CollectionKey; title: string; description: string }>();
const store = useWorkspaceStore();
const legacyHref = `${import.meta.env.BASE_URL}legacy/`;
const rows = computed(() => store.workspace[props.collection] as Array<DailyRecord | ResourceItem | KnowledgeNote>);
const safeHtml = (value: string) => DOMPurify.sanitize(value, {
  USE_PROFILES: { html: true },
  FORBID_TAGS: ['style', 'script', 'iframe', 'object', 'embed', 'form'],
  FORBID_ATTR: ['onerror', 'onclick', 'onload'],
});
const resourceUrl = (item: ResourceItem) => {
  try {
    const url = new URL(item.url);
    return ['http:', 'https:'].includes(url.protocol) ? url.href : '';
  } catch { return ''; }
};
</script>

<template>
  <div class="page-stack">
    <section class="page-intro">
      <div><span class="overline">{{ collection.toUpperCase() }}</span><h2>{{ title }}</h2><p>{{ description }}</p></div>
      <a :href="legacyHref" class="button button-primary">在完整旧版中管理 <span>↗</span></a>
    </section>
    <div class="notice-panel"><b>阶段一 · 只读兼容视图</b><p>当前页面从独立 IndexedDB 工作区读取数据。新增、编辑、删除、富文本、筛选和附件操作仍由旧版完整模块提供，避免在功能迁移完成前产生双写和数据分叉。</p></div>
    <section class="content-panel">
      <div class="list-toolbar"><div><b>{{ title }}清单</b><small>共 {{ rows.length }} 条</small></div><a :href="legacyHref" class="text-link">进入完整功能 →</a></div>
      <div v-if="rows.length" class="collection-list">
        <article v-for="row in rows" :key="row.id" class="collection-item">
          <template v-if="collection === 'records'">
            <div class="item-meta"><span>{{ (row as DailyRecord).date }}</span><span>{{ (row as DailyRecord).domain }}</span><span>{{ (row as DailyRecord).minutes }} 分钟</span></div>
            <h3>{{ row.title }}</h3><p>{{ (row as DailyRecord).content || (row as DailyRecord).next || '暂无正文' }}</p>
          </template>
          <template v-else-if="collection === 'resources'">
            <div class="item-meta"><span>{{ (row as ResourceItem).category }}</span><span v-if="(row as ResourceItem).tag">{{ (row as ResourceItem).tag }}</span></div>
            <h3>{{ row.title }}</h3><p>{{ (row as ResourceItem).desc || (row as ResourceItem).url }}</p>
            <a v-if="resourceUrl(row as ResourceItem)" :href="resourceUrl(row as ResourceItem)" target="_blank" rel="noopener noreferrer" class="text-link">打开资源 ↗</a>
          </template>
          <template v-else>
            <div class="item-meta"><span>{{ (row as KnowledgeNote).category }}</span></div>
            <h3>{{ row.title }}</h3>
            <div class="note-preview" v-html="safeHtml((row as KnowledgeNote).content)"></div>
          </template>
        </article>
      </div>
      <div v-else class="empty-state"><span>✦</span><b>暂无{{ title }}</b><p>当前本地工作区没有可展示的数据。</p><a :href="legacyHref" class="text-link">打开旧版完整工作台 →</a></div>
    </section>
  </div>
</template>
