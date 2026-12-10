<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import type { LedgerCategory, LedgerItem, LedgerPerson, LedgerTransaction, LedgerType } from '../domain/workspace/types';
import { buildLedgerViewModel, currentLedgerDate, formatLedgerMoney } from '../domain/ledger/ledger-utils.mjs';
import { useWorkspaceStore } from '../stores/workspace';

const store = useWorkspaceStore();
const range = ref<'month' | 'quarter' | 'all'>('month');
const typeFilter = ref<'all' | LedgerType>('all');
const personFilter = ref('all');
const dialog = ref<'entry' | 'person' | 'item' | 'category' | null>(null);
const editingId = ref('');
const expectedTransaction = ref<LedgerTransaction | null>(null);
const busy = ref(false);
const pageError = ref('');
const notice = ref('');
const rangeOptions = [{id:'month',label:'本月'},{id:'quarter',label:'近三个月'},{id:'all',label:'全部时间'}] as const;
const typeOptions = [{id:'all',label:'全部'},{id:'expense',label:'支出'},{id:'income',label:'收入'}] as const;
const draft = reactive({type:'expense' as LedgerType,date:currentLedgerDate(),personId:'',amount:'',itemName:'',categoryId:'',note:'',name:'',color:'#82a58a'});

const model = computed(() => buildLedgerViewModel(store.workspace,{range:range.value,type:typeFilter.value,personId:personFilter.value}));
const categoriesForType = computed(() => store.workspace.ledgerCategories.filter((item) => item.type === draft.type));
const suggestedItems = computed(() => store.workspace.ledgerItems.filter((item) => item.type === draft.type));
const rangeLabel = computed(() => ({month:'本月',quarter:'近三个月',all:'全部时间'})[range.value]);
const analysisLabel = computed(() => model.value.analysisType === 'income' ? '收入' : '支出');
const shownRows = computed(() => model.value.rows.slice(0,150));
const dialogTitle = computed(() => ({
  entry: editingId.value ? '编辑记账' : draft.type === 'income' ? '记录收入' : '记录支出',
  person: editingId.value ? '编辑记账人' : '新增记账人',
  item: editingId.value ? '编辑记账事项' : '新增记账事项',
  category: editingId.value ? '编辑收支类别' : '新增收支类别',
}[dialog.value || 'entry']));

