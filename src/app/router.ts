import { createRouter, createWebHashHistory } from 'vue-router';
import DashboardView from '../views/DashboardView.vue';
import CollectionView from '../views/CollectionView.vue';
import LedgerView from '../views/LedgerView.vue';
import SettingsView from '../views/SettingsView.vue';

export const router = createRouter({
  history: createWebHashHistory(import.meta.env.BASE_URL),
  routes: [
    { path: '/', name: 'dashboard', component: DashboardView, meta: { title: '总览' } },
    { path: '/records', name: 'records', component: CollectionView, props: { collection: 'records', title: '日常记录', description: '按日期、领域和时长查看工作、学习与生活记录。' }, meta: { title: '日常记录' } },
    { path: '/resources', name: 'resources', component: CollectionView, props: { collection: 'resources', title: '资源收藏', description: '集中查看外部链接、资源分类与标签。' }, meta: { title: '资源收藏' } },
    { path: '/knowledge', name: 'knowledge', component: CollectionView, props: { collection: 'notes', title: '知识库', description: '查看知识卡片内容；富文本编辑和附件管理暂由旧版兼容模块承接。' }, meta: { title: '知识库' } },
    { path: '/ledger', name: 'ledger', component: LedgerView, meta: { title: '记账' } },
    { path: '/settings', name: 'settings', component: SettingsView, meta: { title: '设置与数据' } },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
  scrollBehavior: () => ({ top: 0 }),
});

export default router;
