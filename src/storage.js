import fs from 'node:fs';
import path from 'node:path';

const DEFAULT_CONFIG = {
  max_retries: 3,
  backoff_base: 2,
};

function getBaseDir(baseDir = process.cwd()) {
  return path.join(baseDir, '.queuectl');
}

function ensureStorage(baseDir = process.cwd()) {
  const queueDir = getBaseDir(baseDir);
  fs.mkdirSync(queueDir, { recursive: true });
  if (!fs.existsSync(path.join(queueDir, 'jobs.json'))) {
    fs.writeFileSync(path.join(queueDir, 'jobs.json'), '[]');
  }
  if (!fs.existsSync(path.join(queueDir, 'dlq.json'))) {
    fs.writeFileSync(path.join(queueDir, 'dlq.json'), '[]');
  }
  if (!fs.existsSync(path.join(queueDir, 'config.json'))) {
    fs.writeFileSync(path.join(queueDir, 'config.json'), JSON.stringify(DEFAULT_CONFIG, null, 2));
  }
  if (!fs.existsSync(path.join(queueDir, 'workers.json'))) {
    fs.writeFileSync(path.join(queueDir, 'workers.json'), JSON.stringify({ workers: [] }, null, 2));
  }
  return queueDir;
}

function readJson(filePath, fallback) {
  if (!fs.existsSync(filePath)) {
    return fallback;
  }
  const raw = fs.readFileSync(filePath, 'utf8');
  if (!raw.trim()) {
    return fallback;
  }
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(filePath, value) {
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2));
  fs.renameSync(tmp, filePath);
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function withLock(baseDir, fn) {
  const queueDir = ensureStorage(baseDir);
  const lockPath = path.join(queueDir, '.lock');
  const deadline = Date.now() + 3000;

  while (Date.now() < deadline) {
    try {
      fs.closeSync(fs.openSync(lockPath, 'wx'));
      try {
        return await fn(queueDir);
      } finally {
        fs.unlinkSync(lockPath);
      }
    } catch (error) {
      if (error.code !== 'EEXIST') {
        throw error;
      }
      await wait(50);
    }
  }

  throw new Error('Could not acquire storage lock');
}

function nowIso() {
  return new Date().toISOString();
}

function normalizeJob(job, config) {
  return {
    id: job.id,
    command: job.command,
    state: job.state ?? 'pending',
    attempts: Number(job.attempts ?? 0),
    max_retries: Number(job.max_retries ?? config.max_retries),
    priority: Number(job.priority ?? 0),
    timeout: Number(job.timeout ?? 30),
    created_at: job.created_at ?? nowIso(),
    updated_at: job.updated_at ?? nowIso(),
    run_at: job.run_at ?? null,
  };
}

export function initStorage(baseDir = process.cwd()) {
  return ensureStorage(baseDir);
}

export function loadConfig(baseDir = process.cwd()) {
  const queueDir = ensureStorage(baseDir);
  const config = readJson(path.join(queueDir, 'config.json'), DEFAULT_CONFIG);
  return {
    ...DEFAULT_CONFIG,
    ...config,
  };
}

export function setConfig(baseDir = process.cwd(), key, value) {
  return withLock(baseDir, async (queueDir) => {
    const current = loadConfig(queueDir);
    const next = { ...current };
    if (key === 'max-retries') {
      next.max_retries = Number(value);
    } else if (key === 'backoff-base') {
      next.backoff_base = Number(value);
    } else {
      throw new Error(`Unsupported config key: ${key}`);
    }
    writeJsonAtomic(path.join(queueDir, 'config.json'), next);
    return next;
  });
}

export function listJobs(baseDir = process.cwd(), state = null) {
  const queueDir = ensureStorage(baseDir);
  const jobs = readJson(path.join(queueDir, 'jobs.json'), []);
  if (!state) {
    return jobs;
  }
  return jobs.filter((job) => job.state === state);
}

export function enqueueJob(baseDir = process.cwd(), rawJob) {
  return withLock(baseDir, async (queueDir) => {
    const config = loadConfig(queueDir);
    const jobsPath = path.join(queueDir, 'jobs.json');
    const jobs = readJson(jobsPath, []);
    const job = normalizeJob(rawJob, config);

    if (!job.id || !job.command) {
      throw new Error('Job requires id and command fields');
    }

    const nextJob = {
      ...job,
      state: 'pending',
      attempts: 0,
      max_retries: Number(job.max_retries ?? config.max_retries),
      priority: Number(job.priority ?? 0),
      timeout: Number(job.timeout ?? 30),
      created_at: nowIso(),
      updated_at: nowIso(),
      run_at: job.run_at ?? null,
    };

    jobs.push(nextJob);
    writeJsonAtomic(jobsPath, jobs);
    return nextJob;
  });
}

