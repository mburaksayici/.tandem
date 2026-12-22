---
name: swe-principles
description: Core software-engineering rules for tandem modules - boundaries, errors, naming, state. Use when designing or reviewing any module.
---
# SWE principles

- **One module, one job.** `src/server/<area>/` owns its area; it exposes a small API through `index.ts`. Other areas import only that.
- **Contracts live in `src/shared/`.** Types and API routes are defined there once. Don't redefine shapes locally.
- **Pure core, side effects at the edges.** Parsers, state machines, query builders and layout maths are pure functions in their own files. I/O (sqlite, git, fs, network, spawn) wraps them.
- **Validate at trust boundaries** with zod: HTTP bodies, WebSocket messages, agent JSON output, GitHub responses, files read from disk. Trust nothing past the boundary less, nothing inside more.
- **Fail loudly.** Throw or return an error the UI shows. Never `catch {}`. Log with context (`[snapshot] commit failed for <path>: <err>`).
- **Never destroy user data.** User folders are never written by tandem itself (only by the agent). tandem's own state lives in `~/.tandem/`.
- **No hidden global state.** Pass dependencies in (`createX({ db })`). Module-level singletons only for the db handle and the server.
- **Name by intent:** `needsYouCount`, not `cnt2`. Functions are verbs, data is nouns.
- **Async correctness:** every spawned process has an exit handler; every interval has a stop; every WebSocket listener is removed on unmount.
- **Small files.** Over ~300 lines usually means two jobs.
