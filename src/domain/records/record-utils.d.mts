import type { DailyRecord } from '../workspace/types';
export function isValidIsoDate(value: unknown): value is string;
export function currentLocalDate(now?: Date): string;
export function toLocalDate(dateValue: string): Date | null;
export function toMonthKey(dateValue: string): string;
export function shiftMonth(monthKey: string, amount: number): string;
export function buildMonthCalendar(monthKey: string): Array<string | null>;
export function summarizeRecords(records: DailyRecord[], monthKey: string, selectedDate: string, domainFilter?: '全部' | '工作' | '学习' | '生活'): {
  totalCount: number; totalMinutes: number; monthCount: number; monthMinutes: number; dayCount: number; dayMinutes: number;
};
export function sortRecords(records: DailyRecord[]): DailyRecord[];

export function normalizeRecordInput(input: {
  title: unknown; date: unknown; minutes: unknown; domain: unknown;
  category?: unknown; content?: unknown; next?: unknown;
}): {
  title: string; date: string; minutes: number; domain: '工作' | '学习' | '生活';
  category: string; content: string; next: string;
};
