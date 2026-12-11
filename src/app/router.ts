import { createRouter, createWebHashHistory } from 'vue-router';
import DashboardView from '../views/DashboardView.vue';
import RecordsView from '../views/RecordsView.vue';
import CollectionView from '../views/CollectionView.vue';
import ResourcesView from '../views/ResourcesView.vue';
import KnowledgeView from '../views/KnowledgeView.vue';
import LedgerView from '../views/LedgerView.vue';
import SettingsView from '../views/SettingsView.vue';
import SearchView from '../views/SearchView.vue';

export const router = createRouter({
  history: createWebHashHistory(import.meta.env.BASE_URL),
  routes: [
    { path: '/', name: 'dashboard', component: DashboardView, meta: { title: '总览' } },
    { path: '/records', name: 'records', component: RecordsView, meta: { title: '日常记录' } },
    { path: '/resources', name: 'resources', component: ResourcesView, meta: { title: '资源收藏' } },
    { path: '/knowledge', name: 'knowledge', component: KnowledgeView, meta: { title: '知识库' } },
    { path: '/ledger', name: 'ledger', component: LedgerView, meta: { title: '记账' } },
    { path: '/settings', name: 'settings', component: SettingsView, meta: { title: '设置与数据' } },
    { path: '/search', name: 'search', component: SearchView, meta: { title: '搜索结果' } },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
  scrollBehavior: () => ({ top: 0 }),
});

export default router;
