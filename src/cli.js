#!/usr/bin/env node
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { enqueue, listDlq, retryDlq, listJobs, setConfig, initStorage, summary } from './queue.js';
import { loadWorkers, saveWorkers, loadConfig } from './storage.js';

function printHelp() {
  console.log(`queuectl

Commands:
  queuectl enqueue '{"id":"job1","command":"echo hello"}'
  queuectl worker start --count 3
  queuectl worker stop
  queuectl status
  queuectl list --state pending
  queuectl dlq list
  queuectl dlq retry <job-id>
  queuectl config set max-retries 3
  queuectl config set backoff-base 2
  queuectl help
`);
}

function parseArgs(argv) {
  const result = { args: [] };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token.startsWith('--')) {
      result[token.slice(2)] = argv[index + 1];
      index += 1;
    } else {
      result.args.push(token);
    }
  }
  return result;
}

function toJsonInput(raw) {
  const input = String(raw ?? '').trim();
  if (!input) {
    throw new Error('Invalid JSON payload. Please provide valid JSON string.');
  }

  try {
    return JSON.parse(input);
  } catch {
    const cleaned = input
      .replace(/^\{/, '')
      .replace(/\}$/, '')
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean)
      .reduce((acc, part) => {
        const match = part.match(/^([A-Za-z0-9_-]+)\s*:\s*(.+)$/);
        if (!match) {
          return acc;
        }
        const [, key, value] = match;
        const normalizedValue = value.replace(/^['"]|['"]$/g, '');
        acc[key] = normalizedValue;
        return acc;
      }, {});

    if (!Object.keys(cleaned).length) {
      throw new Error('Invalid JSON payload. Please provide valid JSON string.');
    }

    return cleaned;
  }
}

function buildEnqueuePayload(args) {
  const directPayload = args.args[0] ?? '';
  const payloadFromJson = toJsonInput(directPayload);

  if (payloadFromJson.id || payloadFromJson.command) {
    return payloadFromJson;
  }

  const positionalId = args.args[0] ?? args.id;
  const positionalCommand = args.args[1] ?? args.command;

  if (!positionalId || !positionalCommand) {
    throw new Error('Use enqueue with JSON payload or positional id/command values.');
  }

  return {
    id: positionalId,
    command: positionalCommand,
    priority: Number(args.priority ?? 0),
    timeout: Number(args.timeout ?? 30),
    run_at: args.run_at ?? null,
  };
}

function startWorkers(count) {
  const baseDir = process.cwd();
  const storageDir = initStorage(baseDir);
  const workersFile = path.join(storageDir, 'workers.json');
  const workers = JSON.parse(fs.readFileSync(workersFile, 'utf8')).workers ?? [];

  for (let i = 0; i < count; i += 1) {
    const child = spawn(process.execPath, [path.join(baseDir, 'src', 'worker.js')], {
      cwd: baseDir,
      detached: true,
      stdio: 'ignore',
    });
    workers.push({ pid: child.pid, started_at: new Date().toISOString() });
  }

  saveWorkers(baseDir, workers);
  console.log(`Started ${count} worker(s)`);
}

function stopWorkers() {
  const baseDir = process.cwd();
  const workers = loadWorkers(baseDir);
  for (const worker of workers) {
    try {
      process.kill(worker.pid, 'SIGTERM');
    } catch {
      // ignore
    }
  }
  saveWorkers(baseDir, []);
  console.log('Stopped workers');
}

async function main() {
  const [, , command, ...rest] = process.argv;
  const args = parseArgs(rest);

  if (!command || command === 'help' || command === '--help') {
    printHelp();
    return;
  }

  if (command === 'enqueue') {
    const payload = buildEnqueuePayload(args);
    const job = await enqueue(payload, process.cwd());
    console.log(`Enqueued job ${job.id}`);
    return;
  }

  if (command === 'worker') {
    const sub = args.args[0];
    if (sub === 'start') {
      const count = Number(args.count ?? 1);
      startWorkers(Number.isFinite(count) ? Math.max(1, count) : 1);
      return;
    }
    if (sub === 'stop') {
      stopWorkers();
      return;
    }
    printHelp();
    return;
  }

  if (command === 'status') {
    const result = summary(process.cwd());
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  if (command === 'list') {
    const state = args.state ?? args.args[0] ?? null;
    const jobs = listJobs(process.cwd(), state);
    console.log(JSON.stringify(jobs, null, 2));
    return;
  }

  if (command === 'dlq') {
    const sub = args.args[0];
    if (sub === 'list') {
      console.log(JSON.stringify(listDlq(process.cwd()), null, 2));
      return;
    }
    if (sub === 'retry' || sub?.startsWith('retry')) {
      const jobId = sub === 'retry' ? args.args[1] : sub.slice('retry'.length);
      const restored = await retryDlq(process.cwd(), jobId);
      if (!restored) {
        console.error(`Job ${jobId} not found in DLQ`);
        process.exit(1);
      }
      console.log(`Retried job ${jobId}`);
      return;
    }
    printHelp();
    return;
  }

  if (command === 'config') {
    const sub = args.args[0];
    if (sub === 'set') {
      const key = args.args[1];
      const value = args.args[2];
      const next = await setConfig(process.cwd(), key, value);
      console.log(JSON.stringify(next, null, 2));
      return;
    }
    if (sub === 'get') {
      console.log(JSON.stringify(loadConfig(process.cwd()), null, 2));
      return;
    }
    printHelp();
    return;
  }

  printHelp();
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
