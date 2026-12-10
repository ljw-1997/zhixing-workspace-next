<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount } from 'vue';
import { RouterLink, RouterView, useRoute } from 'vue-router';
import { useWorkspaceStore } from './stores/workspace';
import { startWorkspaceSyncCoordinator, workspaceSyncState } from './services/workspaceSyncCoordinator';

const store = useWorkspaceStore();
const syncState = workspaceSyncState;
let stopSyncCoordinator: (() => void) | null = null;
const route = useRoute();
const legacyHref = `${import.meta.env.BASE_URL}legacy/`;
const pageTitle = computed(() => String(route.meta.title || '知行台'));

const groups = [
  { label: '工作台', items: [{ to: '/', label: '总览', icon: '▦' }, { to: '/records', label: '日常记录', icon: '☷' }, { to: '/ledger', label: '记账', icon: '¥' }] },
  { label: '个人资产', items: [{ to: '/resources', label: '资源收藏', icon: '↗' }, { to: '/knowledge', label: '知识库', icon: '▤' }] },
  { label: '账户与数据', items: [{ to: '/settings', label: '设置与数据', icon: '⚙' }] },
];

onMounted(async () => {
  await store.init();
  stopSyncCoordinator = startWorkspaceSyncCoordinator(store);
});
onBeforeUnmount(() => { stopSyncCoordinator?.(); stopSyncCoordinator = null; });
</script>

<template>
  <div class="app-frame">
    <aside class="sidebar">
      <RouterLink to="/" class="brand" aria-label="知行台总览">
        <span class="brand-mark">知</span>
        <span><strong>知行台</strong><small>WORK · LEARN · LIVE</small></span>
      </RouterLink>
      <nav class="nav-groups" aria-label="主导航">
        <section v-for="group in groups" :key="group.label" class="nav-group">
          <p class="nav-label">{{ group.label }}</p>
          <RouterLink v-for="item in group.items" :key="item.to" :to="item.to" class="nav-item" active-class="active" :exact-active-class="item.to === '/' ? 'active' : ''">
            <span class="nav-icon">{{ item.icon }}</span>{{ item.label }}
          </RouterLink>
        </section>
      </nav>
      <div class="sidebar-foot">
        <a :href="legacyHref" class="legacy-link"><span>↗</span><span><b>完整旧版工作台</b><small>V21.2.10 · 功能兼容入口</small></span></a>
        <p class="sidebar-note"><i></i>本地数据优先 · 离线可用</p>
      </div>
    </aside>

    <main class="main-shell">
      <header class="topbar">
        <div><span class="eyebrow">知行台 / WORKSPACE</span><h1>{{ pageTitle }}</h1></div>
        <div class="topbar-status" :title="syncState.message">
          <span class="status-dot" :class="store.recoveryRequired || syncState.externalChange || syncState.remoteChanged ? 'warning' : syncState.connection === 'connected' ? 'ready' : ''"></span>
          <span>{{ store.recoveryRequired ? '数据恢复保护' : syncState.externalChange ? '检测到标签页更新' : syncState.remoteChanged ? '云端版本变化' : syncState.localDirty ? '本地待推送' : syncState.connection === 'connected' ? '云端监听在线' : syncState.connection === 'signed-out' ? '本地工作区' : '同步协调中' }}</span>
        </div>
      </header>
      <div v-if="store.loading && !store.initialized" class="loading-panel">正在安全读取本地工作区…</div>
      <template v-else>
        <div v-if="store.error" class="error-panel" role="alert">
          <b>工作区提示</b><p>{{ store.error }}</p>
          <a :href="legacyHref">打开旧版完整工作台</a>
        </div>
        <div v-if="store.legacyMirrorError" class="error-panel" role="alert">
          <b>兼容入口同步提示</b><p>{{ store.legacyMirrorError }}</p>
        </div>
        <RouterView />
      </template>
      <footer class="app-footer"><span>知行台 · 新架构阶段一</span><span>Vue 3 · TypeScript · IndexedDB</span></footer>
    </main>
  </div>
</template>
