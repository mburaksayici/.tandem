---
name: testing-lean
description: How to test tandem code - small, behavioural tests with bun test. Use when adding parsers, state machines, query builders, validators or anything branchy.
---
# Testing, lean

- Runner: `bun test`. Test files sit next to the code: `foo.ts` → `foo.test.ts`.
- **What must have a test:** parsers (diff stat, git log, manifests, plugin JSON), state machines (session state), query builders (FTS), validators, layout maths (timeline lanes).
- **What doesn't need one:** trivial glue, pure markup, one-line passthroughs.
- Test **behaviour through the public function**, not private helpers.
- **Real over mocks:** use a temp dir (`fs.mkdtempSync`) and a real `git` instead of mocking them; use an in-memory sqlite (`new Database(":memory:")`).
- Mock only the network and the Claude Agent SDK.
- Each test reads as given/when/then in under ~15 lines. One edge case per test, named for it: `test("diff stat counts a binary file as 0/0")`.
- A bug fix starts with a failing test that reproduces it.
