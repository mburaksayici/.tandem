// Agent runtime: one long-lived streaming Claude Code query per active conversation, fed by an inbox,
// always resumed from the stored session id. Design and gotchas: spikes/agent/README.md.
import type { CanUseTool, Options, PermissionResult, Query, SDKResultMessage, SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import type { z } from "zod";
import type { zAnswerPermission, zCreateConversation } from "@shared/api";
import type { Conversation, Id, MessageRole, PermissionRequest } from "@shared/types";
import type { ServerCtx } from "../ctx";
import { HttpError } from "../route";
import { isInterrupt, toAideMessages } from "./map";
import { cleanEnv, realSdk, type AgentSdk } from "./sdk";
import { transition, type AgentEvent } from "./state";
import {
  getConversation, insertConversation, insertMessage, lastTurn, listMessages, liveConversationIds, panelFolders,
  updateConversation, type ConversationPatch,
} from "./store";
import { clip, contextPreamble, generateTitle, lastAssistantText } from "./title";

export interface TurnHooks {
  beforeTurn?(conv: Conversation, turn: number): Promise<void>; // a user message is about to start `turn`
  afterTurn?(conv: Conversation, turn: number): Promise<void>; // `turn` ended (ok, interrupted or failed)
  afterClose?(conv: Conversation): Promise<void>; // the conversation was closed; not awaited by close()
}

// shortcut: fixed 10 min; make it a setting if live CLI processes pile up or restarts feel slow
const IDLE_CLOSE_MS = 10 * 60_000;
const DENIED = "The user denied this request in AIDE.";

/** Push-based AsyncIterable of user messages: the prompt stream of one long-lived query. */
function createInbox() {
  const queue: SDKUserMessage[] = [];
  let wake: (() => void) | null = null;
  let closed = false;
  return {
    push(text: string) {
      queue.push({ type: "user", message: { role: "user", content: text }, parent_tool_use_id: null });
      wake?.();
    },
    close() { closed = true; wake?.(); },
    async *[Symbol.asyncIterator]() {
      while (true) {
        while (queue.length) yield queue.shift()!;
        if (closed) return;
        await new Promise<void>((r) => (wake = r));
        wake = null;
      }
    },
  };
}

interface Session { q: Query; inbox: ReturnType<typeof createInbox>; turn: number; idleTimer?: ReturnType<typeof setTimeout> }
interface Pending { req: PermissionRequest; resolve(r: PermissionResult): void }

export type AgentRuntime = ReturnType<typeof createAgentRuntime>;

export function createAgentRuntime(ctx: ServerCtx, opts: { hooks?: TurnHooks; sdk?: AgentSdk } = {}) {
  const { db, emit } = ctx;
  const hooks = opts.hooks ?? {};
  const sdk = opts.sdk ?? realSdk;
  const sessions = new Map<Id, Session>();
  const pending = new Map<Id, Pending>(); // shortcut: in memory only; a restart drops them, like the CLI does

  const mustGet = (id: Id) => {
    const conv = getConversation(db, id);
    if (!conv) throw new Error(`conversation ${id} not found`);
    return conv;
  };
  const patch = (id: Id, p: ConversationPatch) => {
    const conversation = updateConversation(db, id, p);
    emit({ type: "conversation.updated", conversation });
    return conversation;
  };
  const append = (convId: Id, turn: number, role: MessageRole, text: string, raw: unknown) =>
    emit({ type: "message.appended", message: insertMessage(db, { convId, turn, role, text, raw }) });

  /** Apply a state-machine event; emit the change and the beep it asks for. */
  function move(convId: Id, event: AgentEvent, body = "") {
    const from = mustGet(convId).state;
    const t = transition(from, event);
    if (t.state === from) return;
    const conv = patch(convId, { state: t.state });
    emit({ type: "state.changed", convId, from, to: t.state });
    if (t.notify) emit({ type: "notify", kind: t.notify, convId, title: conv.title || "Conversation", body });
  }

  async function runHook(name: keyof TurnHooks, convId: Id, turn: number) {
    try {
      await hooks[name]?.(mustGet(convId), turn);
    } catch (err) {
      console.error(`[agent] ${name} hook failed for ${convId} turn ${turn}:`, err); // a failed snapshot must not stop the agent
    }
  }

  const pendingFor = (convId: Id) => [...pending.values()].filter((p) => p.req.convId === convId);

  /** Resolve without asking the user (stop, close, CLI exit). No state move: the caller owns that. */
  function dropPending(convId: Id) {
    for (const p of pendingFor(convId)) {
      pending.delete(p.req.id);
      p.resolve({ behavior: "deny", message: DENIED });
      emit({ type: "permission.resolved", id: p.req.id, convId });
    }
  }

  const canUseTool = (convId: Id): CanUseTool => (toolName, input, { signal }) =>
    new Promise((resolve) => {
      const req: PermissionRequest = { id: crypto.randomUUID(), convId, toolName, input, ts: Date.now() };
      pending.set(req.id, { req, resolve });
      emit({ type: "permission.requested", request: req });
      move(convId, "permission", `Wants to use ${toolName}`);
      // an interrupt aborts the callback; the SDK no longer waits for this answer
      signal.addEventListener("abort", () => {
        if (pending.delete(req.id)) emit({ type: "permission.resolved", id: req.id, convId });
      }, { once: true });
    });

  function answer(permId: Id, { allow, message }: z.infer<typeof zAnswerPermission>): boolean {
    const p = pending.get(permId);
    if (!p) return false;
    pending.delete(permId);
    const input = p.req.input as Record<string, unknown>;
    // shortcut: the API has no per-question answers yet, so AskUserQuestion gets `message` as the answer to every
    // question. Upgrade when zAnswerPermission carries `updatedInput` (or `answers`) from the UI.
    const answers = p.req.toolName === "AskUserQuestion" && message
      ? { answers: Object.fromEntries((input.questions as { question: string }[]).map((q) => [q.question, message])) }
      : {};
    p.resolve(allow
      ? { behavior: "allow", updatedInput: { ...input, ...answers } }
      : { behavior: "deny", message: message ? `${DENIED} Their note: ${message}` : DENIED });
    emit({ type: "permission.resolved", id: permId, convId: p.req.convId });
    if (!pendingFor(p.req.convId).length) move(p.req.convId, "permissions-cleared");
    return true;
  }

  async function endTurn(convId: Id, s: Session, m: SDKResultMessage) {
    await runHook("afterTurn", convId, s.turn);
    // every result arms the idle close (also after Stop or a failure, or the CLI lingers); unregister first so a
    // send racing the timer starts a fresh session instead of pushing into a closed inbox
    clearTimeout(s.idleTimer);
    s.idleTimer = setTimeout(() => {
      if (sessions.get(convId) === s) sessions.delete(convId);
      s.inbox.close();
    }, IDLE_CLOSE_MS);
    if (!m.is_error) {
      move(convId, "result-ok", m.subtype === "success" ? clip(m.result, 140) : "");
      void summarize(convId);
    } else move(convId, isInterrupt(m) ? "interrupted" : "failed");
  }

  async function consume(convId: Id, s: Session) {
    try {
      for await (const m of s.q) {
        if (m.type === "system" && m.subtype === "init") {
          if (mustGet(convId).agentSessionId !== m.session_id) patch(convId, { agentSessionId: m.session_id });
        } else if (m.type === "stream_event") {
          const e = m.event;
          // `text` is the new chunk, keyed per content block; the full assistant message that follows replaces it.
          // api_message_id is sent by the CLI (seen in the spike) but missing from the SDK's types.
          if (e.type === "content_block_delta" && e.delta.type === "text_delta")
            emit({ type: "message.delta", convId, messageId: `${(m as { api_message_id?: string }).api_message_id}:${e.index}`, text: e.delta.text });
        }
        for (const t of toAideMessages(m)) append(convId, s.turn, t.role, t.text, m);
        if (m.type === "result") await endTurn(convId, s, m);
      }
      const { state } = mustGet(convId);
      // we close sessions by dropping them from the map first; still registered here means the CLI quit on its own
      if (sessions.get(convId) === s && (state === "running" || state === "needs-you")) throw new Error("Claude Code exited mid-turn");
    } catch (err) {
      console.error(`[agent] session for ${convId} failed:`, err);
      append(convId, s.turn, "system", `Agent stopped: ${err instanceof Error ? err.message : String(err)}`, null);
      move(convId, "failed");
    } finally {
      clearTimeout(s.idleTimer);
      if (sessions.get(convId) === s) sessions.delete(convId);
      if (!sessions.has(convId)) dropPending(convId); // a newer session owns any pending permissions
    }
  }

  function startSession(conv: Conversation, turn: number): { session: Session; resumed: boolean } {
    const folders = panelFolders(db, conv.panelId, conv.folderIds);
    const resume = conv.agentSessionId && sdk.sessionExists(conv.agentSessionId) ? conv.agentSessionId : null;
    if (conv.agentSessionId && !resume) patch(conv.id, { agentSessionId: null });
    const inbox = createInbox();
    const options: Options = {
      cwd: folders[0]!.path,
      additionalDirectories: folders.slice(1).map((f) => f.path),
      ...(resume && { resume }),
      // unset = the user's Claude Code default model; AIDE_AGENT_MODEL pins one (smoke runs use haiku)
      ...(process.env.AIDE_AGENT_MODEL && { model: process.env.AIDE_AGENT_MODEL }),
      systemPrompt: { type: "preset", preset: "claude_code" },
      settingSources: ["user", "project", "local"], // the user's plugins, skills, hooks and CLAUDE.md, like the CLI
      permissionMode: "default",
      canUseTool: canUseTool(conv.id),
      includePartialMessages: true,
      env: cleanEnv(),
      stderr: (line) => console.error(`[agent ${conv.id}] ${line}`),
    };
    const session: Session = { q: sdk.query({ prompt: inbox, options }), inbox, turn };
    sessions.set(conv.id, session);
    consume(conv.id, session).catch((err) => console.error(`[agent] consume loop for ${conv.id} crashed:`, err));
    return { session, resumed: !!resume };
  }

  async function send(convId: Id, prompt: string) {
    const conv = mustGet(convId);
    const live = sessions.get(convId);
    if (live && (conv.state === "running" || conv.state === "needs-you")) {
      // mid-turn: the CLI folds it into the current turn, so keep that turn's number, snapshot and state
      append(convId, live.turn, "user", prompt, null);
      clearTimeout(live.idleTimer);
      live.inbox.push(prompt);
      return;
    }
    if (!conv.folderIds.length) throw new HttpError(409, "This conversation has no connected folders left; connect one first.");
    const turn = lastTurn(db, convId) + 1;
    const earlier = listMessages(db, convId);
    append(convId, turn, "user", prompt, null); // the SDK never echoes the prompt
    if (!conv.title) patch(convId, { title: clip(prompt, 60) });
    move(convId, "send");
    await runHook("beforeTurn", convId, turn);
    let started: { session: Session; resumed: boolean };
    try {
      started = live ? { session: live, resumed: true } : startSession(mustGet(convId), turn);
    } catch (err) {
      append(convId, turn, "system", `Agent could not start: ${err instanceof Error ? err.message : String(err)}`, null);
      move(convId, "failed");
      throw err;
    }
    const { session, resumed } = started;
    clearTimeout(session.idleTimer);
    session.turn = turn;
    // no transcript to resume (deleted, or never started): hand the model the gist instead
    session.inbox.push(!resumed && turn > 1 ? `${contextPreamble(conv, earlier)}\n\n${prompt}` : prompt);
  }

  async function summarize(convId: Id) {
    const messages = listMessages(db, convId);
    try {
      patch(convId, await generateTitle(sdk, messages));
    } catch (err) {
      console.error(`[agent] title/summary query failed for ${convId}, using the last reply:`, err);
      const text = lastAssistantText(messages);
      if (text) patch(convId, { summary: clip(text, 240) });
    }
  }

  async function create(body: z.infer<typeof zCreateConversation>) {
    const conv = insertConversation(db, {
      panelId: body.panelId, agent: "claude", agentSessionId: null, title: clip(body.prompt, 60), summary: "", state: "idle",
      status: "open", folderIds: body.folderIds, x: body.x, y: body.y, isApp: false, closedAt: null,
    });
    emit({ type: "conversation.updated", conversation: conv });
    await send(conv.id, body.prompt);
    return mustGet(conv.id);
  }

  async function interrupt(convId: Id) {
    await sessions.get(convId)?.q.interrupt(); // the turn's result then arrives as an interrupt -> idle
  }

  async function close(convId: Id) {
    const s = sessions.get(convId);
    const live = ["running", "needs-you"].includes(mustGet(convId).state);
    dropPending(convId);
    if (s) {
      if (live) await s.q.interrupt();
      s.inbox.close(); // ends the CLI cleanly
      sessions.delete(convId);
    }
    if (live) move(convId, "interrupted");
    const conv = patch(convId, { status: "closed", closedAt: Date.now() });
    hooks.afterClose?.(conv).catch((err) => console.error(`[agent] afterClose hook failed for ${convId}:`, err));
    return conv;
  }

  // the next send resumes via agentSessionId, or starts fresh with a context preamble if the transcript is gone
  const reopen = (convId: Id) => patch(convId, { status: "open", closedAt: null });

  // server start: nothing is live any more
  for (const id of liveConversationIds(db)) {
    append(id, lastTurn(db, id), "system", "Stopped by app restart", null);
    move(id, "app-start");
  }

  return { create, send, answer, interrupt, close, reopen, pending: (convId: Id) => pendingFor(convId).map((p) => p.req) };
}
