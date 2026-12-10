<script setup lang="ts">
import { computed } from 'vue';
import { RouterLink } from 'vue-router';
import { useWorkspaceStore } from '../stores/workspace';

const store = useWorkspaceStore();
const legacyHref = `${import.meta.env.BASE_URL}legacy/`;
const cards = [
  { key: 'records', title: '日常记录', desc: '工作 · 学习 · 生活', to: '/records', icon: '☷' },
  { key: 'transactions', title: '记账', desc: '收支明细与历史快照', to: '/ledger', icon: '¥' },
  { key: 'resources', title: '资源收藏', desc: '链接 · 分类 · 标签', to: '/resources', icon: '↗' },
  { key: 'notes', title: '知识库', desc: '知识卡片与附件引用', to: '/knowledge', icon: '▤' },
] as const;
const lastRecords = computed(() => [...store.workspace.records].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5));
const displayDate = (value: string) => new Intl.DateTimeFormat('zh-CN', { month: 'short', day: 'numeric' }).format(new Date(`${value}T12:00:00`));
</script>

<template>
  <div class="page-stack">
    <section class="welcome-panel">
      <div>
        <span class="overline">YOUR PERSONAL WORKSPACE</span>
        <h2>让重要的事情，有处可循。</h2>
        <p>数据已在新架构中建立独立副本，旧版完整功能仍保留为兼容入口。模块将逐步迁移，迁移完成前不会关闭旧版能力。</p>
        <a class="button button-light" :href="legacyHref">打开 V21.2.10 完整工作台 <span>↗</span></a>
      </div>
      <div class="welcome-orbit" aria-hidden="true"><span>知</span><i></i><b></b></div>
    </section>

    <div v-if="store.legacyUpdateAvailable" class="notice-panel warning-panel">
      <div><b>检测到旧版数据有更新</b><p>旧版工作台保存的数据与新架构副本不同。请先在旧版完成操作，再选择导入最新快照；新架构不会自动覆盖。</p></div>
      <RouterLink to="/settings" class="text-link">前往数据迁移 →</RouterLink>
    </div>

    <section>
      <div class="section-heading"><div><span class="overline">WORKSPACE OVERVIEW</span><h3>个人工作区</h3></div><RouterLink to="/settings" class="text-link">数据管理 →</RouterLink></div>
      <div class="metric-grid">
        <RouterLink v-for="card in cards" :key="card.key" :to="card.to" class="metric-card">
          <span class="metric-icon">{{ card.icon }}</span>
          <strong class="metric-count">{{ store.counts[card.key] }}</strong>
          <b>{{ card.title }}</b><small>{{ card.desc }}</small>
        </RouterLink>
      </div>
    </section>

    <section class="content-panel">
      <div class="section-heading"><div><span class="overline">RECENT ACTIVITY</span><h3>最近的日常记录</h3></div><RouterLink to="/records" class="text-link">查看全部 →</RouterLink></div>
      <div v-if="lastRecords.length" class="record-list">
        <div v-for="record in lastRecords" :key="record.id" class="record-row">
          <div class="record-date"><b>{{ displayDate(record.date) }}</b><small>{{ record.domain }}</small></div>
          <div class="record-main"><strong>{{ record.title }}</strong><p>{{ record.content || record.next || '暂无正文' }}</p></div>
          <span class="record-minutes">{{ record.minutes }} 分钟</span>
        </div>
      </div>
      <div v-else class="empty-state"><span>✦</span><b>暂时还没有记录</b><p>导入旧版工作区后，记录会显示在这里。</p></div>
    </section>

    <section class="migration-strip">
      <div><b>数据迁移按阶段进行</b><p>旧版功能、数据、附件和备份入口均已保留；新版本先建立类型安全的数据层与同步边界。</p></div>
      <RouterLink to="/settings" class="button button-outline">查看迁移状态</RouterLink>
    </section>
  </div>
</template>
