<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useWorkspaceStore } from '../stores/workspace';
import { getWorkspaceRow, listRecoverySnapshots, type RecoveryRow } from '../infrastructure/db/workspaceRepository';
import { restoreWorkspaceZipBackup } from '../services/workspaceZipBackupService';
import { acknowledgeExternalWorkspaceImport } from '../services/workspaceSyncCoordinator';

const store = useWorkspaceStore();
const original = ref<RecoveryRow | null>(null);
const recoveryRead = ref(false);
const originalExported = ref(false);
const busy = ref(false);
const progress = ref('');
const notice = ref('');
const error = ref('');

onMounted(() => { void loadOriginalSnapshot(); });

async function loadOriginalSnapshot() {
  recoveryRead.value = false;
  original.value = null;
  try {
    const snapshots = await listRecoverySnapshots();
    const exact = snapshots.find((row) =>
      row.source === 'legacy-localStorage'
      && row.reason === store.error
      && typeof row.raw === 'string',
    );
    const fallback = exact || snapshots.find((row) =>
      row.source === 'legacy-localStorage' && typeof row.raw === 'string',
    );
    original.value = fallback || null;
    // The old recovery screen allows reset without a raw blob when the browser
    // could not read one. If a raw snapshot exists, require a successful download.
    originalExported.value = !fallback;
    recoveryRead.value = true;
  } catch (cause) {
    error.value = '无法读取本机 Recovery snapshot 列表。请不要初始化空工作区；可先尝试导入 JSON / ZIP 备份。'
      + ((cause as Error).message || '');
  }
}

