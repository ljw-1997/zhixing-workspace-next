import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildLedgerViewModel, currentLedgerDate, formatLedgerMoney, isValidLedgerDate,
  ledgerMonthKeys, ledgerRangeStart, normalizeLedgerCategoryInput,
  normalizeLedgerItemInput, normalizeLedgerPersonName, normalizeLedgerTransactionInput,
  parseLedgerAmountToCents, sumLedgerCents,
} from '../src/domain/ledger/ledger-utils.mjs';

const now = new Date(2026, 11, 10, 12, 0, 0);
const workspace = {
  ledgerPeople: [{id:'p1',name:'小林'},{id:'p2',name:'小周'}],
  ledgerCategories: [
    {id:'c1',name:'餐饮',type:'expense',color:'#d89b65'},
    {id:'c2',name:'工资',type:'income',color:'#5b9b78'},
    {id:'c3',name:'交通',type:'expense',color:'#6e9bb5'},
  ],
  ledgerItems: [],
  ledgerTransactions: [
    {id:'t1',date:'2026-12-01',type:'expense',personId:'p1',personName:'小林',categoryId:'c1',categoryName:'餐饮',itemName:'早餐',amountCents:1200,createdAt:'2026-12-01T08:00:00Z'},
    {id:'t2',date:'2026-12-02',type:'income',personId:'p1',personName:'小林',categoryId:'c2',categoryName:'工资',itemName:'月薪',amountCents:500000,createdAt:'2026-12-02T08:00:00Z'},
    {id:'t3',date:'2026-12-03',type:'expense',personId:'p2',personName:'小周',categoryId:'c3',categoryName:'交通',itemName:'地铁',amountCents:3400,createdAt:'2026-12-03T08:00:00Z'},
    {id:'t4',date:'2026-12-04',type:'income',personId:'p2',personName:'小周',categoryId:'c2',categoryName:'工资',itemName:'奖金',amountCents:90000,createdAt:'2026-12-04T08:00:00Z'},
    {id:'t5',date:'2026-10-12',type:'expense',personId:'p1',personName:'小林',categoryId:'c1',categoryName:'餐饮',itemName:'午餐',amountCents:2500,createdAt:'2026-10-12T08:00:00Z'},
    {id:'t6',date:'2026-09-12',type:'expense',personId:'p1',personName:'小林',categoryId:'c1',categoryName:'餐饮',itemName:'超出季度',amountCents:3000,createdAt:'2026-09-12T08:00:00Z'},
  ],
};

test('ledger date validation rejects impossible calendar dates', () => {
  assert.equal(isValidLedgerDate('2024-02-29'), true);
  assert.equal(isValidLedgerDate('2025-02-29'), false);
  assert.equal(isValidLedgerDate('2026-04-31'), false);
  assert.equal(isValidLedgerDate('2026-12-10'), true);
});

test('current date uses local calendar fields', () => {
  assert.equal(currentLedgerDate(now), '2026-12-10');
});

test('money parsing uses integer fen and handles exact maximum boundary', () => {
  assert.equal(parseLedgerAmountToCents('0.01'), 1);
  assert.equal(parseLedgerAmountToCents('0001.20'), 120);
  assert.equal(parseLedgerAmountToCents('.50'), 50);
  assert.equal(parseLedgerAmountToCents('123456.78'), 12345678);
  assert.equal(parseLedgerAmountToCents('10000000000.00'), 1_000_000_000_000);
  assert.throws(() => parseLedgerAmountToCents('0'), /大于 0/);
  assert.throws(() => parseLedgerAmountToCents('10000000000.01'), /100 亿元/);
  assert.throws(() => parseLedgerAmountToCents('1.005'), /两位小数/);
  assert.throws(() => parseLedgerAmountToCents('.12.45'), /两位小数/);
  assert.throws(() => parseLedgerAmountToCents('1e3'), /两位小数/);
  assert.throws(() => parseLedgerAmountToCents('-1'), /两位小数/);
});

test('money formatting is integer-safe for very large positive and negative totals', () => {
  assert.equal(formatLedgerMoney(123456789), '¥1,234,567.89');
  assert.equal(formatLedgerMoney(-123456789), '-¥1,234,567.89');
  assert.equal(formatLedgerMoney(0n), '¥0.00');
});

test('sum uses bigint so aggregate totals do not overflow Number safe integer', () => {
  assert.equal(sumLedgerCents([{amountCents:1_000_000_000_000},{amountCents:1_000_000_000_000}]), 2_000_000_000_000n);
});

