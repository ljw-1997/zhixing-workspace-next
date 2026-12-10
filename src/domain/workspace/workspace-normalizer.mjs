import './legacy-schema.js';

export const LEGACY_STORAGE_KEY = 'embedded-lab-workspace-v1';
export const WORKSPACE_SCHEMA_VERSION = 5;

const DEFAULT_CATEGORIES = [
  { id: 'ledger-exp-food', name: '餐饮', type: 'expense', color: '#d89b65', builtin: true },
  { id: 'ledger-exp-transport', name: '交通', type: 'expense', color: '#6e9bb5', builtin: true },
  { id: 'ledger-exp-shopping', name: '购物', type: 'expense', color: '#b78ab8', builtin: true },
  { id: 'ledger-exp-housing', name: '居住', type: 'expense', color: '#82a58a', builtin: true },
  { id: 'ledger-exp-health', name: '医疗健康', type: 'expense', color: '#d47f79', builtin: true },
  { id: 'ledger-exp-entertainment', name: '休闲娱乐', type: 'expense', color: '#8d91c7', builtin: true },
  { id: 'ledger-exp-education', name: '学习成长', type: 'expense', color: '#c6aa61', builtin: true },
  { id: 'ledger-exp-other', name: '其他支出', type: 'expense', color: '#9ba69f', builtin: true },
  { id: 'ledger-inc-salary', name: '工资收入', type: 'income', color: '#5b9b78', builtin: true },
  { id: 'ledger-inc-bonus', name: '奖金', type: 'income', color: '#78a9a0', builtin: true },
  { id: 'ledger-inc-investment', name: '投资理财', type: 'income', color: '#8c9ec7', builtin: true },
  { id: 'ledger-inc-other', name: '其他收入', type: 'income', color: '#b3a06b', builtin: true },
];

export function defaultWorkspace() {
  return {
    version: WORKSPACE_SCHEMA_VERSION,
    profileName: '朋友',
    records: [],
    resources: [],
    notes: [],
    resourceFilter: '全部',
    ledgerPeople: [],
    ledgerCategories: DEFAULT_CATEGORIES.map((item) => ({ ...item })),
    ledgerItems: [],
    ledgerTransactions: [],
  };
}

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function todayString() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function canonicalDomain(value) {
  const domain = typeof value === 'string' ? value.trim() : '';
  return ['工作', '学习', '生活'].includes(domain) ? domain : '学习';
}

function createId(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
}

/**
 * Canonicalizes a V5 workspace using the same allow-list and field semantics as V21.2.10.
 * Validation happens before filling defaults so malformed business records cannot be hidden.
 */
