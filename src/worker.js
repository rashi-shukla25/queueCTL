import { processNextJob, summary } from './queue.js';
import { loadWorkers, saveWorkers } from './storage.js';

const baseDir = process.cwd();
let stopping = false;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main() {
  const workers = loadWorkers(baseDir);
  const pid = process.pid;
  const existing = workers.some((entry) => entry.pid === pid);
  if (!existing) {
    workers.push({ pid, started_at: new Date().toISOString() });
    saveWorkers(baseDir, workers);
  }

  process.on('SIGTERM', () => {
    stopping = true;
  });

  while (!stopping) {
    await processNextJob(baseDir);
    await sleep(250);
  }

  const remaining = loadWorkers(baseDir).filter((entry) => entry.pid !== pid);
  saveWorkers(baseDir, remaining);
  process.exit(0);
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
