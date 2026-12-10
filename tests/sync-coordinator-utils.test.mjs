import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getSyncRetryDelay,
  isNewerRemoteRevision,
  isRetryableSyncError,
  retryWithBackoff,
} from '../src/domain/workspace/sync-coordinator-utils.mjs';

test('retry delay grows exponentially, applies jitter, and respects the cap', () => {
  assert.equal(getSyncRetryDelay(0, 0, 100, 500), 80);
  assert.equal(getSyncRetryDelay(1, 0.5, 100, 500), 200);
  assert.equal(getSyncRetryDelay(2, 1, 100, 500), 480);
  assert.equal(getSyncRetryDelay(5, 0.5, 100, 500), 500);
  assert.equal(getSyncRetryDelay(100, 0.5, 100, 500), 500);
});

test('retryable errors are limited to transient transport and server failures', () => {
  assert.equal(isRetryableSyncError({ status: 429 }), true);
  assert.equal(isRetryableSyncError({ status: 503 }), true);
  assert.equal(isRetryableSyncError(Object.assign(new Error('connection reset'), { code: 'ECONNRESET' })), true);
  assert.equal(isRetryableSyncError(new TypeError('Failed to fetch')), true);
  assert.equal(isRetryableSyncError({ status: 409, message: 'revision conflict' }), false);
  assert.equal(isRetryableSyncError(new Error('invalid workspace schema')), false);
  assert.equal(isRetryableSyncError(new TypeError('Cannot read properties of undefined')), false);
});

test('retryWithBackoff retries transient failures and returns the acknowledged result', async () => {
  let calls = 0;
  const delays = [];
  const result = await retryWithBackoff(async () => {
    calls += 1;
    if (calls < 3) throw new TypeError('network unavailable');
    return { revision: 8 };
  }, {
    maxAttempts: 3,
    baseMs: 100,
    maxMs: 500,
    random: () => 0,
    sleep: async (delay) => { delays.push(delay); },
  });
  assert.deepEqual(result, { revision: 8 });
  assert.equal(calls, 3);
  assert.deepEqual(delays, [80, 160]);
});

test('retryWithBackoff never retries a revision conflict or exceeds the attempt limit', async () => {
  let calls = 0;
  await assert.rejects(() => retryWithBackoff(async () => {
    calls += 1;
    throw Object.assign(new Error('revision conflict'), { status: 409 });
  }, {
    maxAttempts: 5,
    sleep: async () => assert.fail('non-retryable conflicts must not sleep'),
  }), /revision conflict/);
  assert.equal(calls, 1);

  calls = 0;
  await assert.rejects(() => retryWithBackoff(async () => {
    calls += 1;
    throw new TypeError('network unavailable');
  }, {
    maxAttempts: 2,
    sleep: async () => {},
    random: () => 0.5,
  }), /network unavailable/);
  assert.equal(calls, 2);
});

test('remote revisions only advance when they are valid and strictly newer', () => {
  assert.equal(isNewerRemoteRevision(2, 1), true);
  assert.equal(isNewerRemoteRevision(1, 1), false);
  assert.equal(isNewerRemoteRevision(0, null), true);
  assert.equal(isNewerRemoteRevision(-1, 1), false);
  assert.equal(isNewerRemoteRevision('invalid', 1), false);
});
