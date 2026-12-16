# Spike: driving Claude Code through `@anthropic-ai/claude-agent-sdk`

Answers how `src/server/agent/` should use the SDK. Every claim below was observed live on SDK
0.3.348 (it runs its own bundled CLI, 2.1.348) with `model: "haiku"` (resolves to `claude-haiku-5-5`).
All runs together cost about $0.04. Raw messages are in `samples/` (home path redacted). Samples 1, 2, 4 and 6 moved to `src/server/agent/fixtures/` with `map.ts`.

| Script | Question | Sample |
|---|---|---|
| `1-folders-permissions.ts` | Q1 multi-folder, Q2 permissions | `samples/1-folders-permissions.json` |
| `2-streaming.ts` | Q3 turn end, Q4a streaming input + interrupt, Q5 partials | `samples/2-streaming.json` |
| `3-resume.ts` | Q4b one process per turn + `resume`, kill -9, transcript path | `samples/3-resume.json` |
| `4-settings.ts` | Q6 settingSources, plugins, skills, CLAUDE.md, init | `samples/4-settings.json` |
| `5-title.ts` | Q8 title + summary side query | `samples/5-title.json` |
| `6-pending.ts` | Q2: AskUserQuestion, Stop while a permission is pending | `samples/6-pending.json` |
| `map.ts`, `map.test.ts` | Q7 `toAideMessages` | moved to `src/server/agent/` |

Run any script with `bun spikes/agent/<file>`. **Auth:** no API key is needed. The SDK uses the machine's
Claude Code login (`system/init.apiKeySource: "none"` means the claude.ai OAuth login).

## Findings

### Q1: Multi-folder (`cwd: A`, `additionalDirectories: [B]`, C not connected)
- The agent read and edited files in both A and B. Init reports `cwd: A` and `additional_directories: [B]`.
- **A and B behave the same.** Reads in A or B never ask. Edit and Write ask in **both** A and B under `default` mode.
- Folder C (not connected): Read and Edit **ask** with `decisionReason: "Path is outside allowed working directories"`
  (`decisionReasonType: "workingDir"`). **If `canUseTool` allows, the write in C goes through.** `additionalDirectories`
  only decides what is allowed without asking. It is not a sandbox, so our `canUseTool` is the real gate.

### Q2: Permissions (`permissionMode: "default"` + `canUseTool`)
- **It is called only when Claude Code would show a prompt:**

  | Call | Asks? |
  |---|---|
  | Read in a connected folder | no |
  | Read outside the connected folders | yes |
  | Edit / Write anywhere | yes |
  | read-only Bash (`ls`) | no |
  | writing Bash (`echo > f`) | yes |
  | `AskUserQuestion` | yes |

  Allow rules in settings would skip more prompts. The spike used `settingSources: []`.
- **Signature:** `(toolName, input, { signal, suggestions, decisionReason?, decisionReasonType?, blockedPath?, displayName, description, title?, toolUseID, requestId, requiresUserInteraction? })`.
  - `suggestions` are ready-made "always allow" updates, for example `{type:"setMode",mode:"acceptEdits",destination:"session"}`, `{type:"addDirectories",...}` or `{type:"addRules",...}`.
  - `blockedPath` is set for Bash commands that touch a path outside the connected folders.
- **Answers:**
  - Allow: `{ behavior: "allow", updatedInput: input }`. Add `updatedPermissions: suggestions` for "always allow".
  - Deny: `{ behavior: "deny", message }`. The message reaches the model as an `is_error` tool_result, and the call is listed in `result.permission_denials`. `interrupt: true` would also stop the turn.
- **Needs you = an unresolved promise.** The spike held each request 1.5 s and held one with no answer at all. The SDK
  just waits. The types say "permission prompts have no park deadline", so nothing times out. Keep the resolver in a
  `Map<permissionId, resolve>` and call it from `POST /api/permissions/:id`.
- **AskUserQuestion** also comes through `canUseTool` (`requiresUserInteraction: true`,
  `input.questions[{question, header, options[{label, description}], multiSelect}]`). Answer it with
  `{behavior:"allow", updatedInput:{...input, answers:{[questionText]: label}}}`. This is also "needs you".
- **Stop while a permission is pending:** after `q.interrupt()` the callback's `signal` aborts. The tool gets the
  result "The user doesn't want to proceed...", then the user message `[Request interrupted by user for tool use]`, then
  `result` with `subtype:"error_during_execution"`, `is_error:true` and `terminal_reason:"aborted_tools"`.

