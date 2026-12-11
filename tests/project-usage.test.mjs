import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeProjectUsage } from '../src/domain/supabase/project-usage.mjs';

const valid = {
  database_bytes: 1024,
  workspace_table_bytes: 512,
  storage_bytes: 2048,
  storage_file_count: 3,
  measured_at: '2026-12-11T02:00:00.000Z',
};

test('project usage accepts non-negative safe integer metrics', () => {
  assert.deepEqual(normalizeProjectUsage(valid), valid);
});

test('project usage rejects missing, negative, fractional, unsafe and non-numeric metrics', () => {
  for (const [key, value] of Object.entries({
    database_bytes: -1,
    workspace_table_bytes: 1.5,
    storage_bytes: Number.MAX_SAFE_INTEGER + 1,
    storage_file_count: 'NaN',
  })) {
    assert.throws(() => normalizeProjectUsage({ ...valid, [key]: value }));
  }
  const { storage_bytes: _ignored, ...missing } = valid;
  assert.throws(() => normalizeProjectUsage(missing));
});

test('project usage rejects malformed payloads and invalid timestamps', () => {
  assert.throws(() => normalizeProjectUsage(null));
  assert.throws(() => normalizeProjectUsage([]));
  assert.throws(() => normalizeProjectUsage({ ...valid, measured_at: 'not-a-date' }));
});
