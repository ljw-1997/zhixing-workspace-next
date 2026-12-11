<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import type { DailyRecord, RecordDomain } from '../domain/workspace/types';
import { currentLocalDate, buildMonthCalendar, shiftMonth, sortRecords, summarizeRecords, toLocalDate, toMonthKey } from '../domain/records/record-utils.mjs';
import type { RecordInput } from '../stores/workspace';
import { useWorkspaceStore } from '../stores/workspace';

const store = useWorkspaceStore();
const route = useRoute();
const router = useRouter();
const today = currentLocalDate();
const monthKey = ref(toMonthKey(today));
const selectedDate = ref(today);
const domainFilter = ref<'全部' | RecordDomain>('全部');
const selectedRecordId = ref('');
const editingRecord = ref<DailyRecord | null>(null);
const formOpen = ref(false);
const formMode = ref<'create' | 'edit'>('create');
const saving = ref(false);
const formError = ref('');
const pageError = ref('');
const notice = ref('');
const form = ref<RecordInput>(emptyForm(today));
const formInitialSnapshot = ref('');
const now = ref(Date.now());
let ticker: ReturnType<typeof setInterval> | null = null;

function emptyForm(date: string): RecordInput {
  return { title: '', date, minutes: 0, domain: '学习', category: '', content: '', next: '' };
}

const domains: Array<'全部' | RecordDomain> = ['全部', '工作', '学习', '生活'];
const allRecords = computed(() => sortRecords(store.workspace.records));
const filteredRecords = computed(() => domainFilter.value === '全部'
  ? allRecords.value
  : allRecords.value.filter((record) => (record.domain || '学习') === domainFilter.value));
const recordsByDate = computed(() => {
  const map = new Map<string, DailyRecord[]>();
  for (const record of filteredRecords.value) {
    const date = record.date;
    const bucket = map.get(date) || [];
    bucket.push(record);
    map.set(date, bucket);
  }
  return map;
});
const calendarCells = computed(() => buildMonthCalendar(monthKey.value));
const summary = computed(() => summarizeRecords(store.workspace.records, monthKey.value, selectedDate.value, domainFilter.value));
const selectedDateRecords = computed(() => [...(recordsByDate.value.get(selectedDate.value) || [])]
  .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))));
const selectedRecord = computed(() => store.workspace.records.find((record) => record.id === selectedRecordId.value) || null);
const monthTitle = computed(() => {
  const date = toLocalDate(`${monthKey.value}-01`);
  return date ? new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'long' }).format(date) : monthKey.value;
});
const selectedDateTitle = computed(() => {
  const date = toLocalDate(selectedDate.value);
  return date ? new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' }).format(date) : selectedDate.value;
});
const latestUndo = computed(() => store.recordUndoItems.at(-1) || null);
const undoSeconds = computed(() => latestUndo.value ? Math.max(0, Math.ceil((latestUndo.value.expiresAt - now.value) / 1000)) : 0);

function recordsForDate(date: string): DailyRecord[] {
  return recordsByDate.value.get(date) || [];
}

function hoursLabel(minutes: number): string {
  const safe = Math.max(0, Number(minutes) || 0);
  const hours = Math.floor(safe / 60);
  const remaining = safe % 60;
  if (!hours) return `${remaining} 分钟`;
  return remaining ? `${hours} 小时 ${remaining} 分钟` : `${hours} 小时`;
}

function shortDate(value: string): string {
  const date = toLocalDate(value);
  return date ? new Intl.DateTimeFormat('zh-CN', { month: 'short', day: 'numeric' }).format(date) : value;
}

function changeMonth(amount: number) {
  monthKey.value = shiftMonth(monthKey.value, amount);
  selectedDate.value = `${monthKey.value}-01`;
}

function jumpToDate(value: string) {
  if (!value) return;
  selectedDate.value = value;
  monthKey.value = toMonthKey(value);
}

function handleDateChange(event: Event) {
  const target = event.target;
  if (target instanceof HTMLInputElement) jumpToDate(target.value);
}