test('transaction validation keeps dates, references, amount, and note limits strict', () => {
  assert.deepEqual(normalizeLedgerTransactionInput({type:'expense',date:'2026-12-10',personId:'p1',categoryId:'c1',itemName:' 早餐 ',amount:'1.20',note:' coffee '}), {
    type:'expense',date:'2026-12-10',personId:'p1',categoryId:'c1',itemName:'早餐',amountCents:120,note:' coffee ',
  });
  assert.throws(() => normalizeLedgerTransactionInput({type:'other',date:'2026-12-10',personId:'p1',categoryId:'c1',itemName:'x',amount:'1'}), /收支类型/);
  assert.throws(() => normalizeLedgerTransactionInput({type:'expense',date:'2026-02-31',personId:'p1',categoryId:'c1',itemName:'x',amount:'1'}), /日期/);
  assert.throws(() => normalizeLedgerTransactionInput({type:'expense',date:'2026-12-10',personId:'',categoryId:'c1',itemName:'x',amount:'1'}), /记账人/);
  assert.throws(() => normalizeLedgerTransactionInput({type:'expense',date:'2026-12-10',personId:'p1',categoryId:'c1',itemName:'x',amount:'1',note:'x'.repeat(2001)}), /备注/);
});

test('person/item/category inputs validate uniqueness fields and color format', () => {
  assert.equal(normalizeLedgerPersonName(' 小林 '), '小林');
  assert.throws(() => normalizeLedgerPersonName(' '), /记账人/);
  assert.deepEqual(normalizeLedgerItemInput({name:' 早餐 ',type:'expense',categoryId:'c1'}), {name:'早餐',type:'expense',categoryId:'c1'});
  assert.deepEqual(normalizeLedgerCategoryInput({name:'宠物',type:'expense',color:'#abcdef'}), {name:'宠物',type:'expense',color:'#abcdef'});
  assert.throws(() => normalizeLedgerCategoryInput({name:'宠物',type:'expense',color:'red'}), /颜色/);
});

test('month and quarter ranges start on the first day of the correct month', () => {
  assert.equal(ledgerRangeStart('month', now), '2026-12-01');
  assert.equal(ledgerRangeStart('quarter', now), '2026-10-01');
  assert.equal(ledgerRangeStart('all', now), '0000-01-01');
  assert.deepEqual(ledgerMonthKeys(now), ['2026-07','2026-08','2026-09','2026-10','2026-11','2026-12']);
});

test('default ledger view shows current month, all people, all types, and expense analysis', () => {
  const model = buildLedgerViewModel(workspace, {}, now);
  assert.equal(model.personId, 'all');
  assert.equal(model.rows.length, 4);
  assert.equal(model.analysisType, 'expense');
  assert.equal(model.incomeCents, 590000n);
  assert.equal(model.expenseCents, 4600n);
  assert.equal(model.netCents, 585400n);
  assert.equal(model.categoryStats.length, 2);
  assert.equal(model.peopleStats.length, 2);
});

test('type and bookkeeper filters compose; stale person filter falls back to all', () => {
  const model = buildLedgerViewModel(workspace, {type:'income',personId:'p2'}, now);
  assert.equal(model.rows.length, 1);
  assert.equal(model.rows[0].id, 't4');
  assert.equal(model.analysisType, 'income');
  const stale = buildLedgerViewModel(workspace, {personId:'missing'}, now);
  assert.equal(stale.personId, 'all');
  assert.equal(stale.rows.length, 4);
});

test('quarter and all-time range filters behave as legacy rules specify', () => {
  const quarter = buildLedgerViewModel(workspace, {range:'quarter'}, now);
  assert.deepEqual(quarter.rows.map((tx) => tx.id).sort(), ['t1','t2','t3','t4','t5']);
  const all = buildLedgerViewModel(workspace, {range:'all'}, now);
  assert.equal(all.rows.length, 6);
});

test('category/person shares use only the selected analytics type after filters', () => {
  const model = buildLedgerViewModel(workspace, {type:'income'}, now);
  assert.equal(model.categoryStats.length, 1);
  assert.equal(model.categoryStats[0].id, 'c2');
  assert.equal(model.categoryStats[0].share, 100);
  assert.equal(model.peopleStats.reduce((sum, p) => sum + p.count, 0), 2);
});

test('six-month trend is independent of selected date range but respects the person filter', () => {
  const model = buildLedgerViewModel(workspace, {range:'month',type:'expense',personId:'p1'}, now);
  assert.equal(model.monthlyTrend.length, 6);
  assert.equal(model.monthlyTrend.find((item) => item.month === '2026-10').totalCents, 2500n);
  assert.equal(model.monthlyTrend.find((item) => item.month === '2026-12').totalCents, 1200n);
  assert.equal(model.monthlyTrend.find((item) => item.month === '2026-11').totalCents, 0n);
});
