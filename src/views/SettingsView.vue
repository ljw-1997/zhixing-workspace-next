<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref } from 'vue';
import { useWorkspaceStore } from '../stores/workspace';
import { clearSupabaseConfig, hasSupabaseConfig, readSupabaseConfig, saveSupabaseConfig } from '../infrastructure/supabase/config';
import {
  fetchRemoteWorkspace,
  getSignedInUser,
  pushWorkspaceWithRevision,
  signInWithPassword,
  signOut,
  signUpWithPassword,
  subscribeToRemoteWorkspace,
} from '../services/supabaseWorkspaceService';
import { exportJsonBackup } from '../services/workspaceMigration';
import { inspectMediaRepository, type MediaInventoryReport } from '../services/mediaRepository';
import type { User } from '@supabase/supabase-js';

const store = useWorkspaceStore();
const legacyHref = `${import.meta.env.BASE_URL}legacy/`;
const config = ref(readSupabaseConfig());
const configured = ref(hasSupabaseConfig());
const email = ref('');
const password = ref('');
const user = ref<User | null>(null);
const remoteRevision = ref<number | null>(null);
const remoteUpdatedAt = ref('');
const busy = ref(false);
const notice = ref('');
const error = ref('');
const authMessage = ref('');
const mediaInventory = ref<MediaInventoryReport | null>(null);
const mediaInventoryBusy = ref(false);
const mediaInventoryError = ref('');
const unsubscribe = ref<null | (() => Promise<void>)>(null);
const signedIn = computed(() => Boolean(user.value));
const sourceLabels: Record<string, string> = {
  fresh: '新建的本地工作区',
  'legacy-localStorage': '从旧版浏览器本地数据迁移',
  'json-import': '从 JSON 备份导入',
  'remote-pull': '从云端工作区恢复',
};
const sourceLabel = computed(() => sourceLabels[store.source] || store.source);

function clearMessages() { notice.value = ''; error.value = ''; }
function formatDate(value: string): string {
  if (!value) return '暂无';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? value : d.toLocaleString();
}
function formatBytes(value: number | undefined): string {
  const bytes = Math.max(0, Number(value) || 0);
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}
async function refreshMediaInventory() {
  mediaInventoryBusy.value = true;
  mediaInventoryError.value = '';
  try { mediaInventory.value = await inspectMediaRepository(); }
  catch (cause) { mediaInventoryError.value = (cause as Error).message || '媒体库盘点失败。'; }
  finally { mediaInventoryBusy.value = false; }
}

async function refreshAuth() {
  if (!configured.value) { user.value = null; return; }
  user.value = await getSignedInUser();
  if (user.value) await startRealtime();
}

async function startRealtime() {
  if (unsubscribe.value) await unsubscribe.value();
  unsubscribe.value = null;
  if (!user.value) return;
  try {
    unsubscribe.value = await subscribeToRemoteWorkspace((revision) => {
      if (remoteRevision.value !== null && revision > remoteRevision.value) remoteRevision.value = null;
      notice.value = `检测到云端有新版本（revision ${revision}）。当前已检查的版本已失效；请重新读取并比较，不会自动覆盖本地数据。`;
    });
  } catch (cause) {
    // Realtime is advisory; manual revision checks remain available.
    console.warn('Realtime subscription unavailable', cause);
  }
}

async function saveConfig() {
  clearMessages(); busy.value = true;
  try {
    saveSupabaseConfig(config.value);
    configured.value = true;
    await refreshAuth();
    notice.value = 'Supabase 配置已保存。当前仅保存公开 URL 和 publishable/anon key。';
  } catch (cause) { error.value = (cause as Error).message; }
  finally { busy.value = false; }
}

