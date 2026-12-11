<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref, watch } from 'vue';
import { RouterLink, RouterView, useRoute, useRouter } from 'vue-router';
import { useWorkspaceStore } from './stores/workspace';
import RecoveryRequiredView from './views/RecoveryRequiredView.vue';
import { markPasswordRecoveryStarted, startWorkspaceSyncCoordinator, workspaceSyncState } from './services/workspaceSyncCoordinator';

const store = useWorkspaceStore();
const syncState = workspaceSyncState;
let stopSyncCoordinator: (() => void) | null = null;
const route = useRoute();
const router = useRouter();
const searchText = ref('');
const profileInitial = computed(() => String(store.workspace.profileName || '我').trim().slice(0, 1) || '我');
const legacyHref = `${import.meta.env.BASE_URL}legacy/`;
const pageTitle = computed(() => String(route.meta.title || '知行台'));

watch(() => syncState.value.passwordRecovery, (recovery) => {
  if (recovery && route.name !== 'settings') void router.replace({ name: 'settings' });
});


watch(() => route.query.q, (value) => {
  searchText.value = typeof value === 'string' ? value : '';
}, { immediate: true });

function submitGlobalSearch() {
  const query = searchText.value.trim();
  void router.push({ name: 'search', query: query ? { q: query } : {} });
}


const groups = [
  { label: '工作台', items: [{ to: '/', label: '总览', icon: '▦' }, { to: '/records', label: '日常记录', icon: '☷' }, { to: '/ledger', label: '记账', icon: '¥' }] },
  { label: '个人资产', items: [{ to: '/resources', label: '资源收藏', icon: '↗' }, { to: '/knowledge', label: '知识库', icon: '▤' }] },
  { label: '账户与数据', items: [{ to: '/settings', label: '设置与数据', icon: '⚙' }] },
];

onMounted(async () => {
  try {
    const callbackUrl = new URL(window.location.href);
    if (callbackUrl.searchParams.get('zhixing_auth') === 'recovery') {
      markPasswordRecoveryStarted();
      callbackUrl.searchParams.delete('zhixing_auth');
      window.history.replaceState(window.history.state, '', callbackUrl.toString());
    }
  } catch { /* A malformed recovery marker must not block local workspace startup. */ }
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
        <div class="topbar-heading"><span class="eyebrow">知行台 / WORKSPACE</span><h1>{{ pageTitle }}</h1></div>
        <div class="topbar-actions">
          <form v-if="!store.recoveryRequired" class="app-global-search" role="search" @submit.prevent="submitGlobalSearch">
            <span aria-hidden="true">⌕</span>
            <input v-model="searchText" type="search" aria-label="搜索整个工作区" placeholder="搜索记录、知识卡片、资源…" />
            <button type="submit">搜索</button>
          </form>
          <div class="topbar-status" :title="syncState.message">
            <span class="status-dot" :class="store.recoveryRequired || syncState.externalChange || syncState.remoteChanged ? 'warning' : syncState.connection === 'connected' ? 'ready' : ''"></span>
            <span>{{ store.recoveryRequired ? '数据恢复保护' : syncState.externalChange ? '检测到标签页更新' : syncState.remoteChanged ? '云端版本变化' : syncState.localDirty ? '本地待推送' : syncState.connection === 'connected' ? '云端监听在线' : syncState.connection === 'signed-out' ? '本地工作区' : '同步协调中' }}</span>
          </div>
          <span class="app-profile-avatar" :title="store.workspace.profileName || '个人称呼'" aria-label="个人称呼">{{ profileInitial }}</span>
        </div>
      </header>
      <div v-if="store.loading && !store.initialized" class="loading-panel">正在安全读取本地工作区…</div>
      <template v-else>
        <RecoveryRequiredView v-if="store.recoveryRequired" />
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
      </template>
      <footer class="app-footer"><span>知行台 · 新架构阶段一</span><span>Vue 3 · TypeScript · IndexedDB</span></footer>
    </main>
  </div>
</template>


<style scoped>
.topbar-heading{min-width:0}
.topbar-actions{display:flex;align-items:center;justify-content:flex-end;gap:10px;min-width:0}
.app-global-search{display:flex;align-items:center;gap:8px;width:min(360px,30vw);min-width:190px;padding:7px 9px 7px 12px;border:1px solid var(--line);border-radius:999px;background:#fff;color:#839087}
.app-global-search>span{font-size:19px;line-height:1}
.app-global-search input{width:100%;min-width:0;flex:1;border:0;outline:0;background:transparent;color:var(--ink);font-size:11px}
.app-global-search input::-webkit-search-cancel-button{cursor:pointer}
.app-global-search button{flex:none;border:0;border-radius:999px;padding:6px 10px;background:var(--green-soft);color:var(--green);font-size:10px;font-weight:650;cursor:pointer}
.app-global-search button:hover{background:#dceee2}
.app-profile-avatar{display:grid;place-items:center;width:34px;height:34px;flex:none;border-radius:50%;border:1px solid #d7e5da;background:#edf5ee;color:#286d4c;font-size:13px;font-weight:700}
@media(max-width:1100px){.app-global-search{width:240px;min-width:150px}}
@media(max-width:760px){.topbar{height:auto;min-height:0;align-items:flex-start;flex-direction:column;gap:13px;padding:20px 0}.topbar-actions{width:100%;justify-content:space-between}.app-global-search{width:auto;min-width:0;flex:1}.topbar-status{white-space:nowrap}.app-profile-avatar{width:32px;height:32px}}
</style>
