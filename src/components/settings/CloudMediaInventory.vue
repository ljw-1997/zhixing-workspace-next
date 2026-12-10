<script setup lang="ts">
import { ref, watch } from 'vue';
import { inspectCloudMediaRepository, type CloudMediaInventoryReport } from '../../services/cloudMediaRepository';

const props = defineProps<{ ownerId: string }>();
const report = ref<CloudMediaInventoryReport | null>(null);
const busy = ref(false);
const error = ref('');
let scanEpoch = 0;

function formatBytes(value: number): string {
  const bytes = Math.max(0, Number(value) || 0);
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

function formatDate(value: string): string {
  if (!value) return '暂无';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

async function scanCloudMedia() {
  if (!props.ownerId || busy.value) return;
  const requestEpoch = ++scanEpoch;
  const requestedOwner = props.ownerId;
  busy.value = true;
  error.value = '';
  try {
    const result = await inspectCloudMediaRepository();
    if (requestEpoch === scanEpoch && props.ownerId === requestedOwner) report.value = result;
  } catch (cause) {
    if (requestEpoch === scanEpoch && props.ownerId === requestedOwner) {
      report.value = null;
      error.value = (cause as Error).message || '云端媒体盘点失败。';
    }
  } finally {
    if (requestEpoch === scanEpoch) busy.value = false;
  }
}

watch(() => props.ownerId, () => {
  scanEpoch += 1;
  report.value = null;
  busy.value = false;
  error.value = '';
});
</script>

<template>
  <section class="panel panel-subtle cloud-media-inventory">
    <div class="panel-heading">
      <div><p class="eyebrow">PRIVATE STORAGE / READ ONLY</p><h3>云端媒体对象盘点</h3></div>
      <span class="pill" :class="report?.scanComplete ? 'pill-green' : 'pill-muted'">
        {{ report ? (report.scanComplete ? '扫描完整' : '引用信息不完整') : '尚未扫描' }}
      </span>
    </div>
    <p class="muted">只读取当前登录账号在私有 knowledge-media Bucket 中的对象列表，并合并本地工作区、云端工作区、Dexie 恢复快照、两套撤销队列、活动编辑器、跨标签页媒体租约，以及新版媒体同步的待核验队列。每页最多 100 项，最多遍历 200,000 个文件和 250,000 个目录项。不会上传、移动、删除或同步任何对象。</p>

    <div v-if="!ownerId" class="inline-warning">请先在上方登录 Supabase 账号，再执行云端媒体盘点。</div>
    <div class="button-row">
      <button class="button button-secondary" :disabled="!ownerId || busy" @click="scanCloudMedia">
        {{ busy ? '正在读取 Storage…' : (report ? '重新扫描云端媒体' : '扫描云端媒体') }}
      </button>
      <span v-if="report" class="small-note">最近扫描：{{ formatDate(report.scannedAt) }}</span>
    </div>

    <template v-if="report">
      <div class="metric-grid">
        <div><strong>{{ report.totalObjects }}</strong><span>云端对象</span></div>
        <div><strong>{{ formatBytes(report.totalBytes) }}</strong><span>云端占用</span></div>
        <div><strong>{{ report.referencedObjects }}</strong><span>已识别引用对象</span></div>
        <div><strong>{{ report.reviewAsUnusedObjects }}</strong><span>未发现引用（待复核）</span></div>
      </div>
      <p class="small-note">当前云端 revision：{{ report.remoteRevision ?? '尚无记录' }}；云端更新时间：{{ formatDate(report.remoteUpdatedAt) }}；本地工作区更新时间：{{ formatDate(report.localUpdatedAt) }}。</p>
      <p v-if="report.pendingCleanupObjects" class="inline-warning">旧版同步模块的待清理队列中还有 {{ report.pendingCleanupObjects }} 个对象路径。此处只报告队列状态，不会代替旧版模块执行重试或删除。</p>
      <p v-if="report.pendingReconciliationEntries === null" class="inline-warning">新版媒体待核验队列无法完整读取。为避免漏报，当前扫描已标记为不完整；请先处理扫描问题后重试。</p>
      <p v-else-if="report.pendingReconciliationEntries" class="inline-warning">
        新版媒体待核验队列有 {{ report.pendingReconciliationEntries }} 条记录；
        <template v-if="report.pendingReconciliationPresentObjects !== null">
          {{ report.pendingReconciliationPresentObjects }} 个对象已出现在 Storage，
          {{ report.pendingReconciliationMissingObjects }} 个对象暂未出现在 Storage 列表。
        </template>
        这里只做只读核对，不会清除队列或删除对象。
      </p>
      <p v-if="!report.scanComplete" class="inline-warning">本次引用扫描不完整。为避免误删，所有“未发现引用”对象均不会被列为待复核候选。请先处理以下问题，再重新扫描。</p>
      <ul v-if="report.issues.length" class="small-note">
        <li v-for="issue in report.issues" :key="issue">{{ issue }}</li>
      </ul>
      <div v-if="report.entries.length" class="list-panel" aria-label="云端媒体对象清单">
        <div v-for="entry in report.entries.slice(0, 12)" :key="entry.path" class="list-row">
          <div>
            <h3>{{ entry.name }}</h3>
            <p>{{ entry.contentType }} · {{ formatBytes(entry.size) }}</p>
          </div>
          <small v-if="entry.referenced">
            已发现引用 · {{ entry.referenceCount }} 处
            <span v-if="entry.pendingReconciliation"> · 新版待核验记录</span>
            <span v-if="entry.pendingCleanup"> · 旧版待清理记录</span>
          </small>
          <small v-else-if="entry.pendingReconciliation">新版待核验记录 · 暂未发现引用</small>
          <small v-else-if="entry.pendingCleanup">旧版待清理队列 · 仍需复核</small>
          <small v-else-if="report.scanComplete">未发现引用 · 仅供人工复核</small>
          <small v-else>引用状态无法判定</small>
        </div>
        <p v-if="report.entries.length > 12" class="small-note">仅展示前 12 项，共 {{ report.entries.length }} 项。</p>
      </div>
      <p class="small-note">“未发现引用”不等于“可以删除”。恢复快照、撤销队列、活动编辑器、跨标签页租约和另一端工作区均纳入引用核对。新版待核验记录只是上传/提交过程的跟踪信息，不代表对象可以删除；此阶段只提供盘点，不提供删除操作。</p>
    </template>
    <p v-if="error" class="error-panel" role="alert">{{ error }}</p>
  </section>
</template>