function selectCalendarDate(value: string | null) {
  if (value) selectedDate.value = value;
}

function openCreate(date = selectedDate.value) {
  pageError.value = '';
  formError.value = '';
  formMode.value = 'create';
  editingRecord.value = null;
  form.value = emptyForm(date);
  formInitialSnapshot.value = JSON.stringify(form.value);
  formOpen.value = true;
}

function openDetail(record: DailyRecord) {
  selectedDate.value = record.date;
  monthKey.value = toMonthKey(record.date);
  selectedRecordId.value = record.id;
}

function openEdit(record: DailyRecord) {
  pageError.value = '';
  formError.value = '';
  formMode.value = 'edit';
  editingRecord.value = JSON.parse(JSON.stringify(record)) as DailyRecord;
  form.value = {
    title: record.title,
    date: record.date,
    minutes: Number(record.minutes) || 0,
    domain: record.domain || '学习',
    category: record.category || '',
    content: record.content || '',
    next: record.next || '',
  };
  formInitialSnapshot.value = JSON.stringify(form.value);
  selectedRecordId.value = '';
  formOpen.value = true;
}

function closeForm() {
  if (saving.value) return;
  if (JSON.stringify(form.value) !== formInitialSnapshot.value) {
    const confirmed = window.confirm('当前记录尚未保存，确定放弃本次修改吗？');
    if (!confirmed) return;
  }
  formOpen.value = false;
  editingRecord.value = null;
  formError.value = '';
}

async function submitForm() {
  if (saving.value) return;
  formError.value = '';
  saving.value = true;
  try {
    const saved = formMode.value === 'create'
      ? await store.createRecord(form.value)
      : await store.updateRecord(editingRecord.value!.id, form.value, editingRecord.value!);
    domainFilter.value = '全部';
    selectedDate.value = saved.date;
    monthKey.value = toMonthKey(saved.date);
    formOpen.value = false;
    editingRecord.value = null;
    formInitialSnapshot.value = '';
    selectedRecordId.value = '';
    notice.value = formMode.value === 'create' ? '记录已保存。' : '记录已更新。';
    pageError.value = '';
  } catch (cause) {
    formError.value = (cause as Error).message || '保存失败，请重试。';
  } finally {
    saving.value = false;
  }
}

async function deleteRecord(record: DailyRecord) {
  if (!window.confirm(`确定删除「${record.title}」吗？删除后有 10 秒时间可以撤销。`)) return;
  pageError.value = '';
  try {
    await store.deleteRecord(record.id);
    selectedRecordId.value = '';
    notice.value = '记录已删除，可在 10 秒内撤销。';
  } catch (cause) {
    pageError.value = (cause as Error).message || '删除失败。';
  }
}

async function undoDelete() {
  if (!latestUndo.value) return;
  pageError.value = '';
  const undoTarget = latestUndo.value;
  try {
    const restored = await store.undoDeleteRecord(undoTarget.id);
    if (restored) {
      const record = undoTarget.record;
      if (record) {
        selectedDate.value = record.date;
        monthKey.value = toMonthKey(record.date);
      }
      notice.value = '删除操作已撤销。';
    } else {
      notice.value = '无法撤销：这条记录可能已恢复或撤销时间已过。';
    }
  } catch (cause) {
    pageError.value = (cause as Error).message || '撤销失败。';
  }
}

async function finalizeDelete() {
  const target = latestUndo.value;
  if (!target || saving.value) return;
  if (!window.confirm(`立即永久删除「${target.label}」？此操作不可撤销。`)) return;
  pageError.value = '';
  try {
    const finalized = store.finalizeRecordDeletion(target.id);
    notice.value = finalized ? `记录「${target.label}」已永久删除。` : '撤销窗口已结束，记录保持删除状态。';
  } catch (cause) {
    pageError.value = (cause as Error).message || '永久删除失败，撤销快照已保留。';
  }
}