function clearMessages() { pageError.value=''; notice.value=''; }
function resetDraft() {
  Object.assign(draft,{type:'expense',date:currentLedgerDate(),personId:store.workspace.ledgerPeople[0]?.id||'',amount:'',itemName:'',categoryId:store.workspace.ledgerCategories.find((x)=>x.type==='expense')?.id||'',note:'',name:'',color:'#82a58a'});
}
function defaultCategory(type:LedgerType) { draft.categoryId=store.workspace.ledgerCategories.find((x)=>x.type===type)?.id||''; }
watch(()=>draft.type,(type)=>{if(!store.workspace.ledgerCategories.some((x)=>x.id===draft.categoryId&&x.type===type))defaultCategory(type);});
function openEntry(type:LedgerType,tx?:LedgerTransaction) {
  clearMessages();resetDraft();editingId.value=tx?.id||'';expectedTransaction.value=tx?JSON.parse(JSON.stringify(tx)) as LedgerTransaction:null;
  if(tx)Object.assign(draft,{type:tx.type,date:tx.date,personId:tx.personId,amount:`${Math.floor(tx.amountCents/100)}.${String(tx.amountCents%100).padStart(2,'0')}`,itemName:tx.itemName,categoryId:tx.categoryId,note:tx.note||''});
  else{draft.type=type;draft.personId=store.workspace.ledgerPeople[0]?.id||'';defaultCategory(type);}
  dialog.value='entry';
}
function openPerson(person?:LedgerPerson){clearMessages();resetDraft();editingId.value=person?.id||'';draft.name=person?.name||'';dialog.value='person';}
function openItem(item?:LedgerItem){clearMessages();resetDraft();editingId.value=item?.id||'';if(item)Object.assign(draft,{name:item.name,type:item.type,categoryId:item.categoryId});dialog.value='item';}
function openCategory(item?:LedgerCategory){clearMessages();resetDraft();editingId.value=item?.id||'';if(item)Object.assign(draft,{name:item.name,type:item.type,color:item.color});dialog.value='category';}
function closeDialog(){if(busy.value)return;dialog.value=null;editingId.value='';expectedTransaction.value=null;}
function applyItemSuggestion(){const name=draft.itemName.trim().toLocaleLowerCase();const match=store.workspace.ledgerItems.find((x)=>x.type===draft.type&&x.name.trim().toLocaleLowerCase()===name);if(match&&categoriesForType.value.some((x)=>x.id===match.categoryId))draft.categoryId=match.categoryId;}
async function submitDialog(){
  if(busy.value||!dialog.value)return;clearMessages();busy.value=true;
  try{
    if(dialog.value==='entry'){
      const input={type:draft.type,date:draft.date,personId:draft.personId,amount:draft.amount,itemName:draft.itemName,categoryId:draft.categoryId,note:draft.note};
      if(editingId.value)await store.updateLedgerTransaction(editingId.value,input,expectedTransaction.value||undefined);else await store.createLedgerTransaction(input);
      typeFilter.value='all';personFilter.value='all';notice.value=editingId.value?'记账记录已更新。':'记账记录已保存。';
    }else if(dialog.value==='person'){
      await store.saveLedgerPerson(editingId.value||null,draft.name);notice.value=editingId.value?'记账人已更新，历史名称快照保持不变。':'记账人已创建。';
    }else if(dialog.value==='item'){
      await store.saveLedgerItem(editingId.value||null,{name:draft.name,type:draft.type,categoryId:draft.categoryId});notice.value=editingId.value?'记账事项已更新。':'记账事项已添加。';
    }else if(dialog.value==='category'){
      await store.saveLedgerCategory(editingId.value||null,{name:draft.name,type:draft.type,color:draft.color});notice.value=editingId.value?'收支类别已更新。':'收支类别已添加。';
    }
    dialog.value=null;editingId.value='';expectedTransaction.value=null;
  }catch(cause){pageError.value=(cause as Error).message||'保存失败，请重试。';}
  finally{busy.value=false;}
}
async function deleteTransaction(tx:LedgerTransaction){if(!window.confirm(`确定删除「${tx.itemName}」这笔${tx.type==='income'?'收入':'支出'}吗？`))return;clearMessages();try{await store.deleteLedgerTransaction(tx.id);notice.value='记账记录已删除。';}catch(e){pageError.value=(e as Error).message;}}
async function deletePerson(person:LedgerPerson){if(!window.confirm(`确定删除记账人「${person.name}」吗？已有历史交易时系统会拒绝删除。`))return;clearMessages();try{await store.deleteLedgerPerson(person.id);if(personFilter.value===person.id)personFilter.value='all';notice.value='记账人已删除。';}catch(e){pageError.value=(e as Error).message;}}
async function deleteItem(item:LedgerItem){if(!window.confirm(`确定删除事项模板「${item.name}」吗？历史交易不会受影响。`))return;clearMessages();try{await store.deleteLedgerItem(item.id);notice.value='记账事项已删除，历史交易快照保持不变。';}catch(e){pageError.value=(e as Error).message;}}
async function deleteCategory(item:LedgerCategory){if(!window.confirm(`确定删除类别「${item.name}」吗？仍被使用的类别不能删除。`))return;clearMessages();try{await store.deleteLedgerCategory(item.id);notice.value='收支类别已删除。';}catch(e){pageError.value=(e as Error).message;}}
function width(value:bigint,max:bigint){if(value<=0n||max<=0n)return '0%';return `${Math.max(2,Math.min(100,Number(value*10000n/max)/100))}%`;}
</script>

