function localDateAt(year, monthIndex, day) {
  // setFullYear avoids Date's special 1900 offset for constructor years 0..99.
  const value = new Date(0);
  value.setFullYear(year, monthIndex, day);
  value.setHours(0, 0, 0, 0);
  return value;
}

function utcDateAt(year, monthIndex, day) {
  const value = new Date(0);
  value.setUTCFullYear(year, monthIndex, day);
  value.setUTCHours(0, 0, 0, 0);
  return value;
}

function formatMonth(year, month) {
  if (!Number.isInteger(year) || year < 0 || year > 9999 || !Number.isInteger(month) || month < 1 || month > 12) {
    throw new RangeError('month navigation would leave the supported YYYY-MM range');
  }
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`;
}

export function isValidIsoDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  // Validate in UTC to match the V21.2.10 schema and avoid local DST/time-zone gaps.
  const parsed = utcDateAt(year, month - 1, day);
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day;
}

export function currentLocalDate(now = new Date()) {
  return `${String(now.getFullYear()).padStart(4, '0')}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

export function toLocalDate(dateValue) {
  if (!isValidIsoDate(dateValue)) return null;
  const [year, month, day] = dateValue.split('-').map(Number);
  return localDateAt(year, month - 1, day);
}

export function toMonthKey(dateValue) {
  return isValidIsoDate(dateValue) ? dateValue.slice(0, 7) : currentLocalDate().slice(0, 7);
}

export function shiftMonth(monthKey, amount) {
  if (!/^\d{4}-\d{2}$/.test(String(monthKey))) throw new TypeError('monthKey must use YYYY-MM format');
  if (!Number.isInteger(amount)) throw new TypeError('month shift must be an integer');
  const [year, month] = monthKey.split('-').map(Number);
  if (month < 1 || month > 12) throw new RangeError('monthKey contains an invalid month');
  const shifted = utcDateAt(year, month - 1 + amount, 1);
  return formatMonth(shifted.getUTCFullYear(), shifted.getUTCMonth() + 1);
}

/** A Monday-first calendar grid containing only the rows needed for this month. */
export function buildMonthCalendar(monthKey) {
  if (!/^\d{4}-\d{2}$/.test(String(monthKey))) throw new TypeError('monthKey must use YYYY-MM format');
  const [year, month] = monthKey.split('-').map(Number);
  if (month < 1 || month > 12) throw new RangeError('monthKey contains an invalid month');
  const firstWeekday = (utcDateAt(year, month - 1, 1).getUTCDay() + 6) % 7;
  const daysInMonth = utcDateAt(year, month, 0).getUTCDate();
  const cellCount = Math.ceil((firstWeekday + daysInMonth) / 7) * 7;
  return Array.from({ length: cellCount }, (_, index) => {
    const day = index - firstWeekday + 1;
    if (day < 1 || day > daysInMonth) return null;
    return `${monthKey}-${String(day).padStart(2, '0')}`;
  });
}

export function summarizeRecords(records, monthKey, selectedDate, domainFilter = '全部') {
  const all = Array.isArray(records) ? records : [];
  const filtered = all.filter((record) => domainFilter === '全部' || (record.domain || '学习') === domainFilter);
  const month = filtered.filter((record) => String(record.date || '').slice(0, 7) === monthKey);
  const day = filtered.filter((record) => record.date === selectedDate);
  const minutes = (items) => items.reduce((total, record) => total + (Number(record.minutes) || 0), 0);
  return {
    totalCount: filtered.length,
    totalMinutes: minutes(filtered),
    monthCount: month.length,
    monthMinutes: minutes(month),
    dayCount: day.length,
    dayMinutes: minutes(day),
  };
}

export function sortRecords(records) {
  return [...(Array.isArray(records) ? records : [])].sort((a, b) =>
    String(b.date || '').localeCompare(String(a.date || '')) ||
    String(b.createdAt || '').localeCompare(String(a.createdAt || '')),
  );
}


export function normalizeRecordInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TypeError('记录内容无效。');
  const title = String(input.title || '').trim();
  if (!title) throw new Error('请填写记录标题。');
  if (title.length > 120) throw new Error('记录标题不能超过 120 个字符。');
  const date = String(input.date || '');
  if (!isValidIsoDate(date)) throw new Error('请选择有效的记录日期。');
  const rawMinutes = input.minutes === '' || input.minutes === null || input.minutes === undefined ? 0 : Number(input.minutes);
  if (!Number.isInteger(rawMinutes) || rawMinutes < 0 || rawMinutes > 1440) {
    throw new Error('用时必须是 0 到 1440 之间的整数分钟。');
  }
  const allowedDomains = ['工作', '学习', '生活'];
  const domain = allowedDomains.includes(input.domain) ? input.domain : '学习';
  const category = String(input.category || '').trim();
  if (category.length > 60) throw new Error('分类 / 标签不能超过 60 个字符。');
  const content = String(input.content || '');
  const next = String(input.next || '');
  if (content.length > 1_000_000 || next.length > 1_000_000) throw new Error('记录正文过长，请控制在 1,000,000 个字符以内。');
  return { title, date, minutes: rawMinutes, domain, category, content, next };
}