function onGlobalKeydown(event: KeyboardEvent) {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z' && !formOpen.value && latestUndo.value) {
    event.preventDefault();
    void undoDelete();
  }
  if (event.key === 'Escape') {
    if (formOpen.value) closeForm();
    else selectedRecordId.value = '';
  }
}

onMounted(() => {
  ticker = setInterval(() => { now.value = Date.now(); }, 250);
  window.addEventListener('keydown', onGlobalKeydown);
  const requestedDomain = typeof route.query.create === 'string' ? route.query.create : '';
  if (domains.includes(requestedDomain as typeof domains[number]) && requestedDomain !== '全部') {
    openCreate(selectedDate.value);
    form.value.domain = requestedDomain as RecordDomain;
    formInitialSnapshot.value = JSON.stringify(form.value);
    void router.replace({ name: 'records' });
  }
});
watch(() => route.query.recordId, (value) => {
  if (typeof value !== 'string') return;
  const record = store.workspace.records.find((item) => item.id === value);
  if (record) openDetail(record);
  void router.replace({ name: 'records' });
}, { immediate: true });

onBeforeUnmount(() => {
  if (ticker) clearInterval(ticker);
  window.removeEventListener('keydown', onGlobalKeydown);
});
</script>

<template>
  <div class="page-stack records-page">
    <section class="page-intro records-intro">
      <div>
        <span class="overline">DAILY LOG · WORK / LEARN / LIVE</span>
        <h2>日常记录</h2>
        <p>用月历回看三个生活领域的进展，记录投入时间、收获与下一步。</p>
      </div>
      <button class="button button-primary" type="button" @click="openCreate()">＋ 新增记录</button>
    </section>

    <div v-if="pageError" class="records-message records-error" role="alert">{{ pageError }}</div>
    <div v-if="notice" class="records-message records-notice" role="status">
      <span>{{ notice }}</span><button type="button" aria-label="关闭提示" @click="notice = ''">×</button>
    </div>

    <section class="records-stats" aria-label="记录统计">
      <article class="records-stat"><span>累计记录</span><strong>{{ summary.totalCount }}</strong><small>当前领域筛选范围</small></article>
      <article class="records-stat"><span>累计投入</span><strong>{{ hoursLabel(summary.totalMinutes) }}</strong><small>匹配记录的用时合计</small></article>
      <article class="records-stat"><span>{{ monthTitle }}</span><strong>{{ summary.monthCount }}</strong><small>本月记录 · {{ hoursLabel(summary.monthMinutes) }}</small></article>
    </section>

    <section class="records-calendar-panel content-panel">
      <div class="records-calendar-head">
        <div><span class="overline">MONTHLY OVERVIEW</span><h3>日常日历</h3><p>选择日期查看当天记录；颜色代表不同领域。</p></div>
        <div class="records-month-control">
          <button class="records-icon-button" type="button" aria-label="上一个月" @click="changeMonth(-1)">‹</button>
          <strong>{{ monthTitle }}</strong>
          <button class="records-icon-button" type="button" aria-label="下一个月" @click="changeMonth(1)">›</button>
        </div>
      </div>

      <div class="records-toolbar">
        <div class="records-legend" aria-label="领域颜色说明">
          <span><i class="domain-work"></i>工作</span><span><i class="domain-study"></i>学习</span><span><i class="domain-life"></i>生活</span>
        </div>
        <div class="records-filters">
          <label>选择日期<input type="date" :value="selectedDate" @change="handleDateChange" /></label>
          <label>领域筛选<select v-model="domainFilter"><option v-for="item in domains" :key="item" :value="item">{{ item }}</option></select></label>
        </div>
      </div>

      <div class="records-calendar-grid">
        <div v-for="day in ['一', '二', '三', '四', '五', '六', '日']" :key="day" class="records-weekday">{{ day }}</div>
        <div v-for="(cell, index) in calendarCells" :key="cell || `empty-${index}`" class="records-calendar-cell" :class="{ 'is-empty': !cell, 'is-selected': cell === selectedDate, 'has-records': Boolean(cell && recordsForDate(cell).length) }">
          <button v-if="cell" class="records-calendar-day" type="button" :aria-label="`${cell}，${recordsForDate(cell).length} 条记录`" :aria-pressed="cell === selectedDate" @click="selectCalendarDate(cell)">
            <span>{{ Number(cell.slice(-2)) }}</span><small v-if="recordsForDate(cell).length">{{ recordsForDate(cell).length }} 条</small>
          </button>
          <div v-if="cell" class="records-calendar-events">
            <button v-for="record in recordsForDate(cell).slice(0, 3)" :key="record.id" type="button" class="records-calendar-event" :class="`domain-${record.domain || '学习'}`" :title="record.title" @click="openDetail(record)">
              <i></i><span>{{ record.title }}</span>
            </button>
            <button v-if="recordsForDate(cell).length > 3" type="button" class="records-calendar-more" @click="selectCalendarDate(cell)">+{{ recordsForDate(cell).length - 3 }} 条</button>
          </div>
        </div>
      </div>
      <div class="records-calendar-hint">日历按周一至周日排列。每一天最多显示 3 条记录，其余可在当天列表中查看。</div>
    </section>

    <section class="content-panel records-day-panel">
      <div class="records-day-heading">
        <div><span class="overline">SELECTED DAY</span><h3>{{ selectedDateTitle }}</h3><p>{{ summary.dayCount }} 条记录 · {{ hoursLabel(summary.dayMinutes) }}投入</p></div>
        <button class="button button-primary" type="button" @click="openCreate(selectedDate)">＋ 记下这一天</button>
      </div>
      <div v-if="selectedDateRecords.length" class="records-day-list">
        <article v-for="record in selectedDateRecords" :key="record.id" class="records-day-item">
          <span class="records-domain-mark" :class="`domain-${record.domain || '学习'}`"></span>
          <button class="records-day-open" type="button" @click="openDetail(record)">
            <strong>{{ record.title }}</strong>
            <small>{{ record.domain || '学习' }}<template v-if="record.category"> · {{ record.category }}</template><template v-if="record.minutes > 0"> · {{ record.minutes }} 分钟</template></small>
            <span>{{ record.content || record.next || '暂无补充内容' }}</span>
          </button>
          <button class="records-row-action" type="button" aria-label="编辑记录" @click="openEdit(record)">编辑</button>
          <button class="records-row-action danger" type="button" aria-label="删除记录" @click="deleteRecord(record)">删除</button>
        </article>
      </div>
      <div v-else class="records-empty">
        <span class="records-empty-mark">✦</span><strong>{{ filteredRecords.length ? '这一天还没有匹配的记录' : '从一条简短记录开始' }}</strong>
        <p>{{ filteredRecords.length ? '选择日历中有标记的日期，或为这一天新增记录。' : '记录一个进展、一点收获，或生活中的小发现。' }}</p>
        <button class="button button-secondary" type="button" @click="openCreate(selectedDate)">＋ 新增记录</button>
      </div>
    </section>

    <div v-if="latestUndo" class="records-undo-toast" role="status" aria-live="polite">
      <span class="records-undo-symbol">↶</span>
      <span class="records-undo-copy"><strong>已删除「{{ latestUndo.label }}」</strong><small>{{ undoSeconds }} 秒内可以撤销</small></span>
      <button type="button" @click="undoDelete">撤销</button>
      <button type="button" class="records-undo-finalize" :disabled="saving || store.loading || store.legacyUpdateAvailable || store.recoveryRequired" @click="finalizeDelete">立即永久删除</button>
      <span class="records-undo-progress"><i :style="{ width: `${Math.max(0, Math.min(100, undoSeconds / 10 * 100))}%` }"></i></span>
    </div>

    <Teleport to="body">
      <div v-if="formOpen" class="records-modal-backdrop" @click.self="closeForm">
        <section class="records-modal" role="dialog" aria-modal="true" :aria-label="formMode === 'create' ? '新增日常记录' : '编辑日常记录'">
          <header class="records-modal-head"><div><span class="overline">DAILY LOG</span><h2>{{ formMode === 'create' ? '新增记录' : '编辑记录' }}</h2><p>填写领域、日期、投入时间与记录内容。</p></div><button type="button" class="records-icon-button" aria-label="关闭" :disabled="saving" @click="closeForm">×</button></header>
          <form data-workspace-draft="true" class="records-form" @submit.prevent="submitForm">
            <label class="records-field records-field-full">记录标题 <b>*</b><input v-model="form.title" type="text" required maxlength="120" placeholder="例如：梳理本周项目计划" /></label>
            <div class="records-form-row">
              <label class="records-field">所属领域<select v-model="form.domain"><option value="工作">工作</option><option value="学习">学习</option><option value="生活">生活</option></select></label>
              <label class="records-field">日期<input v-model="form.date" type="date" required /></label>
            </div>
            <div class="records-form-row">
              <label class="records-field">用时（分钟，可选）<input v-model.number="form.minutes" type="number" min="0" max="1440" step="1" /></label>
              <label class="records-field">分类 / 标签<input v-model="form.category" type="text" maxlength="60" placeholder="如：项目推进 / 会议沟通" /></label>
            </div>
            <label class="records-field records-field-full">记录内容<textarea v-model="form.content" rows="5" placeholder="记下进展、收获、感受或遇到的问题。"></textarea></label>
            <label class="records-field records-field-full">下一步 / 待办<textarea v-model="form.next" rows="3" placeholder="下一步准备做什么？"></textarea></label>
            <p v-if="formError" class="records-form-error" role="alert">{{ formError }}</p>
            <footer class="records-modal-actions"><button type="button" class="button button-secondary" :disabled="saving" @click="closeForm">取消</button><button type="submit" class="button button-primary" :disabled="saving">{{ saving ? '保存中…' : '保存记录' }}</button></footer>
          </form>
        </section>
      </div>

      <div v-if="selectedRecord" class="records-modal-backdrop" @click.self="selectedRecordId = ''">
        <section class="records-modal records-detail-modal" role="dialog" aria-modal="true" aria-label="日常记录详情">
          <header class="records-modal-head"><div><span class="overline">RECORD DETAIL</span><h2>记录详情</h2><p>回看这条记录的背景、进展与下一步。</p></div><button type="button" class="records-icon-button" aria-label="关闭" @click="selectedRecordId = ''">×</button></header>
          <div class="records-detail-top"><span class="records-detail-date">{{ shortDate(selectedRecord.date) }}</span><div><h3>{{ selectedRecord.title }}</h3><p>{{ selectedRecord.date }}</p></div></div>
          <div class="records-detail-meta"><span>{{ selectedRecord.domain || '学习' }}</span><span v-if="selectedRecord.category">{{ selectedRecord.category }}</span><span v-if="selectedRecord.minutes > 0">{{ selectedRecord.minutes }} 分钟</span><span v-if="selectedRecord.updatedAt">已编辑</span></div>
          <section class="records-detail-section"><h3>记录内容</h3><p :class="{ muted: !selectedRecord.content }">{{ selectedRecord.content || '尚未补充内容。' }}</p></section>
          <section class="records-detail-section"><h3>下一步 / 待办</h3><p :class="{ muted: !selectedRecord.next }">{{ selectedRecord.next || '尚未设置下一步。' }}</p></section>
          <footer class="records-modal-actions records-detail-actions"><button type="button" class="button button-danger-ghost" @click="deleteRecord(selectedRecord)">删除记录</button><span></span><button type="button" class="button button-secondary" @click="selectedRecordId = ''">关闭</button><button type="button" class="button button-primary" @click="openEdit(selectedRecord)">编辑记录</button></footer>
        </section>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.records-page{gap:18px}.records-intro{align-items:center}.records-stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:13px}.records-stat{display:flex;flex-direction:column;gap:5px;padding:17px 19px;background:#fff;border:1px solid var(--line);border-radius:14px;box-shadow:var(--shadow)}.records-stat>span{font-size:10px;color:var(--muted)}.records-stat>strong{font-size:24px;font-weight:650;letter-spacing:-.04em;color:var(--ink);font-variant-numeric:tabular-nums}.records-stat>small{font-size:10px;color:#929d95}.records-calendar-panel{display:grid;gap:15px}.records-calendar-head,.records-day-heading{display:flex;justify-content:space-between;align-items:center;gap:16px}.records-calendar-head h3,.records-day-heading h3{font-size:16px;margin:4px 0}.records-calendar-head p,.records-day-heading p{font-size:11px;color:var(--muted);margin:4px 0 0}.records-month-control{display:flex;align-items:center;gap:12px}.records-month-control strong{min-width:112px;text-align:center;font-size:13px}.records-icon-button{width:34px;height:34px;border:1px solid #e0e8e1;border-radius:10px;background:#fff;color:#4b6957;font-size:21px;line-height:1;cursor:pointer}.records-icon-button:hover{background:#eff5f0;border-color:#cbdccc}.records-icon-button:disabled{opacity:.5;cursor:not-allowed}.records-toolbar{display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap}.records-legend,.records-filters{display:flex;align-items:center;gap:13px}.records-legend span{display:flex;align-items:center;gap:6px;font-size:10px;color:#78857d}.records-legend i,.records-domain-mark{width:8px;height:8px;border-radius:50%;display:inline-block}.domain-work{background:#699c7d}.domain-study{background:#89a0c8}.domain-life{background:#d5a36e}.records-domain-mark.domain-工作{background:#699c7d}.records-domain-mark.domain-学习{background:#89a0c8}.records-domain-mark.domain-生活{background:#d5a36e}.records-filters label{display:flex;align-items:center;gap:7px;font-size:10px;color:#75827a}.records-filters input,.records-filters select{min-width:120px;padding:7px 9px;border:1px solid #dfe7e0;border-radius:8px;background:#fff;color:#35443b;font:inherit;font-size:10px}.records-calendar-grid{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));border-top:1px solid #edf0ed;border-left:1px solid #edf0ed}.records-weekday{padding:9px 4px;text-align:center;font-size:10px;font-weight:650;color:#85928a;background:#f8faf8;border-right:1px solid #edf0ed;border-bottom:1px solid #edf0ed}.records-calendar-cell{min-width:0;min-height:100px;padding:7px 6px 6px;background:#fff;border-right:1px solid #edf0ed;border-bottom:1px solid #edf0ed}.records-calendar-cell.is-selected{background:#f4f8f4;box-shadow:inset 0 0 0 1px #a8c6ad}.records-calendar-cell.is-empty{background:#fafbfa}.records-calendar-day{display:flex;align-items:center;justify-content:space-between;width:100%;padding:0 2px 5px;border:0;background:transparent;color:#536259;font:inherit;cursor:pointer}.records-calendar-day>span{font-size:11px;font-weight:650}.records-calendar-day>small{font-size:9px;color:#849188}.records-calendar-events{display:grid;gap:3px}.records-calendar-event{display:flex;align-items:center;gap:4px;width:100%;min-width:0;padding:3px 5px;border:0;border-radius:4px;text-align:left;cursor:pointer;font:inherit;font-size:9px}.records-calendar-event i{width:5px;height:5px;border-radius:50%;flex:none;background:currentColor}.records-calendar-event span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.records-calendar-event.domain-工作{background:#edf5ef;color:#497a5a}.records-calendar-event.domain-学习{background:#eff2f9;color:#647da9}.records-calendar-event.domain-生活{background:#fbf3e8;color:#a77a42}.records-calendar-more{justify-self:start;padding:1px 4px;border:0;background:transparent;color:#477958;font-size:9px;cursor:pointer}.records-calendar-hint{font-size:10px;color:#9aa49d}.records-day-panel{display:grid;gap:13px}.records-day-list{display:grid}.records-day-item{display:flex;align-items:center;gap:12px;padding:13px 0;border-bottom:1px solid #edf0ed}.records-day-item:last-child{border-bottom:0}.records-domain-mark{width:9px;height:9px;flex:none}.records-day-open{display:grid;gap:4px;flex:1;min-width:0;padding:0;border:0;background:transparent;text-align:left;cursor:pointer}.records-day-open strong{font-size:12px;color:#334239}.records-day-open small{font-size:10px;color:#829087}.records-day-open>span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:10px;color:#89958d}.records-row-action{padding:6px 9px;border:1px solid #e2e9e3;border-radius:7px;background:#fff;color:#55715e;font-size:10px;cursor:pointer}.records-row-action:hover{background:#eff5f0}.records-row-action.danger{color:#a46152}.records-row-action.danger:hover{background:#fff3f0;border-color:#f0d8d2}.records-empty{display:flex;flex-direction:column;align-items:center;gap:7px;padding:27px 10px;text-align:center}.records-empty-mark{font-size:22px;color:#79a184}.records-empty strong{font-size:12px;color:#536158}.records-empty p{margin:0 0 6px;font-size:10px;color:#8b978f}.records-message{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:11px 14px;border-radius:10px;font-size:11px;line-height:1.6}.records-notice{border:1px solid #d8eadd;background:#edf6ef;color:#2d6547}.records-error{border:1px solid #f0d7d1;background:#fff3f1;color:#934f43}.records-message button{border:0;background:transparent;color:inherit;font-size:17px;cursor:pointer}.records-undo-toast{position:fixed;z-index:80;right:24px;bottom:24px;display:flex;align-items:center;gap:11px;min-width:285px;max-width:min(440px,calc(100vw - 30px));padding:13px 15px 16px;border:1px solid #dce7dd;border-radius:13px;background:#fff;box-shadow:0 12px 35px rgba(31,55,39,.16)}.records-undo-symbol{font-size:19px;color:#477b58}.records-undo-copy{display:grid;gap:3px;flex:1}.records-undo-copy strong{font-size:11px;color:#3e4c42}.records-undo-copy small{font-size:10px;color:#8b978f}.records-undo-toast>button{padding:6px 10px;border:0;border-radius:7px;background:#edf5ee;color:#36724c;font-size:10px;font-weight:650;cursor:pointer}.records-undo-progress{position:absolute;bottom:0;left:0;width:100%;height:3px;overflow:hidden;border-radius:0 0 13px 13px;background:#edf2ed}.records-undo-progress i{display:block;height:100%;background:#79a787;transition:width .2s linear}.records-modal-backdrop{position:fixed;z-index:100;inset:0;display:grid;place-items:center;padding:18px;background:rgba(23,37,29,.42);backdrop-filter:blur(4px)}.records-modal{width:min(660px,100%);max-height:min(90vh,900px);overflow:auto;padding:23px 25px 22px;border:1px solid rgba(255,255,255,.6);border-radius:18px;background:#fff;box-shadow:0 24px 80px rgba(19,37,25,.24)}.records-modal-head{display:flex;align-items:flex-start;justify-content:space-between;gap:14px;padding-bottom:17px;border-bottom:1px solid #edf0ed}.records-modal-head h2{font-size:20px;margin:5px 0 4px}.records-modal-head p{font-size:11px;color:#87938b;margin:0}.records-form{display:grid;gap:13px;padding-top:18px}.records-field{display:grid;gap:6px;min-width:0;font-size:11px;font-weight:600;color:#5a685f}.records-field>b{display:inline;color:#b36a56}.records-field input,.records-field select,.records-field textarea{width:100%;min-width:0;padding:10px 11px;border:1px solid #dfe7e1;border-radius:9px;background:#fff;color:#334239;font:inherit;font-size:12px;outline:none}.records-field textarea{resize:vertical;min-height:80px;line-height:1.65}.records-field input:focus,.records-field select:focus,.records-field textarea:focus{border-color:#7bab89;box-shadow:0 0 0 3px #edf5ee}.records-field-full{grid-column:1/-1}.records-form-row{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:13px}.records-form-error{margin:0;padding:9px 11px;border-radius:8px;background:#fff3f1;color:#944e42;font-size:10px}.records-modal-actions{display:flex;align-items:center;justify-content:flex-end;gap:9px;margin-top:6px;padding-top:15px;border-top:1px solid #edf0ed}.records-detail-modal{width:min(620px,100%)}.records-detail-top{display:flex;align-items:center;gap:14px;padding:19px 0 13px}.records-detail-date{display:grid;place-items:center;min-width:65px;height:54px;padding:4px;border-radius:11px;background:#edf5ee;color:#477b58;font-size:12px;font-weight:650}.records-detail-top h3{margin:0;font-size:16px}.records-detail-top p{margin:5px 0 0;color:#929d95;font-size:10px}.records-detail-meta{display:flex;gap:8px;flex-wrap:wrap;padding-bottom:15px;border-bottom:1px solid #edf0ed}.records-detail-meta span{padding:5px 8px;border-radius:6px;background:#f4f7f4;color:#68766d;font-size:10px}.records-detail-section{padding:14px 0;border-bottom:1px solid #edf0ed}.records-detail-section h3{margin:0 0 8px;font-size:12px}.records-detail-section p{margin:0;white-space:pre-wrap;overflow-wrap:anywhere;color:#55635a;font-size:12px;line-height:1.8}.records-detail-section p.muted{color:#a0aaa3}.records-detail-actions{justify-content:space-between}.records-detail-actions>span{flex:1}.button-danger-ghost{border:1px solid #f0ded9;background:#fff7f5;color:#9c5143}.button-danger-ghost:hover{background:#ffefec}
@media(max-width:760px){.records-toolbar{align-items:flex-start;flex-direction:column}.records-calendar-cell{min-height:82px;padding:5px 4px}.records-calendar-event{padding:3px}.records-calendar-event span{font-size:8px}.records-calendar-day>small{font-size:8px}.records-undo-toast{right:12px;bottom:12px}.records-modal{padding:19px 17px}}
@media(max-width:540px){.records-stats{grid-template-columns:1fr 1fr}.records-stat:last-child{grid-column:1/-1}.records-stat{padding:12px}.records-stat>strong{font-size:20px}.records-calendar-head{align-items:flex-start;flex-direction:column}.records-month-control{width:100%;justify-content:space-between}.records-month-control strong{flex:1}.records-filters{width:100%;display:grid;grid-template-columns:1fr 1fr;gap:8px}.records-filters label{display:grid;gap:5px;min-width:0}.records-filters input,.records-filters select{width:100%;min-width:0}.records-calendar-cell{min-height:62px;padding:4px 2px}.records-calendar-day>span{font-size:10px}.records-calendar-day>small{display:none}.records-calendar-event{justify-content:center;padding:3px 2px}.records-calendar-event span{display:none}.records-calendar-event i{width:6px;height:6px}.records-calendar-more{font-size:8px;padding:0 2px}.records-calendar-hint{font-size:9px}.records-day-heading{align-items:flex-start}.records-day-heading .button{white-space:nowrap;font-size:10px}.records-day-item{gap:7px}.records-day-open>span{max-width:160px}.records-row-action{padding:5px 6px;font-size:9px}.records-form-row{grid-template-columns:1fr}.records-modal-backdrop{padding:10px}.records-modal{max-height:94vh;padding:17px 14px}.records-modal-actions{flex-wrap:wrap}.records-undo-toast{min-width:0;width:calc(100vw - 24px)}.records-detail-actions{justify-content:space-between}}
.records-undo-toast>button.records-undo-finalize{background:#fff3f1;color:#944e42;border:1px solid #f0d7d1}
</style>