export function claimNextJob(baseDir = process.cwd()) {
  return withLock(baseDir, async (queueDir) => {
    const jobsPath = path.join(queueDir, 'jobs.json');
    const jobs = readJson(jobsPath, []);
    const now = Date.now();
    const candidate = jobs
      .filter((job) => {
        const runAtMs = job.run_at ? new Date(job.run_at).getTime() : 0;
        return (job.state === 'pending' || job.state === 'failed') && (!job.run_at || runAtMs <= now);
      })
      .sort((a, b) => {
        const priorityGap = Number(b.priority ?? 0) - Number(a.priority ?? 0);
        if (priorityGap !== 0) {
          return priorityGap;
        }
        return new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
      })[0];

    if (!candidate) {
      return null;
    }

    candidate.state = 'processing';
    candidate.updated_at = nowIso();
    writeJsonAtomic(jobsPath, jobs);
    return candidate;
  });
}

export function updateJob(baseDir = process.cwd(), job) {
  return withLock(baseDir, async (queueDir) => {
    const jobsPath = path.join(queueDir, 'jobs.json');
    const jobs = readJson(jobsPath, []);
    const index = jobs.findIndex((entry) => entry.id === job.id);
    if (index === -1) {
      return null;
    }
    jobs[index] = { ...jobs[index], ...job, updated_at: nowIso() };
    writeJsonAtomic(jobsPath, jobs);
    return jobs[index];
  });
}

export function listDlq(baseDir = process.cwd()) {
  const queueDir = ensureStorage(baseDir);
  return readJson(path.join(queueDir, 'dlq.json'), []);
}

export function moveToDlq(baseDir = process.cwd(), job) {
  return withLock(baseDir, async (queueDir) => {
    const dlqPath = path.join(queueDir, 'dlq.json');
    const jobsPath = path.join(queueDir, 'jobs.json');
    const dlq = readJson(dlqPath, []);
    const jobs = readJson(jobsPath, []);
    const next = {
      ...job,
      state: 'dead',
      dead_at: nowIso(),
    };
    dlq.push(next);
    const remaining = jobs.filter((item) => item.id !== job.id);
    writeJsonAtomic(dlqPath, dlq);
    writeJsonAtomic(jobsPath, remaining);
    return next;
  });
}

export function retryDlq(baseDir = process.cwd(), jobId) {
  return withLock(baseDir, async (queueDir) => {
    const dlqPath = path.join(queueDir, 'dlq.json');
    const jobsPath = path.join(queueDir, 'jobs.json');
    const dlq = readJson(dlqPath, []);
    const jobs = readJson(jobsPath, []);
    const match = dlq.find((item) => item.id === jobId);
    if (!match) {
      return null;
    }
    const restored = {
      ...match,
      state: 'pending',
      attempts: 0,
      updated_at: nowIso(),
      run_at: null,
    };
    jobs.push(restored);
    const remainingDlq = dlq.filter((item) => item.id !== jobId);
    writeJsonAtomic(dlqPath, remainingDlq);
    writeJsonAtomic(jobsPath, jobs);
    return restored;
  });
}

export function saveWorkers(baseDir = process.cwd(), workers) {
  const queueDir = ensureStorage(baseDir);
  writeJsonAtomic(path.join(queueDir, 'workers.json'), { workers });
}

export function loadWorkers(baseDir = process.cwd()) {
  const queueDir = ensureStorage(baseDir);
  return readJson(path.join(queueDir, 'workers.json'), { workers: [] }).workers;
}

export function summary(baseDir = process.cwd()) {
  const queueDir = ensureStorage(baseDir);
  const jobs = readJson(path.join(queueDir, 'jobs.json'), []);
  const dlq = readJson(path.join(queueDir, 'dlq.json'), []);
  const counts = {
    pending: 0,
    processing: 0,
    completed: 0,
    failed: 0,
    dead: 0,
  };
  for (const job of jobs) {
    counts[job.state] = (counts[job.state] ?? 0) + 1;
  }

  return {
    jobs: counts,
    dlq_count: dlq.length,
    total_jobs: jobs.length + dlq.length,
    retry_waiting: jobs.filter((job) => job.state === 'failed' && job.run_at).length,
    workers: loadWorkers(baseDir),
    config: loadConfig(baseDir),
  };
}