### Q3: Turn completion
- **The turn ends with exactly one `type:"result"` message.** Its fields:
  - `subtype`: `success`, or `error_during_execution`, `error_max_turns`, `error_max_budget_usd` or `error_max_structured_output_retries`.
  - `is_error`, `terminal_reason` (`completed`, `aborted_streaming`, `aborted_tools`, `max_turns`, `api_error`, ...), `result` (the final text, on success).
  - `session_id`, `duration_ms`, `duration_api_ms`, `ttft_ms`, `num_turns` (model round trips).
  - `usage` (main loop, this turn), `modelUsage` (per model), `total_cost_usd`, `permission_denials[]`, `errors[]` (error subtypes).
- `total_cost_usd` and `modelUsage` are **cumulative** for the `query()` call, and also across `resume`. Store the
  latest value and never add them up. For per-turn cost, use the difference, or `model_usage_since_last_result`
  (seen on streaming results).
- In streaming mode, `system/init` is sent again at the start of **every** turn.

### Q4: Multi-turn
- **(a) Streaming input** (`prompt` is an AsyncIterable fed from an inbox): 3 turns ran in one process with memory intact.
  - The CLI starts once (about 0.85 s to init). Later turns start in about 10 ms.
  - **`q.interrupt()` only works in this mode** (it is a control request). It resolved in 19 ms with `{still_queued:[]}`.
    The `result` came 24 ms later (`error_during_execution`, `is_error:true`, `terminal_reason:"aborted_streaming"`).
    The text streamed so far still arrives as an `assistant` message. Then the user message `[Request interrupted by user]` arrives.
  - The same query then took turn 3 normally.
- **(b) One process per turn + `resume: sessionId`:** this worked across separate OS processes (an app restart).
  - A process cold start with resume reached init in about 110 ms and the result in about 1.3 s.
  - **After `SIGKILL` mid-turn, resume still works.** The killed turn's prompt is in the transcript and its partial answer is lost. The model knew it had not finished.
  - The CLI child exits with its parent. No orphaned processes were seen.
  - Resuming by id from a **different cwd** also worked. The session stays in its original file.
- **Transcripts** are at `~/.claude/projects/<cwd with every non-alphanumeric as "->/<sessionId>.jsonl`.
  `getSessionInfo(id, {dir})` and `getSessionMessages(id, {dir})` read them back, which could backfill history.
- **Verdict:** use **a hybrid**. Keep one long-lived streaming query per *active* conversation (this gives interrupt,
  mid-turn sends and no per-turn startup), and always start it with `resume: agentSessionId`. Close it when the
  conversation goes idle or is closed. After a restart, the next send simply starts a new resumed query. This caps the
  number of live CLI processes and survives restarts.

### Q5: Streaming text (`includePartialMessages: true`)
- `{type:"stream_event", event, api_message_id, parent_tool_use_id, session_id, uuid}`. `event` is a raw Messages
  API stream event: `message_start`, `content_block_start`, `content_block_delta`, `content_block_stop`, `message_delta` or `message_stop`.
  `delta.type` is `text_delta` (stream it), `thinking_delta` or `signature_delta`.
- **Key a delta by `api_message_id + ":" + event.index`.** The SDK then sends **one complete `assistant` message per
  content block** (same `message.id`). It replaces the streamed text. One API message becomes several `assistant` SDK
  messages, for example `[thinking]`, then `[text]`, then `[tool_use]`.
- Deltas come in chunks of about 5 to 25 characters. `system/thinking_tokens` messages report progress while the model thinks.

### Q6: Settings, plugins, CLAUDE.md (cwd = this repo)

| `settingSources` | Skills | Plugins | CLAUDE.md | MCP |
|---|---|---|---|---|
| `[]` | 19 built-in | bundled `cc-plugin-*` only | no | none |
| `["user"]` | +user skills, caveman:\*, ponytail:\* | caveman 4.1.0, ponytail 5.3.3 | no | claude.ai Docs |
| `["user","project"]` | +the repo's 7 `.claude/skills` | same | **yes** | same |
| omitted (= user+project+local) | same as above | same | yes | same |

- The model confirmed it saw `# AIDE` from CLAUDE.md and 67 skills, and that ponytail was active.
- The user's hooks run too: plugin `SessionStart` hooks show up as `system/hook_started` and `system/hook_response`,
  and the user's `rtk` Bash hook also runs.
