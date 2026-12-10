import type { LedgerCategory, LedgerItem, LedgerPerson, LedgerTransaction, LedgerType, WorkspaceV5 } from '../workspace/types';
export const MAX_LEDGER_AMOUNT_CENTS: number;
export const MAX_LEDGER_NOTE_LENGTH: number;
export function isValidLedgerDate(value: unknown): value is string;
export function currentLedgerDate(now?: Date): string;
export function parseLedgerAmountToCents(value: unknown): number;
export function formatLedgerMoney(cents: bigint | number): string;
export function sumLedgerCents<T>(items: T[], selector?: (item: T) => number | string | bigint): bigint;
export function normalizeLedgerTransactionInput(input: {type: unknown; date: unknown; personId: unknown; categoryId: unknown; itemName: unknown; amount: unknown; note?: unknown}): {type: LedgerType; date: string; personId: string; categoryId: string; itemName: string; amountCents: number; note: string};
export function normalizeLedgerPersonName(value: unknown): string;
export function normalizeLedgerItemInput(input: {name: unknown; type: unknown; categoryId: unknown}): {name: string; type: LedgerType; categoryId: string};
export function normalizeLedgerCategoryInput(input: {name: unknown; type: unknown; color?: unknown}): {name: string; type: LedgerType; color: string};
export function ledgerRangeStart(range: 'month' | 'quarter' | 'all', now?: Date): string;
export function ledgerMonthKeys(now?: Date): string[];
export interface LedgerViewModel {
  range: 'month' | 'quarter' | 'all'; type: 'all' | LedgerType; personId: string; rangeStart: string;
  rows: LedgerTransaction[]; incomes: LedgerTransaction[]; expenses: LedgerTransaction[];
  incomeCents: bigint; expenseCents: bigint; netCents: bigint; totalCount: number;
  analysisType: LedgerType; analysisTotalCents: bigint; analysisCount: number;
  categoryStats: Array<{id:string;name:string;totalCents:bigint;count:number;color:string;share:number}>;
  peopleStats: Array<{id:string;name:string;totalCents:bigint;count:number;share:number}>;
  monthlyTrend: Array<{month:string;label:string;totalCents:bigint;count:number}>;
  maxPersonCents: bigint; maxMonthCents: bigint; personLabel: string;
}
export function buildLedgerViewModel(workspace: WorkspaceV5, filters?: {range?: string;type?: string;personId?: string}, now?: Date): LedgerViewModel;
