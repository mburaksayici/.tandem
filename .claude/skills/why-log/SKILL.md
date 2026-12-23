---
name: why-log
description: After every push to main, write a short "why" note for each pushed change into ~/Desktop/AIDEMarketing/why/. Use whenever you push to main, the user says push, ship it to main, merge to main, or asks why a feature or fix was added.
---
# Why log

Git keeps the *what*. This keeps the *why*, so months later we know why a feature, fix or change exists.

## When
Every push to `main`, right after `git push` succeeds. Never write a note for a push that failed.

## Steps
1. **Before pushing**, list what is going out:
   ```bash
   git fetch -q origin && git log --reverse --format='%h %s' origin/main..HEAD
   ```
   Empty: nothing to log.
2. Push. If it fails, stop.
3. Skip any sha already logged: `grep -rl <sha> ~/Desktop/AIDEMarketing/why/`.
4. Write **one file per push**: `~/Desktop/AIDEMarketing/why/YYYY-MM-DD-<short-sha-of-HEAD>-<slug>.md` (slug: 2-4 words from the main change).
5. Tell the user the file path in one line.

## Format
```markdown
# <one-line title of the push>

Date: YYYY-MM-DD · Commits: <sha>..<sha>

## <sha> <commit subject>
- **Why:** the problem or request that caused it. Quote the user's words when they gave the reason.
- **What changed:** one or two lines, user-visible behaviour first.
- **Trade-off / left out:** what we chose not to do, and any known limit (`shortcut:` comments).
```
Repeat the `##` block per commit. Trivial commits (version bump, typo) go in one closing line: `Also: <sha> chore: v0.1.4`.

## Rules
- The why comes from this conversation and the commit; if you don't know it, write `Why: unknown` and ask the user once. Never invent a reason.
- Plain English, short. No code dumps; link files as `src/...:line` if needed.
- Never in this repo (docs rule). Never name other IDEs or products, even there, unless the user did.