- `system/init` carries: `tools`, `skills`, `plugins[{name,path,version}]`, `plugin_errors?`, `slash_commands`,
  `mcp_servers[{name,status,source}]` (claude.ai servers start as `pending`), `agents`, `model`, `permissionMode`,
  `memory_paths`, `capabilities`, `cwd` and `additional_directories`. **The plugins page can read this init.**
- `systemPrompt: {type:"preset", preset:"claude_code"}` works and was used throughout. Without it the SDK uses a
  minimal prompt, which is not what Claude Code users expect.

### Q7: Message types seen and the mapping
- **Seen:** `system/init`, `system/status`, `system/thinking_tokens`, `system/hook_started`, `system/hook_response`,
  `rate_limit_event`, `stream_event`, `assistant` with `thinking`, `text` or `tool_use` blocks, and `user` with
  `tool_result` or `text` (the interrupt notes). Results seen: `result/success` and `result/error_during_execution`.
- **The user's own prompt is never echoed back.** AIDE stores the user message itself.
- **Thinking blocks arrive with empty text** (display omitted).
- `map.ts` exports `toAideMessages(sdkMsg): {role,text}[]` and `isInterrupt(result)`:

  | SDK message | AIDE message |
  |---|---|
  | text block | `assistant` |
  | `tool_use` | `tool` with `"<Name> <command \| file_path \| pattern \| ...>"` |
  | `tool_result` | `tool` (`"error: "` prefix when `is_error`, capped at 4,000 characters) |
  | interrupt note | `system` "Interrupted by user" |
  | failed result (not an interrupt) | `system` |
  | `compact_boundary` | `system` |
  | everything else | `[]` |

  It has 12 tests on the saved samples.

### Q8: Title and summary
- Ran as a separate query with `tools: []`, `settingSources: []`, `maxTurns: 1`, `persistSession: false` (no transcript written) and a short custom system prompt.

  | Variant | Cost | API time | Wall time incl. CLI spawn |
  |---|---|---|---|
  | plain-JSON prompt | **$0.0006** | 1.5 s | 3.8 s |
  | `outputFormat: json_schema` | $0.0009 | 3.1 s | 3.9 s |

  `json_schema` returns a validated `result.structured_output` object. **Use it.**
- Bonus: the CLI already writes an `ai-title` into each transcript, for free. `getSessionInfo(id).summary` returns it,
  for example "PAPAYA codeword memory". There is no summary, so the side query is still needed.

## Recommended runtime design (agent F)

1. **One `Session` per open conversation**:
   `{ q: Query, inbox, pending: Map<permId, {resolve, req}> }`. It is created lazily on the first send and kept in a
   `Map<convId, Session>`.
2. **Start:** `query({ prompt: inbox, options: agentOptions(conv) })`. For a conversation that already has a
   session, include `resume: conv.agentSessionId`. Save `session_id` from the first `system/init` (new
   conversations) into `Conversation.agentSessionId`.
3. **Folders:** `cwd` is `folderIds[0]`'s path and `additionalDirectories` holds the rest. Changing folders means
   closing the Session. The next send resumes with the new options.
4. **Send:** `inbox.push(text)` and store our own `user` Message. Then `idle|done|error -> running`.
5. **Consume loop:** for each SDK message:
   - store a `Message` built from `toAideMessages(m)`, with `raw: m`;
   - emit `message.delta` from text-delta `stream_event`s;
   - for `rate_limit_event`, keep the latest value only.
6. **canUseTool:** create a `PermissionRequest` and emit `permission.requested`. Then `running -> needs-you`, plus a
   "needs-you" beep (only when entering needs-you). Return a promise that `POST /api/permissions/:id` resolves:
   - allow: `{behavior:"allow", updatedInput: input}`;
   - deny: `{behavior:"deny", message:"Denied by the user in AIDE." + optional note}`.

   When the last pending request resolves, `needs-you -> running`. If `signal` aborts, drop the request and emit
   `permission.resolved`. AskUserQuestion follows the same path, and the UI shows options instead of allow/deny.
7. **On `result`:**

   | Condition | Transition |
   |---|---|
   | `!is_error` | `running -> done`, "done" beep |
   | `isInterrupt(m)` | `running/needs-you -> idle`, no beep |
   | otherwise | `-> error`, with the system message from `toAideMessages` |

   Store `total_cost_usd` as the latest value, not a sum.