export function normalizeWorkspace(candidate, { strict = true } = {}) {
  if (!isPlainObject(candidate)) throw new Error('工作区数据必须是 JSON 对象。');

  const source = {
    ...candidate,
    records: Array.isArray(candidate.records)
      ? candidate.records.map((record) => isPlainObject(record) ? { ...record, domain: canonicalDomain(record.domain) } : record)
      : candidate.records,
  };

  const schema = globalThis.EmbeddedWorkspaceSchema;
  if (strict && (!schema || typeof schema.validate !== 'function')) {
    throw new Error('工作区 Schema 校验器尚未加载。');
  }
  if (strict) {
    const issues = schema.validate(source);
    if (issues.length) throw new Error(`工作区校验失败：${issues.slice(0, 5).join('；')}`);
  }

  const base = defaultWorkspace();
  const cleanRecords = Array.isArray(source.records) ? source.records.filter(isPlainObject).map((record) => ({
    id: String(record.id || createId('record')),
    title: String(record.title || '未命名记录'),
    date: /^\d{4}-\d{2}-\d{2}$/.test(String(record.date || '')) ? String(record.date) : todayString(),
    minutes: Math.max(0, Math.min(1440, Number(record.minutes) || 0)),
    domain: canonicalDomain(record.domain),
    category: String(record.category || ''),
    content: String(record.content || ''),
    next: String(record.next || ''),
    ...(record.createdAt ? { createdAt: String(record.createdAt) } : {}),
    ...(record.updatedAt ? { updatedAt: String(record.updatedAt) } : {}),
  })) : [];

  const cleanResources = Array.isArray(source.resources) ? source.resources.filter(isPlainObject).map((resource) => ({
    id: String(resource.id || createId('resource')),
    title: String(resource.title || '未命名资源'),
    url: String(resource.url || ''),
    category: String(resource.category || '自定义'),
    tag: String(resource.tag || ''),
    desc: String(resource.desc || ''),
    ...(resource.createdAt ? { createdAt: String(resource.createdAt) } : {}),
    ...(resource.updatedAt ? { updatedAt: String(resource.updatedAt) } : {}),
    ...(resource.custom ? { custom: true } : {}),
  })) : base.resources;

  const cleanNotes = Array.isArray(source.notes) ? source.notes.filter(isPlainObject).map((note) => ({
    id: String(note.id || createId('note')),
    title: String(note.title || '未命名知识卡片'),
    category: String(note.category || '未分类'),
    content: String(note.content || ''),
    ...(note.createdAt ? { createdAt: String(note.createdAt) } : {}),
    ...(note.updatedAt ? { updatedAt: String(note.updatedAt) } : {}),
    ...(note.custom ? { custom: true } : {}),
  })) : [];

  const cleanLedgerPeople = Array.isArray(source.ledgerPeople) ? source.ledgerPeople.filter(isPlainObject).map((person) => ({
    id: String(person.id || createId('ledger-person')),
    name: String(person.name || '未命名记账人').slice(0, 80),
    ...(person.createdAt ? { createdAt: String(person.createdAt) } : {}),
  })) : [];

  const cleanLedgerCategories = Array.isArray(source.ledgerCategories) ? source.ledgerCategories.filter(isPlainObject).map((category) => ({
    id: String(category.id || createId('ledger-category')),
    name: String(category.name || '未命名分类').slice(0, 80),
    type: category.type === 'income' ? 'income' : 'expense',
    color: /^#[0-9a-f]{6}$/i.test(String(category.color || '')) ? String(category.color) : '#9ba69f',
    ...(category.builtin ? { builtin: true } : {}),
    ...(category.createdAt ? { createdAt: String(category.createdAt) } : {}),
  })) : base.ledgerCategories;

  const cleanLedgerItems = Array.isArray(source.ledgerItems) ? source.ledgerItems.filter(isPlainObject).map((item) => ({
    id: String(item.id || createId('ledger-item')),
    name: String(item.name || '未命名事项').slice(0, 100),
    type: item.type === 'income' ? 'income' : 'expense',
    categoryId: String(item.categoryId || ''),
    categoryName: String(item.categoryName || ''),
    ...(item.createdAt ? { createdAt: String(item.createdAt) } : {}),
  })) : [];

  const cleanLedgerTransactions = Array.isArray(source.ledgerTransactions) ? source.ledgerTransactions.filter(isPlainObject).map((item) => ({
    id: String(item.id || createId('ledger-tx')),
    date: /^\d{4}-\d{2}-\d{2}$/.test(String(item.date || '')) ? String(item.date) : todayString(),
    type: item.type === 'income' ? 'income' : 'expense',
    amountCents: Math.max(1, Math.min(1_000_000_000_000, Math.round(Number(item.amountCents) || 1))),
    personId: String(item.personId || ''),
    personName: String(item.personName || '未知记账人').slice(0, 80),
    itemId: String(item.itemId || ''),
    itemName: String(item.itemName || '未命名事项').slice(0, 120),
    categoryId: String(item.categoryId || ''),
    categoryName: String(item.categoryName || '未分类').slice(0, 80),
    note: String(item.note || '').slice(0, 2000),
    ...(item.createdAt ? { createdAt: String(item.createdAt) } : {}),
    ...(item.updatedAt ? { updatedAt: String(item.updatedAt) } : {}),
  })) : [];

  return {
    version: WORKSPACE_SCHEMA_VERSION,
    profileName: typeof source.profileName === 'string' ? source.profileName.slice(0, 60) : base.profileName,
    records: cleanRecords,
    resources: cleanResources,
    notes: cleanNotes,
    resourceFilter: typeof source.resourceFilter === 'string' ? source.resourceFilter : '全部',
    ledgerPeople: cleanLedgerPeople,
    ledgerCategories: cleanLedgerCategories,
    ledgerItems: cleanLedgerItems,
    ledgerTransactions: cleanLedgerTransactions,
  };
}

export function unwrapBackup(parsed) {
  const schema = globalThis.EmbeddedWorkspaceSchema;
  if (schema?.unwrapBackup) return schema.unwrapBackup(parsed);
  if (!isPlainObject(parsed)) throw new Error('备份文件必须是 JSON 对象。');
  if (Object.hasOwn(parsed, 'state')) {
    if (!isPlainObject(parsed.state)) throw new Error('备份文件包含无效的 state 字段。');
    return parsed.state;
  }
  return parsed;
}

export function parseWorkspaceBackup(text) {
  if (typeof text !== 'string') throw new Error('备份内容必须是文本。');
  let parsed;
  try { parsed = JSON.parse(text); } catch { throw new Error('备份文件不是有效的 JSON。'); }
  return normalizeWorkspace(unwrapBackup(parsed), { strict: true });
}

function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item) ?? 'null').join(',')}]`;
  const keys = Object.keys(value).filter((key) => typeof value[key] !== 'undefined').sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
}

/** Fingerprint is used only for drift detection, never for authentication or integrity. */
export function workspaceFingerprint(value) {
  const input = stableStringify(value);
  let hash = 2166136261;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `${(hash >>> 0).toString(16).padStart(8, '0')}:${input.length}`;
}

export function collectWorkspaceMediaReferences(workspace) {
  const refs = new Set();
  for (const note of Array.isArray(workspace?.notes) ? workspace.notes : []) {
    const html = String(note?.content || '');
    const attributes = html.matchAll(/\b(?:src|href)\s*=\s*(["'])(.*?)\1/gi);
    for (const match of attributes) {
      const value = match[2].trim();
      if (/^(?:indexeddb-media:\/\/|supabase-storage:\/\/|data:|blob:)/i.test(value)) refs.add(value);
    }
  }
  return [...refs];
}
