# queuectl

`queuectl` is a lightweight Node.js CLI background job queue system with:

- persistent JSON-backed storage
- multiple worker processes
- automatic retry with exponential backoff
- a Dead Letter Queue (DLQ)
- configuration management through the CLI
- optional bonus support for timeout handling, priorities, delayed scheduling via `run_at`, and job metrics

## Project Status

This repository is structured to satisfy the assignment requirements for a minimal production-grade queue system and is ready for review with the following deliverables:

- working CLI application
- persistent job storage
- multiple worker support
- retry/backoff and DLQ flow
- configuration management
- README documentation
- validation tests
- optional bonus support for timeout, delayed jobs, priority, and metrics

## Features

- Enqueue jobs with a JSON payload
- Start one or more workers in background processes
- Gracefully stop workers
- List jobs by state
- Persist jobs and configuration across restarts
- Retry jobs from the DLQ
- Track configuration for `max-retries` and `backoff-base`

## Setup

1. Ensure Node.js 18+ is installed.
2. From the project root run:

```bash
npm install
```

3. Link the executable so the `queuectl` command is available globally on the machine:

```bash
npm link
```

4. Verify the CLI is available:

```bash
queuectl help
```

You can also invoke it directly from the repo with:

```bash
node ./src/cli.js help
```

## Usage Examples

### Enqueue a job

```bash
queuectl enqueue '{id:job1,command:echo hello}'
```

Alternatively, with strict JSON:

```bash
queuectl enqueue '{"id":"job1","command":"echo hello"}'
```

### Start workers

```bash
queuectl worker start --count 3
```

### Check status

```bash
queuectl status
```

### List pending jobs

```bash
queuectl list --state pending
```

### View DLQ

```bash
queuectl dlq list
```

### Retry a DLQ job

```bash
queuectl dlq retry job1
```

The command also accepts the compact form shown in the assignment text:

```bash
queuectl dlq retryjob1
```

### Update config

```bash
queuectl config set max-retries 3
queuectl config set backoff-base 2
```

## Architecture Overview

The implementation is split into a few focused modules:

- `src/cli.js`: command-line interface and command dispatch
- `src/storage.js`: file-based persistence, locking, configuration, DLQ helpers
- `src/queue.js`: job execution, retry decision logic, and command orchestration
- `src/worker.js`: worker process loop

### Job lifecycle

A job starts as `pending`, is moved to `processing` when claimed by a worker, and then transitions to:

- `completed` on success
- `failed` when a command returns non-zero and a retry delay is scheduled
- `dead` in the DLQ after all retries are exhausted

### Persistence

Jobs, DLQ entries, worker metadata, and configuration are stored under `.queuectl/` in the working directory using JSON files.

## Assumptions and Trade-offs

- The implementation uses a JSON file store for simplicity and reproducibility.
- Worker processes are intentionally lightweight and independent.
- Graceful shutdown is best-effort: workers finish the current job and then exit.
- The queue is single-host and single-process per working directory.

## Testing Instructions

Run the built-in Node.js test suite:

```bash
npm test
```

A representative test script covers:

- successful execution of a job
- failed job retry and DLQ transition
- persistence across a new working directory load

## Submission Notes

For final submission, complete the following external steps after pushing the repository:

1. Push the code to a public GitHub repository and replace the placeholder below with the repository URL:
   - GitHub Repository: https://github.com/rashi-shukla25/queueCTL.git
2. Add a short demo video or terminal recording link in this README by replacing the placeholder below with your actual Drive link:
   - Demo Recording: <https://drive.google.com/file/d/1UYeTeSoGVdFtmxFs3IAA6TapchF9P596/view?usp=drive_link>/view?usp=sharing
3. Keep the repository clean and ready for review.

## Notes

This project is intentionally minimal and production-friendly without introducing external dependencies.