<template>
  <div class="page-stack ledger-page">
    <section class="page-intro"><div><span class="overline">PERSONAL FINANCE</span><h2>记账</h2><p>记录每一笔收入与支出，按时间、记账人和类别查看资金流向。</p></div><div class="ledger-actions"><button class="button button-outline" type="button" @click="openEntry('income')">＋ 记收入</button><button class="button button-primary" type="button" @click="openEntry('expense')">＋ 记支出</button></div></section>
    <div v-if="pageError" class="ledger-message is-error" role="alert">{{ pageError }}</div>
    <div v-if="notice" class="ledger-message" role="status"><span>{{ notice }}</span><button type="button" @click="notice=''">×</button></div>
    <div v-if="store.legacyMirrorError||store.legacyUpdateAvailable" class="ledger-message is-warning" role="alert">{{ store.legacyMirrorError || '检测到旧版或其他标签页有尚未导入的工作区更新。请先前往设置检查数据，再继续编辑。' }}</div>

    <section class="content-panel ledger-filters">
      <div><b>时间范围</b><div class="ledger-chips"><button v-for="item in rangeOptions" :key="item.id" type="button" :class="{active:range===item.id}" @click="range=item.id">{{ item.label }}</button></div></div>
      <div><b>收支类型</b><div class="ledger-chips"><button v-for="item in typeOptions" :key="item.id" type="button" :class="{active:typeFilter===item.id}" @click="typeFilter=item.id">{{ item.label }}</button></div></div>
      <div class="ledger-person-filter"><b>记账人</b><div class="ledger-chips"><button type="button" :class="{active:personFilter==='all'}" @click="personFilter='all'">全部记账人</button><button v-for="person in store.workspace.ledgerPeople" :key="person.id" type="button" :class="{active:personFilter===person.id}" @click="personFilter=person.id">{{ person.name }}</button></div></div>
    </section>

    <section class="ledger-summary-grid">
      <article v-if="typeFilter==='all'" class="content-panel"><small>累计收入 · {{ rangeLabel }}</small><strong class="income">{{ formatLedgerMoney(model.incomeCents) }}</strong><span>{{ model.incomes.length }} 笔收入</span></article>
      <article v-if="typeFilter==='all'" class="content-panel"><small>累计支出 · {{ rangeLabel }}</small><strong class="expense">{{ formatLedgerMoney(model.expenseCents) }}</strong><span>{{ model.expenses.length }} 笔支出</span></article>
      <article v-if="typeFilter==='all'" class="content-panel"><small>收支结余 · {{ rangeLabel }}</small><strong :class="{expense:model.netCents<0n}">{{ formatLedgerMoney(model.netCents) }}</strong><span>收入减去支出</span></article>
      <article v-else class="content-panel"><small>{{ rangeLabel }}{{ analysisLabel }}</small><strong :class="typeFilter==='income'?'income':'expense'">{{ formatLedgerMoney(model.analysisTotalCents) }}</strong><span>{{ model.analysisCount }} 笔{{ analysisLabel }}</span></article>
      <article class="content-panel"><small>筛选结果</small><strong>{{ model.totalCount }}</strong><span>{{ model.personLabel }} · {{ rangeLabel }}</span></article>
    </section>

    <div class="ledger-columns">
      <div class="ledger-primary-column">
        <section class="content-panel ledger-panel"><header><div><span class="overline">ANALYTICS</span><h3>{{ analysisLabel }}类别分布</h3><p>{{ rangeLabel }} · {{ model.personLabel }} · {{ model.analysisCount }} 笔</p></div></header>
          <div v-if="model.categoryStats.length" class="ledger-distribution"><div v-for="item in model.categoryStats" :key="item.id||item.name" class="ledger-distribution-row"><div><span><i :style="{background:item.color}"></i>{{ item.name }}</span><b>{{ formatLedgerMoney(item.totalCents) }}</b></div><div class="ledger-track"><i :style="{width:`${item.share}%`,background:item.color}"></i></div><small>{{ item.share.toFixed(1) }}% · {{ item.count }} 笔</small></div></div>
          <div v-else class="ledger-empty">还没有{{ analysisLabel }}数据，记录第一笔{{ analysisLabel }}后会自动生成统计。</div>
        </section>
        <section class="content-panel ledger-panel"><header><div><span class="overline">TRANSACTIONS</span><h3>记账明细</h3><p>{{ rangeLabel }} · {{ model.personLabel }} · {{ model.totalCount }} 条记录</p></div></header>
          <div v-if="shownRows.length" class="ledger-table-scroll"><table class="ledger-table"><thead><tr><th>日期 / 事项</th><th>记账人</th><th>类别</th><th>金额</th><th>操作</th></tr></thead><tbody><tr v-for="tx in shownRows" :key="tx.id"><td><b>{{ tx.itemName }}</b><small>{{ tx.date }}<template v-if="tx.note"> · {{ tx.note }}</template></small></td><td>{{ tx.personName }}</td><td>{{ tx.categoryName }}</td><td :class="tx.type==='income'?'income':'expense'">{{ tx.type==='income'?'+':'−' }}{{ formatLedgerMoney(tx.amountCents) }}</td><td><div class="ledger-row-actions"><button type="button" aria-label="编辑" @click="openEntry(tx.type,tx)">编辑</button><button type="button" class="danger" aria-label="删除" @click="deleteTransaction(tx)">删除</button></div></td></tr></tbody></table><p v-if="model.rows.length>150" class="ledger-hint">显示最近 150 条，共 {{ model.rows.length }} 条。缩小时间范围可查看其他记录。</p></div>
          <div v-else class="ledger-empty">当前筛选范围内暂无记账明细。</div>
        </section>
      </div>
      <aside class="ledger-side-column">
        <section class="content-panel ledger-panel"><header><div><span class="overline">BY BOOKKEEPER</span><h3>记账人{{ analysisLabel }}</h3><p>{{ rangeLabel }} · {{ model.personLabel }}</p></div><button class="ledger-add" type="button" @click="openPerson()">＋ 添加</button></header>
          <div v-if="model.peopleStats.length" class="ledger-people"><button v-for="person in model.peopleStats" :key="person.id||person.name" type="button" :class="{active:person.id&&personFilter===person.id}" @click="personFilter=person.id||'all'"><span><b>{{ person.name }}</b><small>{{ person.count }} 笔</small><strong>{{ formatLedgerMoney(person.totalCents) }}</strong></span><i class="ledger-track"><em :style="{width:width(person.totalCents,model.maxPersonCents)}"></em></i></button></div><div v-else class="ledger-empty">当前没有匹配记录。</div>
          <div class="ledger-divider"></div><h3 class="ledger-trend-title">近六个月{{ analysisLabel }}趋势</h3><p class="ledger-subtitle">不受当前日期范围筛选影响</p>
          <div class="ledger-trend"><div v-for="month in model.monthlyTrend" :key="month.month"><b>{{ month.totalCents?formatLedgerMoney(month.totalCents):'—' }}</b><i><em :style="{height:width(month.totalCents,model.maxMonthCents)}"></em></i><small>{{ month.label }}</small></div></div>
        </section>
      </aside>
    </div>

    <details class="content-panel ledger-manage"><summary><span><b>自定义管理</b><small>记账人、事项与收支类别</small></span><em>{{ store.workspace.ledgerPeople.length }} 人 · {{ store.workspace.ledgerItems.length }} 事项 · {{ store.workspace.ledgerCategories.length }} 类</em></summary>
      <div class="ledger-manage-grid">
        <section><header><b>记账人</b><button type="button" @click.prevent="openPerson()">＋ 添加</button></header><div v-for="person in store.workspace.ledgerPeople" :key="person.id" class="ledger-manage-row"><span><b>{{ person.name }}</b><small>{{ store.workspace.ledgerTransactions.filter((tx)=>tx.personId===person.id).length }} 笔历史记录</small></span><div><button type="button" @click="openPerson(person)">编辑</button><button type="button" class="danger" @click="deletePerson(person)">删除</button></div></div><p v-if="!store.workspace.ledgerPeople.length">尚未添加记账人。</p></section>
        <section><header><b>记账事项</b><button type="button" @click.prevent="openItem()">＋ 添加</button></header><div v-for="item in store.workspace.ledgerItems" :key="item.id" class="ledger-manage-row"><span><b>{{ item.name }}</b><small>{{ item.type==='income'?'收入':'支出' }} · {{ item.categoryName||'未分类' }}</small></span><div><button type="button" @click="openItem(item)">编辑</button><button type="button" class="danger" @click="deleteItem(item)">删除</button></div></div><p v-if="!store.workspace.ledgerItems.length">常用事项可在录入时自动创建，也可以手动添加。</p></section>
        <section><header><b>收支类别</b><button type="button" @click.prevent="openCategory()">＋ 添加</button></header><div v-for="item in store.workspace.ledgerCategories" :key="item.id" class="ledger-manage-row"><span><b><i class="ledger-category-dot" :style="{background:item.color}"></i>{{ item.name }}</b><small>{{ item.type==='income'?'收入':'支出' }}类别{{ item.builtin?' · 默认':'' }}</small></span><div v-if="!item.builtin"><button type="button" @click="openCategory(item)">编辑</button><button type="button" class="danger" @click="deleteCategory(item)">删除</button></div><em v-else>默认</em></div></section>
      </div>
    </details>

    <div v-if="dialog" class="ledger-backdrop" @click.self="closeDialog"><section class="ledger-modal" role="dialog" aria-modal="true" :aria-label="dialogTitle"><header><div><span class="overline">PERSONAL FINANCE</span><h2>{{ dialogTitle }}</h2><p v-if="dialog==='entry'">金额以人民币保存为整数分，交易会保留当时人员、事项和类别名称。</p><p v-else-if="dialog==='person'">例如：我、配偶、孩子或家庭成员。</p><p v-else-if="dialog==='item'">保存常用事项模板，便于快速录入。</p><p v-else>类别用于收支统计和交易归类。</p></div><button type="button" aria-label="关闭" @click="closeDialog">×</button></header>
      <form data-workspace-draft="true" @submit.prevent="submitDialog">
        <template v-if="dialog==='entry'"><div class="ledger-form-grid"><label>收支类型 *<select v-model="draft.type"><option value="expense">支出</option><option value="income">收入</option></select></label><label>日期 *<input v-model="draft.date" type="date" required /></label></div><div class="ledger-form-grid"><label>记账人 *<select v-model="draft.personId" required><option value="" disabled>请选择记账人</option><option v-for="person in store.workspace.ledgerPeople" :key="person.id" :value="person.id">{{ person.name }}</option></select></label><label>金额（人民币） *<input v-model="draft.amount" type="number" min="0.01" max="10000000000" step="0.01" inputmode="decimal" required placeholder="0.00" /></label></div><label>记账事项 *<input v-model="draft.itemName" list="ledger-item-suggestions" maxlength="120" required placeholder="例如：早餐、地铁、房租、工资" @change="applyItemSuggestion" /><datalist id="ledger-item-suggestions"><option v-for="item in suggestedItems" :key="item.id" :value="item.name" /></datalist></label><label>所属类别 *<select v-model="draft.categoryId" required><option value="" disabled>请选择类别</option><option v-for="item in categoriesForType" :key="item.id" :value="item.id">{{ item.name }}</option></select></label><label>备注<textarea v-model="draft.note" rows="3" maxlength="2000" placeholder="商户、用途或其他说明" /></label><p v-if="!store.workspace.ledgerPeople.length" class="ledger-form-warning">请先创建记账人。<button type="button" @click="openPerson()">立即创建</button></p></template>
        <template v-else-if="dialog==='person'"><label>记账人名称 *<input v-model="draft.name" required maxlength="80" /></label></template>
        <template v-else-if="dialog==='item'"><label>事项名称 *<input v-model="draft.name" required maxlength="100" /></label><div class="ledger-form-grid"><label>收支类型 *<select v-model="draft.type"><option value="expense">支出</option><option value="income">收入</option></select></label><label>默认类别 *<select v-model="draft.categoryId" required><option value="" disabled>请选择类别</option><option v-for="item in categoriesForType" :key="item.id" :value="item.id">{{ item.name }}</option></select></label></div></template>
        <template v-else-if="dialog==='category'"><label>类别名称 *<input v-model="draft.name" required maxlength="80" /></label><div class="ledger-form-grid"><label>收支类型 *<select v-model="draft.type"><option value="expense">支出</option><option value="income">收入</option></select></label><label>图表颜色 *<input v-model="draft.color" type="color" /></label></div></template>
        <footer><button type="button" class="button button-outline" :disabled="busy" @click="closeDialog">取消</button><button type="submit" class="button button-primary" :disabled="busy||(dialog==='entry'&&!store.workspace.ledgerPeople.length)">{{ busy?'正在保存…':'保存' }}</button></footer>
      </form></section></div>
  </div>