async function removeConfig() {
  if (!window.confirm('移除 Supabase 配置？本地工作区不会删除，云端数据也不会被删除。')) return;
  clearMessages(); busy.value = true;
  try {
    if (unsubscribe.value) await unsubscribe.value();
    unsubscribe.value = null;
    clearSupabaseConfig(); config.value = { url: '', publishableKey: '' };
    configured.value = false; user.value = null; remoteRevision.value = null;
    notice.value = 'Supabase 配置已从此浏览器移除；本地数据保持不变。';
  } catch (cause) { error.value = (cause as Error).message; }
  finally { busy.value = false; }
}

async function login() {
  clearMessages(); busy.value = true;
  try {
    user.value = await signInWithPassword(email.value.trim(), password.value);
    password.value = '';
    await startRealtime();
    authMessage.value = '登录成功。';
  } catch (cause) { error.value = (cause as Error).message; }
  finally { busy.value = false; }
}

async function register() {
  clearMessages(); busy.value = true;
  try {
    const result = await signUpWithPassword(email.value.trim(), password.value);
    user.value = result.user;
    password.value = '';
    authMessage.value = result.needsEmailConfirmation
      ? '注册请求已提交，请先到邮箱完成验证，再返回登录。'
      : '注册成功。';
    if (user.value) await startRealtime();
  } catch (cause) { error.value = (cause as Error).message; }
  finally { busy.value = false; }
}

async function logout() {
  clearMessages(); busy.value = true;
  try {
    if (unsubscribe.value) await unsubscribe.value();
    unsubscribe.value = null;
    await signOut(); user.value = null; remoteRevision.value = null;
    authMessage.value = '已退出登录。';
  } catch (cause) { error.value = (cause as Error).message; }
  finally { busy.value = false; }
}

async function inspectRemote() {
  clearMessages(); busy.value = true;
  try {
    const remote = await fetchRemoteWorkspace();
    remoteRevision.value = remote?.revision ?? 0;
    remoteUpdatedAt.value = remote?.updated_at || '';
    if (!remote) notice.value = '云端目前没有工作区。下一次推送会尝试以 revision 0 创建，若并发创建则会被安全拦截。';
    else notice.value = `已读取云端元数据：revision ${remote.revision}，更新时间 ${formatDate(remote.updated_at || '')}。此操作没有覆盖本地数据。`;
  } catch (cause) { error.value = (cause as Error).message; }
  finally { busy.value = false; }
}

async function pullRemote() {
  if (!window.confirm('确定用云端工作区替换当前本地工作区？替换前会自动保存一份本地恢复快照。')) return;
  clearMessages(); busy.value = true;
  try {
    const remote = await fetchRemoteWorkspace();
    if (!remote) throw new Error('云端还没有工作区，不能执行拉取。');
    await store.applyRemote(remote.state);
    remoteRevision.value = remote.revision; remoteUpdatedAt.value = remote.updated_at || '';
    notice.value = `云端工作区已应用到本地（revision ${remote.revision}）。替换前的本地状态已保存为恢复快照。`;
  } catch (cause) { error.value = (cause as Error).message; }
  finally { busy.value = false; }
}

async function pushLocal() {
  if (remoteRevision.value === null) {
    error.value = '请先点击“读取云端版本”，确认当前 revision 后再推送。';
    return;
  }
  if (!window.confirm(`将当前本地工作区推送到云端？使用 revision ${remoteRevision.value} 做并发校验；如果云端已变化，本次操作会拒绝覆盖。`)) return;
  clearMessages(); busy.value = true;
  try {
    const result = await pushWorkspaceWithRevision(store.workspace, remoteRevision.value);
    if (result.status === 'conflict') {
      remoteRevision.value = null;
      remoteUpdatedAt.value = result.current?.updated_at || '';
      notice.value = '检测到云端 revision 冲突，未覆盖云端数据。请重新读取云端版本并人工比较后再决定。';
    } else {
      remoteRevision.value = result.revision; remoteUpdatedAt.value = result.updatedAt;
      notice.value = `本地工作区已推送成功，云端 revision 更新为 ${result.revision}。`;
    }
  } catch (cause) { error.value = (cause as Error).message; }
  finally { busy.value = false; }
}

