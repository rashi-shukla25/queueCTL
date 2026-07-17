# QueueCTL Design Notes

## Overview

`queuectl` is a lightweight CLI background job queue built in Node.js. It persists all queue state in JSON files under `.queuectl/` and executes jobs using worker processes.

## Components

- CLI layer: command parsing and user-facing actions
- Storage layer: JSON file locking, config, DLQ, and worker metadata
- Queue engine: command execution and retry/backoff decisions
- Worker layer: long-running process that repeatedly claims jobs

## Lifecycle

1. A job is enqueued with `pending` state.
2. A worker claims the next eligible job and marks it `processing`.
3. The command is executed via the shell.
4. On success, the job becomes `completed`.
5. On failure, the job becomes `failed` and is scheduled for a later retry using exponential backoff.
6. After exhausting retries, the job goes to the DLQ and is marked `dead`.

## Persistence Strategy

Storage is intentionally simple and file-based. This keeps setup minimal and makes the application portable.

## Trade-offs

- JSON persistence is easy to understand and inspect.
- It is suitable for a lightweight assignment but is not as scalable as SQLite or Redis.
- Workers are best-effort and graceful shutdown is handled by stopping after the current task.
