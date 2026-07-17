import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { enqueue, processNextJob, listJobs, listDlq, summary } from '../src/queue.js';
import { initStorage, setConfig } from '../src/storage.js';

const baseTemp = fs.mkdtempSync(path.join(os.tmpdir(), 'queuectl-'));

function createWorkDir() {
  const tempRoot = fs.mkdtempSync(path.join(baseTemp, 'run-'));
  process.chdir(baseTemp);
  fs.rmSync(tempRoot, { recursive: true, force: true });
  fs.mkdirSync(tempRoot, { recursive: true });
  process.chdir(tempRoot);
  initStorage(tempRoot);
  return tempRoot;
}

test('successful job completes and persists', async () => {
  const tempRoot = createWorkDir();
  await enqueue({ id: 'job-success', command: 'node -e "console.log(\'ok\')"' }, tempRoot);
  const result = await processNextJob(tempRoot);
  assert.equal(result.status, 'completed');
  const jobs = listJobs(tempRoot);
  assert.equal(jobs[0].state, 'completed');
});

test('failed job retries and moves to DLQ after max retries', async () => {
  const tempRoot = createWorkDir();
  await setConfig(tempRoot, 'max-retries', 1);
  await setConfig(tempRoot, 'backoff-base', 2);
  await enqueue({ id: 'job-fail', command: 'node -e process.exit(1)', max_retries: 1 }, tempRoot);

  let result = await processNextJob(tempRoot);
  assert.equal(result.status, 'failed');

  await new Promise((resolve) => setTimeout(resolve, 2100));
  result = await processNextJob(tempRoot);
  assert.equal(result.status, 'dead');

  const dlq = listDlq(tempRoot);
  assert.equal(dlq.length, 1);
  assert.equal(dlq[0].id, 'job-fail');
});

test('persisted data survives across restart', async () => {
  const tempRoot = createWorkDir();
  await enqueue({ id: 'job-persist', command: 'node -e "console.log(\'persist\')"' }, tempRoot);
  const snapshot = summary(tempRoot);
  assert.equal(snapshot.config.max_retries, 3);
  const jobsAfter = listJobs(tempRoot);
  assert.equal(jobsAfter.length, 1);
});

test('delayed jobs wait for run_at before execution', async () => {
  const tempRoot = createWorkDir();
  const delayedAt = new Date(Date.now() + 800).toISOString();
  await enqueue({ id: 'job-delayed', command: 'node -e "console.log(\'later\')"', run_at: delayedAt }, tempRoot);

  const immediate = await processNextJob(tempRoot);
  assert.equal(immediate.processed, false);

  await new Promise((resolve) => setTimeout(resolve, 900));
  const afterDelay = await processNextJob(tempRoot);
  assert.equal(afterDelay.status, 'completed');
});

test('timeout causes command failure handling', async () => {
  const tempRoot = createWorkDir();
  await enqueue({ id: 'job-timeout', command: 'node -e "setTimeout(() => process.exit(0), 2000)"', timeout: 1 }, tempRoot);

  const result = await processNextJob(tempRoot);
  assert.equal(result.status, 'failed');
});