</template>

<style scoped>
.ledger-page{gap:18px}.ledger-actions{display:flex;gap:8px;flex-wrap:wrap}.ledger-message{display:flex;justify-content:space-between;gap:12px;padding:11px 14px;border:1px solid #dbe7dd;border-radius:11px;background:#f3f8f4;color:#386047;font-size:12px}.ledger-message button{border:0;background:none;font-size:20px;color:inherit;cursor:pointer}.ledger-message.is-error{background:#fff5f3;border-color:#f0d0ca;color:#963f35}.ledger-message.is-warning{background:#fff9eb;border-color:#efdfb8;color:#795a1e}.ledger-filters{padding:15px 17px;display:grid;gap:13px}.ledger-filters>div{display:grid;gap:7px}.ledger-filters b{font-size:11px;color:#78857c}.ledger-person-filter{border-top:1px solid #edf1ed;padding-top:12px}.ledger-chips{display:flex;gap:7px;flex-wrap:wrap}.ledger-chips button{border:1px solid #e1e8e2;border-radius:99px;background:#fff;color:#68766d;padding:6px 12px;font-size:11px;cursor:pointer}.ledger-chips button.active{background:#eaf3ed;border-color:#b9d2c0;color:#276044;font-weight:700}.ledger-summary-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px}.ledger-summary-grid article{padding:13px 15px;display:grid;gap:6px;min-width:0}.ledger-summary-grid small{font-size:11px;color:#869188}.ledger-summary-grid strong{font-size:clamp(17px,2vw,23px);color:#344b3a;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}.ledger-summary-grid span{font-size:10px;color:#a0a9a2}.ledger-summary-grid .income,.income{color:#37865b!important}.ledger-summary-grid .expense,.expense{color:#c16b55!important}.ledger-columns{display:grid;grid-template-columns:minmax(0,1.5fr) minmax(260px,.8fr);gap:14px;align-items:start}.ledger-primary-column,.ledger-side-column{display:grid;gap:14px;min-width:0}.ledger-panel{padding:17px;min-width:0}.ledger-panel>header{display:flex;justify-content:space-between;gap:10px;margin-bottom:15px}.ledger-panel>header h3{font-size:16px;color:#314637;margin:4px 0}.ledger-panel>header p{font-size:10px;color:#97a199;margin:0}.ledger-distribution{display:grid;gap:13px}.ledger-distribution-row{display:grid;gap:6px}.ledger-distribution-row>div:first-child{display:flex;justify-content:space-between;gap:10px;color:#607066;font-size:11px}.ledger-distribution-row>div:first-child span{display:flex;align-items:center;gap:7px}.ledger-distribution-row>div:first-child span i,.ledger-category-dot{width:9px;height:9px;border-radius:50%;display:inline-block;flex:0 0 auto}.ledger-distribution-row>div:first-child b{color:#435449;font-variant-numeric:tabular-nums}.ledger-track{height:7px;background:#edf1ed;border-radius:99px;overflow:hidden;display:block}.ledger-track>i,.ledger-track>em{height:100%;display:block;border-radius:99px}.ledger-distribution-row small{color:#9aa49d;font-size:10px}.ledger-empty{padding:22px 10px;text-align:center;color:#8b978e;font-size:12px}.ledger-table-scroll{overflow:auto}.ledger-table{width:100%;min-width:630px;border-collapse:collapse}.ledger-table th{text-align:left;background:#f8faf8;color:#8a968e;font-size:10px;padding:9px}.ledger-table td{padding:11px 9px;border-top:1px solid #edf1ed;color:#536158;font-size:11px;vertical-align:middle}.ledger-table td:first-child b,.ledger-table td:first-child small{display:block}.ledger-table td:first-child b{font-size:11px;color:#364a3b}.ledger-table td:first-child small{font-size:10px;color:#9aa39c;margin-top:4px;max-width:220px;overflow-wrap:anywhere}.ledger-table td:nth-child(4){font-weight:700;white-space:nowrap;font-variant-numeric:tabular-nums}.ledger-row-actions{display:flex;gap:6px}.ledger-row-actions button,.ledger-manage-row button{border:0;background:none;color:#477a58;font-size:10px;cursor:pointer;padding:3px}.ledger-row-actions button.danger,.ledger-manage-row button.danger{color:#b66c60}.ledger-hint,.ledger-manage-grid p{font-size:10px;color:#9aa39c}.ledger-add{border:0;background:none;color:#37764e;font-size:11px;cursor:pointer}.ledger-people{display:grid;gap:12px}.ledger-people>button{border:0;background:none;padding:0;display:grid;gap:6px;text-align:left;cursor:pointer}.ledger-people>button>span{display:grid;grid-template-columns:minmax(0,1fr) auto auto;gap:8px;align-items:center}.ledger-people b{font-size:11px;color:#58685d}.ledger-people small{font-size:10px;color:#99a39b}.ledger-people strong{font-size:10px;color:#43554a}.ledger-people>button.active b,.ledger-people>button.active strong{color:#2e8050}.ledger-people .ledger-track{height:6px}.ledger-people .ledger-track em{background:#80a98b}.ledger-divider{height:1px;background:#edf1ed;margin:17px 0 12px}.ledger-trend-title{font-size:13px;color:#44574a;margin:0 0 4px}.ledger-subtitle{font-size:10px;color:#9aa39c;margin:0 0 10px}.ledger-trend{height:125px;display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:5px;align-items:stretch}.ledger-trend>div{display:grid;grid-template-rows:23px 1fr 15px;justify-items:center;align-items:end;min-width:0}.ledger-trend b{font-size:8px;color:#819087;white-space:nowrap;max-width:100%;overflow:hidden;text-overflow:ellipsis}.ledger-trend>div>i{height:100%;width:100%;max-width:22px;background:#f0f4f0;display:flex;align-items:end;border-radius:5px 5px 1px 1px;overflow:hidden}.ledger-trend em{display:block;width:100%;background:#77a287;border-radius:5px 5px 1px 1px}.ledger-trend small{font-size:9px;color:#9aa49c}.ledger-manage{overflow:hidden}.ledger-manage>summary{list-style:none;padding:15px 17px;display:flex;justify-content:space-between;align-items:center;gap:12px;cursor:pointer}.ledger-manage>summary::-webkit-details-marker{display:none}.ledger-manage>summary span{display:grid;gap:4px}.ledger-manage>summary b{font-size:12px;color:#46594b}.ledger-manage>summary small,.ledger-manage>summary em{font-size:10px;color:#98a29a;font-style:normal}.ledger-manage-grid{padding:15px;border-top:1px solid #edf1ed;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:18px}.ledger-manage-grid section{min-width:0}.ledger-manage-grid section>header{display:flex;justify-content:space-between;align-items:center;margin-bottom:8px}.ledger-manage-grid section>header b{font-size:11px;color:#596a5f}.ledger-manage-grid section>header button{border:0;background:none;color:#39764f;font-size:10px;cursor:pointer}.ledger-manage-row{display:flex;justify-content:space-between;align-items:center;gap:8px;padding:8px 0;border-bottom:1px solid #f0f3f0}.ledger-manage-row>span{display:grid;gap:3px;min-width:0}.ledger-manage-row>span b{font-size:10px;color:#58685d;overflow-wrap:anywhere}.ledger-manage-row small{font-size:9px;color:#9ba59d}.ledger-manage-row>span b i{margin-right:5px}.ledger-manage-row>div{display:flex;gap:2px;flex:0 0 auto}.ledger-manage-row em{font-size:9px;color:#9ba59d;font-style:normal}.ledger-backdrop{position:fixed;z-index:1000;inset:0;background:rgba(22,36,27,.42);display:grid;place-items:center;padding:16px;overflow:auto}.ledger-modal{width:min(100%,540px);background:#fff;border-radius:17px;padding:22px;box-shadow:0 22px 80px rgba(19,36,25,.2);margin:auto}.ledger-modal>header{display:flex;justify-content:space-between;gap:14px;margin-bottom:16px}.ledger-modal h2{font-size:19px;color:#304637;margin:6px 0}.ledger-modal header p{font-size:11px;color:#89958d;margin:0;line-height:1.5}.ledger-modal header>button{width:30px;height:30px;border:1px solid #e5ebe5;border-radius:9px;background:#fff;color:#66756b;font-size:18px;cursor:pointer}.ledger-modal form{display:grid;gap:13px}.ledger-modal label{display:grid;gap:6px;font-size:11px;color:#68766d;font-weight:650}.ledger-modal input,.ledger-modal select,.ledger-modal textarea{width:100%;min-height:39px;padding:8px 10px;border:1px solid #dfe7e0;border-radius:9px;background:#fff;color:#35473a;font:inherit;font-weight:400;outline:none}.ledger-modal input:focus,.ledger-modal select:focus,.ledger-modal textarea:focus{border-color:#77a184;box-shadow:0 0 0 3px rgba(95,151,111,.12)}.ledger-modal textarea{resize:vertical}.ledger-modal input[type=color]{padding:3px;height:39px}.ledger-form-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:11px}.ledger-modal footer{display:flex;justify-content:flex-end;gap:8px;margin-top:5px}.ledger-form-warning{font-size:10px;color:#a36a36;margin:0}.ledger-form-warning button{border:0;background:none;color:#397653;text-decoration:underline;cursor:pointer}
@media(max-width:980px){.ledger-columns{grid-template-columns:1fr}.ledger-summary-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.ledger-manage-grid{grid-template-columns:1fr 1fr}}
@media(max-width:620px){.ledger-page{gap:13px}.ledger-filters{padding:13px}.ledger-summary-grid{gap:7px}.ledger-summary-grid article{padding:11px}.ledger-summary-grid strong{font-size:17px}.ledger-panel{padding:13px}.ledger-manage-grid{grid-template-columns:1fr}.ledger-manage>summary{align-items:flex-start;flex-direction:column}.ledger-modal{padding:16px}.ledger-form-grid{grid-template-columns:1fr}.ledger-actions .button{font-size:11px;padding:8px 10px}}
</style>
