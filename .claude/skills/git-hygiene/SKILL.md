---
name: git-hygiene
description: Commit rules for tandem. Use when committing or finishing a task in a worktree.
---
# Git hygiene

- Commit in small steps, one per logical change. Conventional messages: `feat(canvas): expand card into chat`, `fix(snapshot): ignore node_modules`, `test(history): fts query builder`.
- Only touch the directories your task owns, plus `package.json` deps if unavoidable (say so in the report).
- **Before the final commit:** `bun test` and `bunx tsc --noEmit` pass.
- Never commit secrets, `node_modules`, build outputs or `refs/`.
- Don't rewrite shared history. No force pushes.
- **After every push to `main`:** follow `why-log` and write the why note.
