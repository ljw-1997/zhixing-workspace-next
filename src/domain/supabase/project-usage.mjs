const METRIC_KEYS = [
  'database_bytes',
  'workspace_table_bytes',
  'storage_bytes',
  'storage_file_count',
];

export function normalizeProjectUsage(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('容量监控函数返回的数据格式不正确。');
  }

  const normalized = {};
  for (const key of METRIC_KEYS) {
    const metric = Number(value[key]);
    if (!Number.isSafeInteger(metric) || metric < 0) {
      throw new Error('容量监控字段 ' + key + ' 不是有效的非负安全整数。');
    }
    normalized[key] = metric;
  }

  const measuredAt = typeof value.measured_at === 'string' ? value.measured_at : '';
  if (measuredAt && !Number.isFinite(Date.parse(measuredAt))) {
    throw new Error('容量监控返回的测量时间无效。');
  }

  return { ...normalized, measured_at: measuredAt };
}
