<script setup lang="ts">
import { computed } from 'vue';
import { RouterLink, useRoute } from 'vue-router';
import { useWorkspaceStore } from '../stores/workspace';
import { searchWorkspace } from '../domain/search/workspace-search.mjs';

const route = useRoute();
const store = useWorkspaceStore();
const query = computed(() => typeof route.query.q === 'string' ? route.query.q.trim() : '');
const results = computed(() => searchWorkspace(store.workspace, query.value));

const typeLabels: Record<string, string> = {
  note: '知识卡片',
  resource: '资源收藏',
  record: '日常记录',
};
const typeIcons: Record<string, string> = {
  note: '▤',
  resource: '↗',
  record: '☷',
};
</script>

<template>
  <div class="page-stack search-page">
    <section class="page-intro">
      <div><span class="overline">WORKSPACE SEARCH</span><h2>搜索工作区</h2><p>一次检索日常记录、知识卡片和资源收藏的标题与正文。</p></div>
    </section>

    <section class="panel">
      <div v-if="query" class="search-results-heading">
        <div><span class="overline">SEARCH RESULTS</span><h3>“{{ query }}”</h3></div>
        <span class="pill pill-muted">找到 {{ results.length }} 项</span>
      </div>
      <div v-else class="search-empty-state">
        <span aria-hidden="true">⌕</span>
        <h3>输入关键词开始搜索</h3>
        <p>支持搜索日常记录、知识卡片和资源收藏。知识库正文会先转换为纯文本再匹配。</p>
      </div>

      <div v-if="query && results.length" class="workspace-search-results">
        <RouterLink v-for="item in results" :key="`${item.type}:${item.id}`" :to="item.target" class="workspace-search-result">
          <span class="workspace-search-icon" aria-hidden="true">{{ typeIcons[item.type] || '⌕' }}</span>
          <span class="workspace-search-copy">
            <strong>{{ item.title }}</strong>
            <small>{{ typeLabels[item.type] }} · {{ item.label }}</small>
            <p>{{ item.excerpt || '没有补充摘要。' }}</p>
          </span>
          <span class="workspace-search-open">打开 →</span>
        </RouterLink>
      </div>
      <div v-else-if="query" class="search-empty-state">
        <span aria-hidden="true">⌕</span>
        <h3>没有找到匹配内容</h3>
        <p>试试更短的关键词，或检查记录、知识卡片和资源收藏中的其他词语。</p>
      </div>
    </section>
  </div>
</template>

<style scoped>
.search-results-heading{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:14px}
.search-results-heading h3{margin:4px 0 0;font-size:18px;overflow-wrap:anywhere}
.workspace-search-results{display:grid;gap:8px}
.workspace-search-result{display:flex;align-items:center;gap:13px;min-width:0;padding:14px;border:1px solid var(--line);border-radius:12px;background:#fff;color:var(--ink);transition:border-color .15s,background .15s}
.workspace-search-result:hover{border-color:#b9d4c2;background:#fbfdfb;text-decoration:none}
.workspace-search-icon{display:grid;place-items:center;width:38px;height:38px;flex:none;border-radius:11px;background:var(--green-soft);color:var(--green);font-size:18px}
.workspace-search-copy{display:grid;gap:4px;min-width:0;flex:1}
.workspace-search-copy strong{font-size:13px;overflow-wrap:anywhere}
.workspace-search-copy small{font-size:10px;color:var(--muted)}
.workspace-search-copy p{margin:2px 0 0;color:#65736a;font-size:11px;line-height:1.65;overflow-wrap:anywhere}
.workspace-search-open{flex:none;color:var(--green);font-size:10px;font-weight:650}
.search-empty-state{display:grid;justify-items:center;text-align:center;gap:8px;padding:42px 18px}
.search-empty-state>span{font-size:28px;color:#76a184}
.search-empty-state h3{margin:0;font-size:15px}
.search-empty-state p{max-width:460px;margin:0;color:var(--muted);font-size:11px;line-height:1.7}
@media(max-width:600px){.workspace-search-result{align-items:flex-start;padding:11px}.workspace-search-icon{width:32px;height:32px}.workspace-search-open{display:none}.search-results-heading{align-items:flex-start;flex-direction:column}}
</style>
