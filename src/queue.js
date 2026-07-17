import { spawn } from 'node:child_process';
import { loadConfig, claimNextJob, updateJob, moveToDlq, listDlq, retryDlq, enqueueJob, listJobs, setConfig, initStorage, summary } from './storage.js';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function delaySeconds(attempts, base) {
  return Math.pow(base, attempts);
}

export async function runJobCommand(command, timeoutSeconds = 30) {
  return await new Promise((resolve) => {
    const child = spawn(command, {
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: true,
      windowsHide: true,
    });

    let stdout = '';
    let stderr = '';
    let finished = false;

    const finalize = (success, exitCode, finalStdout = stdout, finalStderr = stderr) => {
      if (finished) {
        return;
      }
      finished = true;
      resolve({
        success,
        exitCode,
        stdout: finalStdout,
        stderr: finalStderr,
      });
    };

    const timeoutHandle = setTimeout(() => {
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore
      }
      finalize(false, 124, stdout, `${stderr}Timed out after ${timeoutSeconds}s`);
    }, timeoutSeconds * 1000);

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });

    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });

    child.on('error', (error) => {
      clearTimeout(timeoutHandle);
      finalize(false, 1, stdout, `${stderr}${error.message}`);
    });

    child.on('close', (code) => {
      clearTimeout(timeoutHandle);
      finalize(code === 0, code ?? 1, stdout, stderr);
    });
  });
}

export async function enqueue(rawJob, baseDir = process.cwd()) {
  return await enqueueJob(baseDir, rawJob);
}

export async function processNextJob(baseDir = process.cwd()) {
  const job = await claimNextJob(baseDir);
  if (!job) {
    return { processed: false };
  }

  const config = loadConfig(baseDir);
  const result = await runJobCommand(job.command, Number(job.timeout ?? 30));

  if (result.success) {
    await updateJob(baseDir, {
      id: job.id,
      state: 'completed',
      attempts: job.attempts + 1,
      updated_at: new Date().toISOString(),
      stdout: result.stdout,
      stderr: result.stderr,
      run_at: null,
    });
    return { processed: true, jobId: job.id, status: 'completed' };
  }

  const attempts = job.attempts + 1;
  const shouldRetry = attempts <= Number(job.max_retries ?? config.max_retries);

  if (shouldRetry) {
    const retryDelay = delaySeconds(attempts, Number(config.backoff_base ?? 2));
    await updateJob(baseDir, {
      id: job.id,
      state: 'failed',
      attempts,
      updated_at: new Date().toISOString(),
      run_at: new Date(Date.now() + retryDelay * 1000).toISOString(),
      stdout: result.stdout,
      stderr: result.stderr,
    });
    return { processed: true, jobId: job.id, status: 'failed', retryIn: retryDelay };
  }

  await moveToDlq(baseDir, {
    ...job,
    attempts,
    state: 'dead',
    stdout: result.stdout,
    stderr: result.stderr,
  });

  return { processed: true, jobId: job.id, status: 'dead' };
}

export { listDlq, retryDlq, listJobs, setConfig, initStorage, summary };