function downloadOriginal() {
  if (!original.value) return;
  const raw = original.value.raw;
  let extension = 'txt';
  let mime = 'text/plain;charset=utf-8';
  try {
    JSON.parse(raw);
    extension = 'json';
    mime = 'application/json;charset=utf-8';
  } catch { /* Preserve malformed original bytes as a plain-text file. */ }

  const blob = new Blob([raw], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `zhixing-recovery-original-${original.value.createdAt.slice(0, 10)}.${extension}`;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  originalExported.value = true;
  notice.value = '原始本地数据文件已导出。请妥善保存后，再导入备份或选择初始化空工作区。';
}

async function importJson(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  error.value = '';
  notice.value = '';
  busy.value = true;
  try {
    if (file.size <= 0 || file.size > 100 * 1024 * 1024) {
      throw new Error('JSON 备份为空或超过 100 MiB 安全上限。');
    }
    if (!window.confirm('从 JSON 备份恢复会替换当前工作区。原始损坏数据已保存在 Recovery snapshot 中。JSON 不包含附件二进制，继续吗？')) return;
    await store.restoreJsonFromRecovery(await file.text());
    acknowledgeExternalWorkspaceImport();
    notice.value = 'JSON 工作区已恢复。云端数据未被自动覆盖；请重新读取云端版本后再选择同步方向。';
  } catch (cause) {
    error.value = (cause as Error).message || 'JSON 恢复失败。';
  } finally {
    busy.value = false;
    input.value = '';
  }
}

async function importZip(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  error.value = '';
  notice.value = '';
  busy.value = true;
  progress.value = '正在读取完整 ZIP 备份…';
  try {
    const baseline = await getWorkspaceRow();
    const expectedFingerprint = baseline?.fingerprint ?? null;
    if (expectedFingerprint === null && !store.recoveryRequired) {
      throw new Error('当前没有恢复保护状态，无法在缺少本地基线时执行 ZIP 恢复。');
    }
    if (!window.confirm('从完整 ZIP 恢复会替换当前本地工作区并恢复附件。原始损坏数据仍会保留在 Recovery snapshot 中；本次不会自动覆盖云端。继续吗？')) return;
    const result = await restoreWorkspaceZipBackup(
      file,
      expectedFingerprint,
      (state, reviewedFingerprint) => store.restoreFromFullZip(state, reviewedFingerprint),
      (update) => { progress.value = update.message; },
    );
    acknowledgeExternalWorkspaceImport();
    notice.value = `完整 ZIP 恢复成功：${result.noteCount} 张知识卡片、${result.mediaCount} 个附件。云端工作区未自动更改；请重新读取云端 revision 后人工决定同步方向。`;
  } catch (cause) {
    error.value = (cause as Error).message || '完整 ZIP 恢复失败。';
  } finally {
    busy.value = false;
    progress.value = '';
    input.value = '';
  }
}

async function resetToEmpty() {
  error.value = '';
  notice.value = '';
  const warning = original.value
    ? '即将放弃当前损坏的工作区并创建空工作区。原始数据文件已导出，Recovery snapshot 也会保留。'
    : '浏览器没有可下载的原始数据快照。此操作会放弃当前无法读取的工作区并创建空工作区。';
  if (!window.confirm(warning + '\n\n此操作不能通过普通撤销恢复；云端工作区不会被删除或覆盖。确定继续吗？')) return;
  busy.value = true;
  try {
    await store.resetDamagedWorkspace(originalExported.value);
    acknowledgeExternalWorkspaceImport();
    notice.value = '已创建空白工作区。原始损坏数据仍保留在 Recovery snapshot；云端数据未被更改。';
  } catch (cause) {
    error.value = (cause as Error).message || '初始化空工作区失败。';
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="page-stack recovery-page">
    <section class="panel" role="alert" aria-labelledby="recovery-title">
      <p class="eyebrow">DATA RECOVERY MODE</p>
      <h2 id="recovery-title">本地工作区无法安全读取</h2>
      <p>知行台检测到旧版本地工作区数据无法通过完整性校验。为避免把临时空白数据写回并覆盖原始内容，已暂停普通编辑和自动同步。</p>
      <div class="inline-warning"><b>检测信息：</b>{{ store.error || '无法读取本地工作区。' }}</div>
      <p v-if="original" class="small-note">已保存原始数据快照：{{ original.createdAt }}。请先下载原始文件，保留一份可独立恢复的副本。</p>
      <p v-else-if="recoveryRead" class="small-note">恢复区中没有找到可导出的原始数据字符串。你仍可导入备份；初始化空工作区前请确认没有其他可用副本。</p>
      <p v-else class="small-note">正在检查本地 Recovery snapshot…</p>
      <div class="button-row">
        <button class="button button-primary" :disabled="!original || busy || !recoveryRead" @click="downloadOriginal">下载原始本地数据</button>
        <label class="button button-secondary file-button" :class="{ 'is-disabled': busy }">导入 ZIP 备份<input type="file" accept="application/zip,.zip" :disabled="busy" @change="importZip"></label>
        <label class="button button-secondary file-button" :class="{ 'is-disabled': busy }">导入 JSON 备份<input type="file" accept="application/json,.json" :disabled="busy" @change="importJson"></label>
        <button class="button button-danger-ghost" :disabled="busy || !recoveryRead || !originalExported" @click="resetToEmpty">放弃损坏数据并初始化空工作区</button>
      </div>
      <p v-if="progress" class="small-note" role="status">{{ progress }}</p>
      <p v-if="notice" class="inline-success" role="status">{{ notice }}</p>
      <p v-if="error" class="inline-warning" role="alert">{{ error }}</p>
      <p class="small-note">建议顺序：下载原始数据 → 优先导入最近的完整 ZIP 备份（包含附件）或 JSON 备份 → 检查恢复结果。只有确认放弃损坏数据时，才初始化空工作区。原 Recovery snapshot 不会因恢复成功而被自动删除。</p>
    </section>
  </div>
</template>

<style scoped>
.recovery-page{max-width:920px}
.recovery-page h2{margin:0 0 14px;font-size:24px;color:var(--ink)}
.recovery-page p{line-height:1.7}
</style>
