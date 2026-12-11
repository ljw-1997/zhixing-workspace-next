<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  inspectCloudMediaRepository,
  cleanupCloudMediaCandidates,
  type CloudMediaInventoryReport,
} from '../../services/cloudMediaRepository';
import {
  isEligibleCloudMediaCleanupCandidate,
  selectCloudMediaCleanupBatch,
} from '../../domain/media/cloud-media-utils.mjs';
import { workspaceSyncState } from '../../services/workspaceSyncCoordinator';

const props = defineProps<{ ownerId: string }>();
const report = ref<CloudMediaInventoryReport | null>(null);
const busy = ref(false);
const cleanupBusy = ref(false);
const error = ref('');
const cleanupNotice = ref('');
const cleanupError = ref('');
const syncState = workspaceSyncState;
let scanEpoch = 0;

const eligibleCount = computed(() => report.value?.entries
  .filter((entry) => isEligibleCloudMediaCleanupCandidate(entry)).length ?? 0);
const cleanupBatch = computed(() => report.value
  ? selectCloudMediaCleanupBatch(report.value.entries)
  : []);
const cleanupBatchBytes = computed(() => cleanupBatch.value.reduce((sum, entry) => sum + entry.size, 0));
const canCleanup = computed(() => {
  const current = syncState.value;
  const snapshot = report.value;
  return Boolean(
    props.ownerId
    && snapshot
    && snapshot.scanComplete
    && snapshot.ownerId.toLowerCase() === props.ownerId.toLowerCase()
    && snapshot.remoteRevision !== null
    && snapshot.localFingerprint
    && snapshot.localFingerprint === snapshot.remoteFingerprint
    && current.connection === 'connected'
    && current.userId.toLowerCase() === props.ownerId.toLowerCase()
    && current.remoteRevision === snapshot.remoteRevision
    && !current.localDirty
    && !current.remoteChanged
    && !current.externalChange
    && !current.passwordRecovery
    && cleanupBatch.value.length > 0
  );
});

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
  if (!props.ownerId || busy.value || cleanupBusy.value) return;
  const requestEpoch = ++scanEpoch;
  const requestedOwner = props.ownerId;
  busy.value = true;
  error.value = '';
  cleanupError.value = '';
  cleanupNotice.value = '';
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

async function cleanupCloudMedia() {
  const snapshot = report.value;
  if (!snapshot || !canCleanup.value || cleanupBusy.value || busy.value) return;
  const candidates = cleanupBatch.value;
  const confirmed = window.confirm(
    `即将永久删除当前账号目录中 ${candidates.length} 个附件（约 ${formatBytes(cleanupBatchBytes.value) }）。\n\n`
    + '这些对象已连续两次完整扫描确认未被工作区、恢复快照、撤销队列、编辑器、媒体租约或新版上传待核验队列引用；同一已确认的本地/云端 revision 下，首次确认无引用也已满 24 小时，Storage 元数据同时连续稳定至少 24 小时。旧版待清理队列只作为清理意图，不会绕过观察期。\n\n'
    + '删除后无法撤销。系统会在删除前再次核对账号、工作区 revision 与对象元数据。确定继续吗？',
  );
  if (!confirmed) return;

  cleanupBusy.value = true;
  cleanupError.value = '';
  cleanupNotice.value = '';
  try {
    const result = await cleanupCloudMediaCandidates({
      ownerId: snapshot.ownerId,
      remoteRevision: snapshot.remoteRevision as number,
      localFingerprint: snapshot.localFingerprint,
      remoteFingerprint: snapshot.remoteFingerprint,
      candidates,
    });
    report.value = result.report;
    if (result.verificationComplete) {
      cleanupNotice.value = result.deletedObjectsVerified
        ? `已核实删除 ${result.deletedObjectsVerified} 个对象，释放约 ${formatBytes(result.deletedBytesVerified)}。本次最多处理 100 个对象；剩余符合条件的对象可重新扫描后分批处理。${result.legacyQueueEntriesCleared ? ` 已从旧版待清理队列移除 ${result.legacyQueueEntriesCleared} 条已确认完成的路径。` : ''}`
        : '删除请求已完成，但复核未发现对象被删除。请查看最新扫描结果。';
      if (result.legacyQueueWarning) cleanupError.value = result.legacyQueueWarning;
    } else {
      cleanupError.value = `清理请求已提交，但最终复核未能确认全部结果：本次只核实 ${result.deletedObjectsVerified}/${result.requestedObjects} 个对象已不存在。请立即重新扫描；在完成核对前不要重复执行清理。`;
    }
  } catch (cause) {
    cleanupError.value = (cause as Error).message
      || '清理过程未能完成。由于网络错误可能发生在服务端处理之后，请重新扫描确认实际状态。';
    // Refresh the read-only report after a failed/ambiguous mutation response.
    try {
      const refreshed = await inspectCloudMediaRepository();
      if (props.ownerId.toLowerCase() === refreshed.ownerId.toLowerCase()) report.value = refreshed;
    } catch {
      cleanupError.value += ' 当前也无法完成复查；不要重复提交删除，请恢复网络后重新扫描。';
    }
  } finally {
    cleanupBusy.value = false;
  }
}

