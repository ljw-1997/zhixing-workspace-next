import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMonthCalendar,
  currentLocalDate,
  isValidIsoDate,
  normalizeRecordInput,
  shiftMonth,
  sortRecords,
  summarizeRecords,
  toLocalDate,
} from '../src/domain/records/record-utils.mjs';

const sample = [
  { id: 'r1', title: '工作计划', date: '2026-12-10', minutes: 60, domain: '工作', createdAt: '2026-12-10T08:00:00.000Z' },
  { id: 'r2', title: '阅读', date: '2026-12-10', minutes: 35, domain: '学习', createdAt: '2026-12-10T09:00:00.000Z' },
  { id: 'r3', title: '散步', date: '2026-12-09', minutes: 25, domain: '生活', createdAt: '2026-12-09T08:00:00.000Z' },
];

test('date validation rejects impossible dates and accepts leap days', () => {
  assert.equal(isValidIsoDate('2024-02-29'), true);
  assert.equal(isValidIsoDate('2025-02-29'), false);
  assert.equal(isValidIsoDate('2026-04-31'), false);
  assert.equal(isValidIsoDate('2026-12-10'), true);
  assert.equal(isValidIsoDate('0040-02-29'), true);
  assert.equal(isValidIsoDate('0041-02-29'), false);
  assert.ok(toLocalDate('0040-02-29') instanceof Date);
  assert.equal(toLocalDate('0040-02-30'), null);
});

test('month navigation correctly crosses year boundaries', () => {
  assert.equal(shiftMonth('2026-01', -1), '2025-12');
  assert.equal(shiftMonth('2026-12', 1), '2027-01');
  assert.equal(shiftMonth('0040-01', -1), '0039-12');
  assert.throws(() => shiftMonth('0000-01', -1), /supported YYYY-MM range/);
  assert.throws(() => shiftMonth('2026-13', 1), /invalid month/);
});

test('month calendar starts on Monday and contains complete week rows', () => {
  const february = buildMonthCalendar('2024-02');
  assert.equal(february.length % 7, 0);
  assert.equal(february.filter(Boolean).length, 29);
  assert.equal(february.filter(Boolean)[0], '2024-02-01');
  assert.equal(february.at(-1), null);
  const march = buildMonthCalendar('2026-03');
  assert.equal(march.length % 7, 0);
  assert.equal(march.filter(Boolean).length, 31);
});

test('record form validation normalizes content and enforces field limits', () => {
  const result = normalizeRecordInput({
    title: '  今日复盘  ', date: '2026-12-10', minutes: 45,
    domain: '工作', category: ' 项目 ', content: '完成第一阶段', next: '继续验证',
  });
  assert.deepEqual(result, {
    title: '今日复盘', date: '2026-12-10', minutes: 45,
    domain: '工作', category: '项目', content: '完成第一阶段', next: '继续验证',
  });
  assert.throws(() => normalizeRecordInput({ title: ' ', date: '2026-12-10', minutes: 0 }), /标题/);
  assert.throws(() => normalizeRecordInput({ title: 'x', date: '2026-02-31', minutes: 0 }), /日期/);
  assert.throws(() => normalizeRecordInput({ title: 'x', date: '2026-12-10', minutes: 1441 }), /用时/);
  assert.throws(() => normalizeRecordInput({ title: 'x', date: '2026-12-10', minutes: 1.5 }), /整数分钟/);
  assert.equal(normalizeRecordInput({ title: 'x', date: '2026-12-10', minutes: 0, content: 'a'.repeat(100_001) }).content.length, 100_001);
});

test('daily statistics apply domain filters and aggregate daily and monthly minutes', () => {
  assert.deepEqual(summarizeRecords(sample, '2026-12', '2026-12-10', '全部'), {
    totalCount: 3, totalMinutes: 120, monthCount: 3, monthMinutes: 120, dayCount: 2, dayMinutes: 95,
  });
  assert.deepEqual(summarizeRecords(sample, '2026-12', '2026-12-10', '工作'), {
    totalCount: 1, totalMinutes: 60, monthCount: 1, monthMinutes: 60, dayCount: 1, dayMinutes: 60,
  });
});

test('record ordering uses date and creation time while preserving original order on ties', () => {
  const sorted = sortRecords(sample);
  assert.deepEqual(sorted.map((item) => item.id), ['r2', 'r1', 'r3']);
  const tied = sortRecords([
    { id: 'first', date: '2026-12-10', createdAt: '2026-12-10T09:00:00.000Z' },
    { id: 'second', date: '2026-12-10', createdAt: '2026-12-10T09:00:00.000Z' },
  ]);
  assert.deepEqual(tied.map((item) => item.id), ['first', 'second']);
});

test('current local date uses local calendar fields, not UTC date slicing', () => {
  const lateLocal = new Date(2026, 11, 10, 23, 59, 0);
  assert.equal(currentLocalDate(lateLocal), '2026-12-10');
});