async function exportBackup() {
  clearMessages();
  try {
    const blob = await exportJsonBackup(store.workspace);
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url; link.download = `zhixing-workspace-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.append(link); link.click(); link.remove(); URL.revokeObjectURL(url);
    notice.value = 'JSON 工作区备份已生成。注意：JSON 不保证完整媒体归档；含图片/附件请使用旧版完整 ZIP 备份功能。';
  } catch (cause) { error.value = (cause as Error).message; }
}

async function importJson(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  clearMessages(); busy.value = true;
  try {
    if (file.size > 100 * 1024 * 1024) throw new Error('JSON 备份超过 100 MiB 安全上限，请使用旧版完整 ZIP 备份/恢复流程。');
    const raw = await file.text();
    if (!window.confirm('导入 JSON 会替换当前本地工作区。替换前将自动保存恢复快照。媒体附件不包含在 JSON 中。继续吗？')) return;
    await store.importJson(raw);
    remoteRevision.value = null;
    notice.value = 'JSON 数据已导入并通过 Schema v5 校验。';
  } catch (cause) { error.value = (cause as Error).message; }
  finally { busy.value = false; input.value = ''; }
}

async function importLegacy() {
  if (!window.confirm('重新读取旧版 V21.2.10 的本地快照并替换当前工作区？替换前会自动备份当前版本。')) return;
  clearMessages(); busy.value = true;
  try {
    await store.refreshFromLegacy();
    notice.value = '旧版浏览器数据已重新迁入。旧版媒体附件仍由兼容工作台负责管理。';
  } catch (cause) { error.value = (cause as Error).message; }
  finally { busy.value = false; }
}

onMounted(async () => {
  void refreshMediaInventory();
  if (configured.value) {
    try { await refreshAuth(); }
    catch (cause) { error.value = `Supabase 会话读取失败：${(cause as Error).message}`; }
  }
});
onBeforeUnmount(() => { if (unsubscribe.value) void unsubscribe.value(); });
</script>

<template>
  <div class="page-stack settings-page">
    <section class="panel">
      <div class="panel-heading"><div><p class="eyebrow">LOCAL-FIRST DATA</p><h2>本地工作区</h2></div><span class="pill pill-green">{{ store.initialized ? '已初始化' : '初始化中' }}</span></div>
      <div class="metric-grid">
        <div><strong>{{ store.counts.records }}</strong><span>日常记录</span></div>
        <div><strong>{{ store.counts.resources }}</strong><span>资源收藏</span></div>
        <div><strong>{{ store.counts.notes }}</strong><span>知识笔记</span></div>
        <div><strong>{{ store.counts.transactions }}</strong><span>交易记录</span></div>
      </div>
      <p class="muted">当前来源：{{ sourceLabel }}。最近写入：{{ formatDate(store.lastUpdatedAt) }}。</p>
      <div v-if="store.legacyUpdateAvailable" class="inline-warning">检测到旧版浏览器中有比当前新架构工作区更新的数据。系统不会自动覆盖；确认后可导入旧版最新快照。</div>
      <div v-if="store.recoveryRequired" class="inline-warning">旧版数据需要恢复核查。请勿清理浏览器旧数据；原始内容已保存到恢复区。</div>
      <div class="button-row">
        <button class="button button-secondary" :disabled="busy" @click="importLegacy">重新导入旧版快照</button>
        <button class="button button-secondary" :disabled="busy" @click="exportBackup">导出 JSON 备份</button>
        <label class="button button-secondary file-button">导入 JSON 备份<input type="file" accept="application/json,.json" @change="importJson"></label>
      </div>
      <p class="small-note">重要：JSON 仅包含工作区结构化数据，不包含图片和附件二进制。需要完整媒体备份/恢复时，请通过左侧“完整旧版工作台”执行 ZIP 备份。</p>
    </section>

    <section class="panel">
      <div class="panel-heading">
        <div><p class="eyebrow">MEDIA REPOSITORY</p><h2>媒体资产盘点</h2></div>
        <span class="pill" :class="mediaInventory?.scanComplete ? 'pill-green' : 'pill-muted'">{{ mediaInventory ? (mediaInventory.scanComplete ? '扫描完整' : '部分数据不可读') : '尚未扫描' }}</span>
      </div>
      <p class="muted">盘点当前浏览器共享的 V21.2.10 / Vue 本地附件库，并交叉检查当前工作区、旧版数据镜像、两套撤销队列及其他标签页的媒体租约。此页面只读，不会删除或迁移文件。</p>
      <div v-if="mediaInventory" class="metric-grid">
        <div><strong>{{ mediaInventory.totalItems }}</strong><span>本地媒体文件</span></div>
        <div><strong>{{ formatBytes(mediaInventory.totalBytes) }}</strong><span>本地媒体占用</span></div>
        <div><strong>{{ mediaInventory.referencedItems }}</strong><span>当前仍被引用</span></div>
        <div><strong>{{ mediaInventory.unreferencedItems }}</strong><span>未发现引用（完整扫描时）</span></div>
      </div>
      <p v-if="mediaInventory?.storageEstimate" class="small-note">浏览器站点存储估算：{{ formatBytes(mediaInventory.storageEstimate.usage) }} / {{ formatBytes(mediaInventory.storageEstimate.quota) }}。云端引用数量：{{ mediaInventory?.cloudReferenceCount ?? 0 }}（仅统计工作区引用，不代表 Storage 对象总数）。</p>
      <p v-if="mediaInventory && !mediaInventory.scanComplete" class="inline-warning">扫描不完整：为避免误判，未发现引用的文件数量已按 0 处理，不会显示为可核查的未引用文件。</p>
      <div v-if="mediaInventory?.missingLocalReferences.length" class="inline-warning">发现 {{ mediaInventory.missingLocalReferences.length }} 个正文引用在本机媒体库中找不到对应文件。可能是文件被浏览器清理、数据迁移不完整，或附件原本保存在其他设备。</div>
      <ul v-if="mediaInventory?.issues.length" class="small-note">
        <li v-for="issue in mediaInventory.issues" :key="issue">{{ issue }}</li>
      </ul>
      <div class="button-row">
        <button class="button button-secondary" :disabled="mediaInventoryBusy" @click="refreshMediaInventory">{{ mediaInventoryBusy ? '正在扫描…' : '重新扫描媒体库' }}</button>
        <span v-if="mediaInventory" class="small-note">最近扫描：{{ formatDate(mediaInventory.scannedAt) }}</span>
      </div>
      <div v-if="mediaInventory?.entries.length" class="list-panel" aria-label="本地媒体文件清单">
        <div v-for="entry in mediaInventory.entries.slice(0, 8)" :key="entry.reference" class="list-row">
          <div><h3>{{ entry.name }}</h3><p>{{ entry.type }} · {{ formatBytes(entry.size) }}</p></div>
          <small>{{ entry.referenced ? `已引用 · ${entry.referenceCount} 处` : (mediaInventory.scanComplete ? '未发现引用 · 仅供核查' : '引用状态无法判定') }}</small>
        </div>
        <p v-if="mediaInventory.entries.length > 8" class="small-note">仅展示前 8 项，共 {{ mediaInventory.entries.length }} 项。</p>
      </div>
      <p v-if="mediaInventoryError" class="error-panel" role="alert">{{ mediaInventoryError }}</p>
      <p class="small-note">重要：本阶段只建立媒体资产盘点与统一访问边界，不提供自动清理。完整 ZIP 备份/恢复尚未迁移；请勿因为某个文件暂未被当前正文引用就手动删除它。</p>
    </section>

    <section class="panel">
      <div class="panel-heading"><div><p class="eyebrow">SUPABASE PROJECT</p><h2>云端连接配置</h2></div><span class="pill" :class="configured ? 'pill-green' : 'pill-muted'">{{ configured ? '已配置' : '未配置' }}</span></div>
      <div class="form-grid">
        <label>Project URL<input v-model="config.url" type="url" placeholder="https://xxxx.supabase.co" autocomplete="url"></label>
        <label>Publishable key / 旧版 anon key<input v-model="config.publishableKey" type="password" placeholder="sb_publishable_…" autocomplete="off"></label>
      </div>
      <div class="button-row"><button class="button button-primary" :disabled="busy" @click="saveConfig">保存配置并连接</button><button v-if="configured" class="button button-danger-ghost" :disabled="busy" @click="removeConfig">移除本地配置</button></div>
      <p class="small-note">只允许公开 publishable/anon key。严禁填写 service_role 或 sb_secret 密钥。此项目可离线运行；未配置 Supabase 时不会加载云端 SDK。</p>
      <div v-if="configured" class="auth-box">
        <h3>账户认证</h3>
        <template v-if="signedIn">
          <p>已登录：<b>{{ user?.email || user?.id }}</b></p>
          <div class="button-row"><button class="button button-secondary" :disabled="busy" @click="logout">退出登录</button><button class="button button-secondary" :disabled="busy" @click="inspectRemote">读取云端版本</button></div>
        </template>
        <template v-else>
          <div class="form-grid"><label>邮箱<input v-model="email" type="email" autocomplete="email" placeholder="name@example.com"></label><label>密码<input v-model="password" type="password" autocomplete="current-password" minlength="8" placeholder="至少 8 位"></label></div>
          <div class="button-row"><button class="button button-primary" :disabled="busy || !email || password.length < 8" @click="login">登录</button><button class="button button-secondary" :disabled="busy || !email || password.length < 8" @click="register">注册账号</button></div>
          <p class="small-note">若项目启用了邮箱确认，注册后需要先完成邮件验证再登录。</p>
        </template>
        <p v-if="authMessage" class="small-note">{{ authMessage }}</p>
      </div>
    </section>

    <section v-if="signedIn" class="panel">
      <div class="panel-heading"><div><p class="eyebrow">REVISION CONTROL</p><h2>多设备同步</h2></div><span class="pill pill-green">乐观并发保护</span></div>
      <div class="sync-state"><div><span>当前已检查的云端 revision</span><strong>{{ remoteRevision === null ? '尚未读取' : remoteRevision }}</strong></div><div><span>云端更新时间</span><strong>{{ formatDate(remoteUpdatedAt) }}</strong></div></div>
      <div class="button-row"><button class="button button-secondary" :disabled="busy" @click="inspectRemote">读取云端版本</button><button class="button button-primary" :disabled="busy || remoteRevision === null" @click="pushLocal">推送本地到云端</button><button class="button button-danger-ghost" :disabled="busy || remoteRevision === null || remoteRevision === 0" @click="pullRemote">用云端替换本地</button></div>
      <p class="small-note">不会自动双向覆盖。推送必须基于已读取 revision；发生冲突时拒绝写入。拉取会先把本地当前状态保存到恢复区。</p>
      <p class="small-note">登录与数据隔离依赖 Supabase Auth、PostgreSQL RLS 和私有 Storage Bucket。Realtime 仅提示版本变化，不触发自动覆盖。</p>
    </section>

    <div v-if="notice" class="notice-panel" role="status">{{ notice }}</div>
    <div v-if="error" class="error-panel" role="alert">{{ error }}</div>
    <section class="panel panel-subtle"><h3>功能迁移状态</h3><p>本阶段的新架构入口用于验证框架、数据迁移与云端协议。尚未迁入新组件的编辑器、媒体上传/清理、完整交易 CRUD、日历与高级筛选等功能，继续通过完整旧版工作台使用；旧版文件已随工程保留，并未删除。</p><a :href="legacyHref">打开 V21.2.10 完整旧版工作台 ↗</a></section>
  </div>
</template>
