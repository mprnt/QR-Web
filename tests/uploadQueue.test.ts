import { test } from 'node:test';
import assert from 'node:assert/strict';
import { APIError } from '../lib/api/http.ts';
import {
  bytesPerSecond,
  isRetryable,
  retryDelayMs,
  runPool,
  secondsLeft,
  withRetries,
} from '../lib/uploadQueue.ts';

test('network drops and server errors are retried; rejected files are not', () => {
  assert.equal(isRetryable(new APIError('Could not reach', 0)), true);
  assert.equal(isRetryable(new APIError('try again', 503)), true);
  assert.equal(isRetryable(new APIError('bad file', 422, 'UNREADABLE')), false);
  assert.equal(isRetryable(new APIError('too many', 400)), false);
});

test('retry waits 1 second, then 3 seconds', () => {
  assert.equal(retryDelayMs(1), 1000);
  assert.equal(retryDelayMs(2), 3000);
});

test('secondsLeft estimates from the average speed, and stays silent at first', () => {
  assert.equal(secondsLeft(0, 1000, 5000), null);
  assert.equal(secondsLeft(500, 1000, 1000), null);
  // 1 MB in 2 s is 0.5 MB/s, so 3 MB left is 6 s.
  assert.equal(secondsLeft(1_000_000, 4_000_000, 2000), 6);
  assert.equal(secondsLeft(1000, 1000, 5000), 0);
});

test('bytesPerSecond is null until a second has passed', () => {
  assert.equal(bytesPerSecond(100, 500), null);
  assert.equal(bytesPerSecond(2000, 2000), 1000);
});

test('runPool never runs more than the limit at once, and keeps order', async () => {
  let running = 0;
  let peak = 0;
  const out = await runPool([1, 2, 3, 4, 5], 2, async (n) => {
    running += 1;
    peak = Math.max(peak, running);
    await new Promise((r) => setTimeout(r, 5));
    running -= 1;
    return n * 10;
  });
  assert.equal(peak, 2);
  assert.deepEqual(out, [10, 20, 30, 40, 50]);
});

test('withRetries retries a dropped request and then succeeds', async () => {
  const retried: number[] = [];
  let calls = 0;
  const value = await withRetries(
    async () => {
      calls += 1;
      if (calls < 2) throw new APIError('Could not reach', 0);
      return 'ok';
    },
    (next) => retried.push(next),
    async () => {}
  );
  assert.equal(value, 'ok');
  assert.equal(calls, 2);
  assert.deepEqual(retried, [2]);
});

test('withRetries gives up after three attempts, and does not retry a rejected file', async () => {
  let calls = 0;
  await assert.rejects(
    withRetries(async () => { calls += 1; throw new APIError('down', 503); }, () => {}, async () => {}),
    /down/
  );
  assert.equal(calls, 3);

  calls = 0;
  await assert.rejects(
    withRetries(async () => { calls += 1; throw new APIError('bad', 422); }, () => {}, async () => {}),
    /bad/
  );
  assert.equal(calls, 1);
});
