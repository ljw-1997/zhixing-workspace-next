<script setup lang="ts">
import { computed } from 'vue';
import { useWorkspaceStore } from '../stores/workspace';

const store = useWorkspaceStore();
const legacyHref = `${import.meta.env.BASE_URL}legacy/`;
const totals = computed(() => {
  let income = 0n;
  let expense = 0n;
  for (const item of store.workspace.ledgerTransactions) {
    const value = BigInt(item.amountCents);
    if (item.type === 'income') income += value;
    else expense += value;
  }
  return { income, expense, net: income - expense };
});
function money(cents: bigint): string {
  const sign = cents < 0n ? '-' : '';
  const absolute = cents < 0n ? -cents : cents;
  const yuan = absolute / 100n;
  const fen = String(absolute % 100n).padStart(2, '0');
  return `${sign}¥${new Intl.NumberFormat('zh-CN').format(Number(yuan))}.${fen}`;
}
</script>

<template>
  <div class="page-stack">
    <section class="page-intro"><div><span class="overline">LEDGER</span><h2>记账</h2><p>金额沿用旧版整数分存储规则，历史人员、事项与类别名称快照保持独立。</p></div><a :href="legacyHref" class="button button-primary">管理记账 <span>↗</span></a></section>
    <div class="metric-grid ledger-metrics">
      <div class="metric-card"><span class="metric-label">累计收入</span><strong class="money-in">{{ money(totals.income) }}</strong><small>收入合计</small></div>
      <div class="metric-card"><span class="metric-label">累计支出</span><strong class="money-out">{{ money(totals.expense) }}</strong><small>支出合计</small></div>
      <div class="metric-card"><span class="metric-label">收支结余</span><strong>{{ money(totals.net) }}</strong><small>收入减支出</small></div>
    </div>
    <section class="content-panel">
      <div class="list-toolbar"><div><b>最近交易</b><small>共 {{ store.workspace.ledgerTransactions.length }} 条</small></div><a :href="legacyHref" class="text-link">完整统计与筛选 →</a></div>
      <div v-if="store.workspace.ledgerTransactions.length" class="collection-list">
        <article v-for="item in [...store.workspace.ledgerTransactions].sort((a,b) => b.date.localeCompare(a.date)).slice(0,30)" :key="item.id" class="ledger-row">
          <div><strong>{{ item.itemName }}</strong><p>{{ item.date }} · {{ item.personName }} · {{ item.categoryName }}</p><small v-if="item.note">{{ item.note }}</small></div>
          <b :class="item.type === 'income' ? 'money-in' : 'money-out'">{{ item.type === 'income' ? '+' : '−' }}{{ money(BigInt(item.amountCents)) }}</b>
        </article>
      </div>
      <div v-else class="empty-state"><span>¥</span><b>暂无交易记录</b><p>导入旧版数据后，记账汇总会自动计算。</p></div>
    </section>
    <p class="helper-text">注意：此页的汇总仅基于当前 IndexedDB 工作区副本；完整的日期筛选、人员筛选、类别统计及历史交易管理仍在旧版兼容入口中。</p>
  </div>
</template>