8. **The iterator throws** (CLI crashed, auth expired): `-> error`, drop the Session, and log stderr (`options.stderr`).
9. **Interrupt:** `await session.q.interrupt()`. Never abort the controller for a Stop. Abort is for shutdown.
10. **Close or idle:** `inbox.close()`. That ends the CLI cleanly. Do it on conversation close, on app quit, and after
    about 10 minutes idle in `done` (`shortcut:` comment to tune).
11. **App start:** any conversation stored as `running` or `needs-you` becomes `idle` with a system message "Stopped by
    app restart". Its pending permissions are deleted. The next send resumes, and the model knows the turn was cut.
12. **After `done`:** run the title and summary side query (a separate one-shot `query`) and update the card.

### Exact options

```ts
import { query, type Options } from "@anthropic-ai/claude-agent-sdk";

const agentOptions = (cwd: string, extraDirs: string[], resume: string | null, canUseTool: Options["canUseTool"]): Options => ({
  cwd,
  additionalDirectories: extraDirs,
  ...(resume ? { resume } : {}),
  systemPrompt: { type: "preset", preset: "claude_code" },
  settingSources: ["user", "project", "local"], // user's plugins/skills/hooks + CLAUDE.md, like the CLI
  permissionMode: "default",
  canUseTool,
  includePartialMessages: true,
  env: cleanEnv(), // see gotchas
  stderr: (s) => console.error(`[agent] ${s}`),
  // model: leave unset = the user's Claude Code default (their settings.json "model")
});

const titleOptions: Options = {
  model: "haiku",
  tools: [],
  settingSources: [],
  maxTurns: 2,
  persistSession: false,
  cwd: os.tmpdir(),
  env: cleanEnv(),
  systemPrompt: "You title and summarise coding-agent conversations. Be factual and terse.",
  outputFormat: { type: "json_schema", schema: { type: "object", properties: { title: { type: "string" }, summary: { type: "string" } }, required: ["title", "summary"], additionalProperties: false } },
};
```

## Gotchas
1. **An interrupt is `is_error: true`.** Check `terminal_reason` (`aborted_streaming` / `aborted_tools`) before
   calling it an error. `isInterrupt()` in map.ts does this.
2. **`additionalDirectories` is not a sandbox.** An allowed write outside the folders succeeds. `canUseTool` is the
   gate, so never auto-allow it.
3. **The deny message is read critically by the model.** "The user said no shell writes today." was treated as a
   possibly injected claim ("didn't come from you"). Use plain, neutral wording.
4. **Costs are cumulative** per query and across resume. Do not add results up.
5. **A long-running CLI parent leaks its environment.** The spike runs inside a Claude Code session, so it strips
   `CLAUDECODE`, `CLAUDE_CODE_*` (except `CLAUDE_CODE_OAUTH_TOKEN`), `CLAUDE_PID`, `CLAUDE_EFFORT` and
   `CLAUDE_AGENT_SDK_VERSION` (see `lib.ts` `cleanEnv`, an extended copy of obeya's). `bun run dev` started from a
   Claude Code terminal needs this too. Running without it was not tested.
6. **The SDK runs its own bundled CLI.** That is `@anthropic-ai/claude-agent-sdk-darwin-arm64/claude`, 312 MB,
   v2.1.348, not the user's `~/.local/bin/claude` (2.1.311). `bun build --compile` (our sidecar) cannot carry it, so
   the compiled server must pass `pathToClaudeCodeExecutable` (the machine's `claude`, as obeya's `machineClaude`
   does) or ship the binary next to the sidecar.
7. **With user settings, the user's hooks run inside AIDE's agent**, for example `rtk` on Bash and plugin
   SessionStart hooks. That is intended, but tool output can look different from a bare CLI. The claude.ai MCP
   servers start as `pending` and connect after init.
8. **The `user` prompt is not echoed, and thinking text is empty.** Write user messages yourself and don't render
   thinking.
9. **One API message becomes several `assistant` SDK messages** (one per content block). Don't treat an `assistant`
   message as "the reply".
10. **Each live streaming query is one CLI process.** Close idle ones. Its memory use was not measured.
11. `bunfig.toml` sets the test root to `./src`, so plain `bun test` skips these tests. Run
    `bun test ./spikes/agent/map.test.ts`. The tests move with map.ts into `src/server/agent/`.
12. The spike runs `4-settings.ts` with this repo as cwd, which left real session files under
    `~/.claude/projects/-HOME-...-AIDE.../`. The temp-folder transcripts were deleted.
