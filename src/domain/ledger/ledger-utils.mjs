export const MAX_LEDGER_AMOUNT_CENTS = 1_000_000_000_000;
export const MAX_LEDGER_NOTE_LENGTH = 2_000;

export function isValidLedgerDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(0, 0, 0, 0);
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

export function currentLedgerDate(now = new Date()) {
  return `${String(now.getFullYear()).padStart(4, '0')}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

/** Parse decimal yuan into integer fen without using binary floating-point arithmetic. */
export function parseLedgerAmountToCents(value) {
  const text = String(value ?? '').trim();
  if (!/^(?:\d{1,11}(?:\.\d{1,2})?|\.\d{1,2})$/.test(text)) {
    throw new Error('金额必须大于 0，最多保留两位小数，且不能超过 100 亿元。');
  }
  const [yuanPart = '0', fenPart = ''] = text.split('.');
  const cents = BigInt(yuanPart || '0') * 100n + BigInt((fenPart + '00').slice(0, 2));
  if (cents < 1n || cents > BigInt(MAX_LEDGER_AMOUNT_CENTS)) {
    throw new Error('金额必须大于 0，且不能超过 100 亿元。');
  }
  return Number(cents);
}

export function formatLedgerMoney(cents) {
  const amount = typeof cents === 'bigint' ? cents : BigInt(Number.isSafeInteger(cents) ? cents : 0);
  const negative = amount < 0n;
  const absolute = negative ? -amount : amount;
  const yuan = absolute / 100n;
  const fen = String(absolute % 100n).padStart(2, '0');
  return `${negative ? '-' : ''}¥${new Intl.NumberFormat('zh-CN').format(yuan)}.${fen}`;
}

export function sumLedgerCents(items, selector = (item) => item.amountCents) {
  return (Array.isArray(items) ? items : []).reduce((total, item) => total + BigInt(selector(item) || 0), 0n);
}

export function normalizeLedgerTransactionInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TypeError('记账内容无效。');
  const type = input.type;
  if (type !== 'income' && type !== 'expense') throw new Error('请选择有效的收支类型。');
  const date = String(input.date || '');
  if (!isValidLedgerDate(date)) throw new Error('请选择有效的记账日期。');
  const personId = String(input.personId || '').trim();
  if (!personId) throw new Error('请先创建并选择记账人。');
  const categoryId = String(input.categoryId || '').trim();
  if (!categoryId) throw new Error('请选择所属类别。');
  const itemName = String(input.itemName || '').trim();
  if (!itemName) throw new Error('请填写记账事项。');
  if (itemName.length > 120) throw new Error('记账事项不能超过 120 个字符。');
  const amountCents = parseLedgerAmountToCents(input.amount);
  const note = String(input.note || '');
  if (note.length > MAX_LEDGER_NOTE_LENGTH) throw new Error('备注不能超过 2,000 个字符。');
  return { type, date, personId, categoryId, itemName, amountCents, note };
}

export function normalizeLedgerPersonName(value) {
  const name = String(value || '').trim();
  if (!name) throw new Error('请填写记账人名称。');
  if (name.length > 80) throw new Error('记账人名称不能超过 80 个字符。');
  return name;
}

export function normalizeLedgerItemInput(input) {
  const name = String(input?.name || '').trim();
  if (!name) throw new Error('请填写事项名称。');
  if (name.length > 100) throw new Error('事项名称不能超过 100 个字符。');
  if (input?.type !== 'income' && input?.type !== 'expense') throw new Error('请选择有效的收支类型。');
  const categoryId = String(input.categoryId || '').trim();
  if (!categoryId) throw new Error('请选择默认类别。');
  return { name, type: input.type, categoryId };
}

export function normalizeLedgerCategoryInput(input) {
  const name = String(input?.name || '').trim();
  if (!name) throw new Error('请填写类别名称。');
  if (name.length > 80) throw new Error('类别名称不能超过 80 个字符。');
  if (input?.type !== 'income' && input?.type !== 'expense') throw new Error('请选择有效的收支类型。');
  const color = String(input.color || '#82a58a');
  if (!/^#[0-9a-f]{6}$/i.test(color)) throw new Error('请选择有效的六位十六进制颜色。');
  return { name, type: input.type, color };
}

function localMonthStart(year, monthIndex) {
  const date = new Date(0);
  date.setFullYear(year, monthIndex, 1);
  date.setHours(0, 0, 0, 0);
  return `${String(date.getFullYear()).padStart(4, '0')}-${String(date.getMonth() + 1).padStart(2, '0')}-01`;
}

export function ledgerRangeStart(range, now = new Date()) {
  if (range === 'all') return '0000-01-01';
  const offset = range === 'quarter' ? -2 : 0;
  return localMonthStart(now.getFullYear(), now.getMonth() + offset);
}

export function ledgerMonthKeys(now = new Date()) {
  return Array.from({ length: 6 }, (_, index) => {
    const offset = index - 5;
    const date = new Date(0);
    date.setFullYear(now.getFullYear(), now.getMonth() + offset, 1);
    date.setHours(0, 0, 0, 0);
    return `${String(date.getFullYear()).padStart(4, '0')}-${String(date.getMonth() + 1).padStart(2, '0')}`;
  });
}

export function buildLedgerViewModel(workspace, filters = {}, now = new Date()) {
  const transactions = Array.isArray(workspace?.ledgerTransactions) ? workspace.ledgerTransactions : [];
  const people = Array.isArray(workspace?.ledgerPeople) ? workspace.ledgerPeople : [];
  const categories = Array.isArray(workspace?.ledgerCategories) ? workspace.ledgerCategories : [];
  const range = ['month', 'quarter', 'all'].includes(filters.range) ? filters.range : 'month';
  const type = ['income', 'expense'].includes(filters.type) ? filters.type : 'all';
  const requestedPerson = String(filters.personId || 'all');
  const personId = requestedPerson === 'all' || people.some((person) => person.id === requestedPerson) ? requestedPerson : 'all';
  const rangeStart = ledgerRangeStart(range, now);

  const rows = transactions
    .filter((tx) => String(tx.date || '') >= rangeStart)
    .filter((tx) => type === 'all' || tx.type === type)
    .filter((tx) => personId === 'all' || tx.personId === personId)
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')) || String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

  const incomes = rows.filter((tx) => tx.type === 'income');
  const expenses = rows.filter((tx) => tx.type === 'expense');
  const analysisType = type === 'income' ? 'income' : 'expense';
  const analysisRows = rows.filter((tx) => tx.type === analysisType);
  const analysisTotal = sumLedgerCents(analysisRows);

  const categoryMap = new Map();
  for (const tx of analysisRows) {
    const key = tx.categoryId || tx.categoryName;
    const entry = categoryMap.get(key) || { id: tx.categoryId || '', name: tx.categoryName || '未分类', totalCents: 0n, count: 0 };
    entry.totalCents += BigInt(tx.amountCents);
    entry.count += 1;
    categoryMap.set(key, entry);
  }
  const categoryStats = [...categoryMap.values()]
    .sort((a, b) => a.totalCents === b.totalCents ? a.name.localeCompare(b.name, 'zh-CN') : a.totalCents > b.totalCents ? -1 : 1)
    .map((entry) => ({ ...entry, color: categories.find((category) => category.id === entry.id)?.color || '#9ba69f', share: analysisTotal > 0n ? Number(entry.totalCents * 10_000n / analysisTotal) / 100 : 0 }));

  const peopleMap = new Map();
  for (const tx of analysisRows) {
    const key = tx.personId || tx.personName;
    const entry = peopleMap.get(key) || { id: tx.personId || '', name: tx.personName || '未知记账人', totalCents: 0n, count: 0 };
    entry.totalCents += BigInt(tx.amountCents);
    entry.count += 1;
    peopleMap.set(key, entry);
  }
  const peopleStats = [...peopleMap.values()]
    .sort((a, b) => a.totalCents === b.totalCents ? a.name.localeCompare(b.name, 'zh-CN') : a.totalCents > b.totalCents ? -1 : 1)
    .map((entry) => ({ ...entry, share: analysisTotal > 0n ? Number(entry.totalCents * 10_000n / analysisTotal) / 100 : 0 }));

  const months = ledgerMonthKeys(now);
  const monthlyTrend = months.map((month) => {
    const monthlyRows = transactions.filter((tx) => String(tx.date || '').startsWith(`${month}-`)
      && tx.type === analysisType && (personId === 'all' || tx.personId === personId));
    return { month, label: `${Number(month.slice(5, 7))}月`, totalCents: sumLedgerCents(monthlyRows), count: monthlyRows.length };
  });

  return {
    range, type, personId, rangeStart, rows, incomes, expenses,
    incomeCents: sumLedgerCents(incomes),
    expenseCents: sumLedgerCents(expenses),
    netCents: sumLedgerCents(incomes) - sumLedgerCents(expenses),
    totalCount: rows.length,
    analysisType,
    analysisTotalCents: analysisTotal,
    analysisCount: analysisRows.length,
    categoryStats,
    peopleStats,
    monthlyTrend,
    maxPersonCents: peopleStats.reduce((max, item) => item.totalCents > max ? item.totalCents : max, 1n),
    maxMonthCents: monthlyTrend.reduce((max, item) => item.totalCents > max ? item.totalCents : max, 1n),
    personLabel: personId === 'all' ? '全部记账人' : (people.find((person) => person.id === personId)?.name || '全部记账人'),
  };
}