watch(() => props.ownerId, () => {
  scanEpoch += 1;
  report.value = null;
  busy.value = false;
  cleanupBusy.value = false;
  error.value = '';
  cleanupError.value = '';
  cleanupNotice.value = '';
});
</script>

<template>
  <section class="panel panel-subtle cloud-media-inventory">
    <div class="panel-heading">
      <div><p class="eyebrow">PRIVATE STORAGE / SAFE MAINTENANCE</p><h3>云端媒体对象盘点与清理</h3></div>
      <span class="pill" :class="report?.scanComplete ? 'pill-green' : 'pill-muted'">
        {{ report ? (report.scanComplete ? '扫描完整' : '引用信息不完整') : '尚未扫描' }}
      </span>
    </div>
    <p class="muted">扫描当前登录账号在私有 knowledge-media Bucket 中的对象，并合并本地/云端工作区、Dexie 恢复快照、两套撤销队列、活动编辑器、跨标签页媒体租约和上传待核验队列。清理只通过 Supabase Storage API 操作当前账号 UUID 目录，不使用数据库 SQL 删除文件。</p>

    <div v-if="!ownerId" class="inline-warning">请先在上方登录 Supabase 账号，再执行云端媒体盘点。</div>
    <div class="button-row">
      <button class="button button-secondary" :disabled="!ownerId || busy || cleanupBusy" @click="scanCloudMedia">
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
      <p v-if="report.localFingerprint && report.remoteFingerprint && report.localFingerprint !== report.remoteFingerprint" class="inline-warning">本地与云端工作区内容不一致。为避免删除其他设备仍在使用的附件，当前账号需先完成版本核对，清理按钮不会启用。</p>
      <p v-if="report.pendingCleanupObjects" class="inline-warning">旧版同步模块的待清理队列中还有 {{ report.pendingCleanupObjects }} 个对象路径。队列只代表旧版曾请求清理，不是活引用；旧队列没有可信入队时间，因此新版会从首次完整且版本一致的扫描重新开始 24 小时无引用观察期，再结合 Storage 元数据稳定期和手动双扫决定是否可删。</p>
      <p v-if="report.pendingReconciliationEntries === null" class="inline-warning">新版媒体待核验队列无法完整读取。为避免漏报，当前扫描已标记为不完整；请先处理扫描问题后重试。</p>
      <p v-else-if="report.pendingReconciliationEntries" class="inline-warning">
        新版媒体待核验队列有 {{ report.pendingReconciliationEntries }} 条记录；
        <template v-if="report.pendingReconciliationPresentObjects !== null">
          {{ report.pendingReconciliationPresentObjects }} 个对象已出现在 Storage，
          {{ report.pendingReconciliationMissingObjects }} 个对象暂未出现在 Storage 列表。
        </template>
        这些对象会从本次清理候选中排除，不能仅凭“未发现引用”判断可以删除。
      </p>
      <p v-if="!report.scanComplete" class="inline-warning">本次引用扫描不完整。所有未发现引用的对象均不会成为清理候选。请先处理以下问题，再重新扫描。</p>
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
          <small v-else-if="entry.pendingReconciliation">新版待核验记录 · 暂不清理</small>
          <small v-else-if="isEligibleCloudMediaCleanupCandidate(entry)">{{ entry.pendingCleanup ? '旧版待清理队列 · 无引用观察期与Storage稳定期均已满足' : '无引用观察期与Storage稳定期均已满足' }}</small>
          <small v-else-if="entry.pendingCleanup">旧版待清理队列 · 重新观察至少 24 小时</small>
          <small v-else-if="report.scanComplete">未发现引用 · 仍需等待保护期或核对元数据</small>
          <small v-else>引用状态无法判定</small>
        </div>
        <p v-if="report.entries.length > 12" class="small-note">仅展示前 12 项，共 {{ report.entries.length }} 项。</p>
      </div>

      <section class="cloud-media-cleanup">
        <div>
          <strong>人工清理未引用附件</strong>
          <p v-if="report.scanComplete">已在同一云端 revision 下连续观察无引用至少 24 小时、且 Storage 元数据也至少 24 小时未变化：{{ eligibleCount }} 个。每次最多清理 100 个对象（本批 {{ cleanupBatch.length }} 个，约 {{ formatBytes(cleanupBatchBytes) }}）。</p>
          <p v-else>只有完整扫描成功后才会计算清理候选。</p>
        </div>
        <button class="button button-danger-ghost" :disabled="!canCleanup || cleanupBusy || busy" @click="cleanupCloudMedia">
          {{ cleanupBusy ? '正在二次核对并清理…' : '复核并清理本批附件' }}
        </button>
      </section>
      <p v-if="!canCleanup && report.scanComplete" class="small-note">清理需要：当前账号与扫描账号一致、同步协调器已连接、云端 revision 未变化、本地与云端内容一致、无未推送修改/冲突/草稿，并且存在满足保护期的候选对象。</p>
      <p v-if="cleanupNotice" class="notice-panel" role="status">{{ cleanupNotice }}</p>
      <p v-if="cleanupError" class="error-panel" role="alert">{{ cleanupError }}</p>
      <p class="small-note">“未发现引用”不等于“可以删除”。旧版待清理队列不会被直接执行；由于旧队列没有可信入队时间，Vue 会从首次完整且本地/云端 fingerprint 一致的扫描开始记录 24 小时无引用观察期。对象还须通过 Storage 元数据 24 小时稳定期、第二次完整扫描、用户身份/revision/fingerprint 及对象大小/时间戳复核。任何工作区 revision/fingerprint、对象元数据或引用状态变化都会重置观察期。只有最终扫描确认对象已不存在时，才从本地旧队列移除对应路径。每次最多 100 个；删除不可撤销，不会后台自动清理。</p>
    </template>
    <p v-if="error" class="error-panel" role="alert">{{ error }}</p>
  </section>
</template>

<style scoped>
.cloud-media-cleanup{display:flex;align-items:center;justify-content:space-between;gap:14px;padding:14px;border:1px solid #eadbd6;border-radius:12px;background:#fffaf8}
.cloud-media-cleanup strong{font-size:12px;color:#684f49}
.cloud-media-cleanup p{margin:5px 0 0;color:#806b64;font-size:10px;line-height:1.6}
@media(max-width:640px){.cloud-media-cleanup{align-items:flex-start;flex-direction:column}.cloud-media-cleanup .button{width:100%}}
</style>
