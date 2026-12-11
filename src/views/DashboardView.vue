<script setup lang="ts">
import { computed } from 'vue';
import { RouterLink } from 'vue-router';
import { useWorkspaceStore } from '../stores/workspace';

const store = useWorkspaceStore();
const displayName = computed(() => String(store.workspace.profileName || '朋友').trim() || '朋友');
const legacyHref = `${import.meta.env.BASE_URL}legacy/`;
const cards = [
  { key: 'records', title: '日常记录', desc: '工作 · 学习 · 生活', to: '/records', icon: '☷' },
  { key: 'transactions', title: '记账', desc: '收支明细与历史快照', to: '/ledger', icon: '¥' },
  { key: 'resources', title: '资源收藏', desc: '链接 · 分类 · 标签', to: '/resources', icon: '↗' },
  { key: 'notes', title: '知识库', desc: '知识卡片与附件引用', to: '/knowledge', icon: '▤' },
] as const;
const domainActions = [
  { name: '工作', description: '项目、任务、会议与协作过程', icon: '▣', tone: 'work' },
  { name: '学习', description: '理解、练习、阅读与新知', icon: '⌘', tone: 'study' },
  { name: '生活', description: '日常安排、体验与个人目标', icon: '☼', tone: 'life' },
] as const;
const mondayKey = computed(() => {
  const date = new Date();
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() - (date.getDay() + 6) % 7);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
});
const weekRecords = computed(() => store.workspace.records.filter((record) => record.date >= mondayKey.value));
const weekMinutes = computed(() => weekRecords.value.reduce((total, record) => total + (Number(record.minutes) || 0), 0));
const domainCounts = computed(() => ({
  工作: weekRecords.value.filter((record) => (record.domain || '学习') === '工作').length,
  学习: weekRecords.value.filter((record) => (record.domain || '学习') === '学习').length,
  生活: weekRecords.value.filter((record) => (record.domain || '学习') === '生活').length,
}));
const weekHoursLabel = computed(() => {
  const hours = Math.floor(weekMinutes.value / 60);
  const minutes = weekMinutes.value % 60;
  return minutes ? (weekMinutes.value / 60).toFixed(1) : String(hours);
});
const lastRecords = computed(() => [...store.workspace.records].sort((a, b) => b.date.localeCompare(a.date) || String(b.createdAt || '').localeCompare(String(a.createdAt || ''))).slice(0, 5));
const displayDate = (value: string) => new Intl.DateTimeFormat('zh-CN', { month: 'short', day: 'numeric' }).format(new Date(`${value}T12:00:00`));
</script>

<template>
  <div class="page-stack">
    <section class="welcome-panel">
      <div>
        <span class="overline">YOUR PERSONAL WORKSPACE</span>
        <h2>{{ displayName }}，让重要的事情，有处可循。</h2>
        <p>数据已在新架构中建立独立副本，旧版完整功能仍保留为兼容入口。模块将逐步迁移，迁移完成前不会关闭旧版能力。</p>
        <a class="button button-light" :href="legacyHref">打开 V21.2.10 完整工作台 <span>↗</span></a>
      </div>
      <div class="welcome-orbit" aria-hidden="true"><span>知</span><i></i><b></b></div>
    </section>

    <div v-if="store.legacyUpdateAvailable" class="notice-panel warning-panel">
      <div><b>检测到旧版数据有更新</b><p>旧版工作台保存的数据与新架构副本不同。请先在旧版完成操作，再选择导入最新快照；新架构不会自动覆盖。</p></div>
      <RouterLink to="/settings" class="text-link">前往数据迁移 →</RouterLink>
    </div>

    <section class="dashboard-weekly-strip" aria-label="本周概览">
      <article><span>本周记录</span><strong>{{ weekRecords.length }}</strong><small>自周一以来</small></article>
      <article><span>本周投入</span><strong>{{ weekHoursLabel }}<em> 小时</em></strong><small>工作、学习与生活</small></article>
      <article><span>知识卡片</span><strong>{{ store.counts.notes }}</strong><small>沉淀经验与方法</small></article>
      <article><span>资源收藏</span><strong>{{ store.counts.resources }}</strong><small>资料、工具与链接</small></article>
    </section>

    <section>
      <div class="section-heading"><div><span class="overline">WORK · LEARN · LIVE</span><h3>三个生活领域</h3></div><RouterLink to="/records" class="text-link">记录总览 →</RouterLink></div>
      <div class="dashboard-domain-grid">
        <RouterLink v-for="domain in domainActions" :key="domain.name" class="dashboard-domain-card" :class="`tone-${domain.tone}`" :to="{ name: 'records', query: { create: domain.name } }">
          <span class="dashboard-domain-icon">{{ domain.icon }}</span>
          <span class="dashboard-domain-count">本周 {{ domainCounts[domain.name] }} 条</span>
          <strong>{{ domain.name }}</strong>
          <small>{{ domain.description }}</small>
          <b>记录{{ domain.name }}进展 ↗</b>
        </RouterLink>
      </div>
    </section>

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


<style scoped>
.dashboard-weekly-strip{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px}
.dashboard-weekly-strip article{display:grid;gap:5px;padding:14px 16px;border:1px solid #e5ebe6;border-radius:12px;background:#fff}
.dashboard-weekly-strip span,.dashboard-weekly-strip small{font-size:10px;color:#829087}
.dashboard-weekly-strip strong{font-size:22px;line-height:1.2;color:#2d4939;font-variant-numeric:tabular-nums}
.dashboard-weekly-strip em{font-size:11px;font-style:normal;font-weight:500;color:#75847b}
.dashboard-domain-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}
.dashboard-domain-card{display:grid;grid-template-columns:auto 1fr;align-items:center;gap:5px 10px;min-height:130px;padding:16px;border:1px solid #e4ebe5;border-radius:13px;background:#fff;color:#334239;box-shadow:0 6px 22px rgba(30,53,41,.035)}
.dashboard-domain-card:hover{text-decoration:none;transform:translateY(-1px);border-color:#cbdacf}
.dashboard-domain-icon{grid-row:span 2;display:grid;place-items:center;width:34px;height:34px;border-radius:11px;font-size:18px}
.dashboard-domain-count{justify-self:end;font-size:10px;color:#87948c}
.dashboard-domain-card strong{font-size:15px}
.dashboard-domain-card small{grid-column:1/-1;color:#839087;font-size:10px;line-height:1.5}
.dashboard-domain-card>b{grid-column:1/-1;margin-top:5px;color:#3b7652;font-size:10px}
.tone-work .dashboard-domain-icon{background:#edf5ef;color:#4e815e}
.tone-study .dashboard-domain-icon{background:#eff2f9;color:#647da9}
.tone-life .dashboard-domain-icon{background:#fbf3e8;color:#a77a42}
@media(max-width:850px){.dashboard-weekly-strip{grid-template-columns:repeat(2,minmax(0,1fr))}.dashboard-domain-grid{grid-template-columns:1fr}}
@media(max-width:540px){.dashboard-weekly-strip article{padding:11px}.dashboard-weekly-strip strong{font-size:19px}.dashboard-domain-card{min-height:112px}}
</style>
