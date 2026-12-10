export type RecordDomain = '工作' | '学习' | '生活';
export type LedgerType = 'income' | 'expense';

export interface DailyRecord {
  id: string;
  title: string;
  date: string;
  minutes: number;
  domain: RecordDomain;
  category: string;
  content: string;
  next: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface ResourceItem {
  id: string;
  title: string;
  url: string;
  category: string;
  tag: string;
  desc: string;
  createdAt?: string;
  updatedAt?: string;
  custom?: boolean;
}

export interface KnowledgeNote {
  id: string;
  title: string;
  category: string;
  content: string;
  createdAt?: string;
  updatedAt?: string;
  custom?: boolean;
}

export interface LedgerPerson { id: string; name: string; createdAt?: string }
export interface LedgerCategory {
  id: string;
  name: string;
  type: LedgerType;
  color: string;
  builtin?: boolean;
  createdAt?: string;
}
export interface LedgerItem {
  id: string;
  name: string;
  type: LedgerType;
  categoryId: string;
  categoryName: string;
  createdAt?: string;
}
export interface LedgerTransaction {
  id: string;
  date: string;
  type: LedgerType;
  amountCents: number;
  personId: string;
  personName: string;
  itemId: string;
  itemName: string;
  categoryId: string;
  categoryName: string;
  note: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface WorkspaceV5 {
  version: 5;
  profileName: string;
  records: DailyRecord[];
  resources: ResourceItem[];
  notes: KnowledgeNote[];
  resourceFilter: string;
  ledgerPeople: LedgerPerson[];
  ledgerCategories: LedgerCategory[];
  ledgerItems: LedgerItem[];
  ledgerTransactions: LedgerTransaction[];
}

export type WorkspaceCollection = 'records' | 'resources' | 'notes' | 'ledgerTransactions';
