// Agent runtime: one long-lived streaming Claude Code query per active conversation, fed by an inbox,
// always resumed from the stored session id. Design and gotchas: AIDEMarketing/spikes/agent.md.
import type { CanUseTool, Options, PermissionResult, SDKResultMessage, SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import type { z } from "zod";
import type { zAnswerPermission, zCreateConversation, zImage } from "@shared/api";
import type { Conversation, Id, MessageRole, PermissionMode, PermissionRequest } from "@shared/types";
import type { ServerCtx } from "../ctx";
import { agentProvider } from "../providers";
import { HttpError } from "../route";
import { acpSdk } from "./acp";
import { isInterrupt, isTypedPrompt, toTandemMessages } from "./map";
import { chromeArgs, realSdk, withProvider, type AgentQuery, type AgentSdk } from "./sdk";
import { transition, type AgentEvent } from "./state";
import {
  copyMessages, deleteConversation, getConversation, remoteConversations, insertConversation, insertMessage, lastTurn, listMessages, listTexts, liveConversationIds, panelFolders,
  updateConversation, type ConversationPatch, forkTitle, listOpenConversations,
} from "./store";
import { askHelper } from "./helper";
import { addSteps, clip, contextPreamble, generateTitle, lastAssistantText } from "./title";

export interface TurnHooks {
  beforeTurn?(conv: Conversation, turn: number): Promise<void>; // a user message is about to start `turn`
  afterTurn?(conv: Conversation, turn: number): Promise<void>; // `turn` ended (ok, interrupted or failed)
  afterClose?(conv: Conversation): Promise<void>; // the conversation was closed; not awaited by close()
}

// shortcut: fixed 10 min; make it a setting if live CLI processes pile up or restarts feel slow
const IDLE_CLOSE_MS = 10 * 60_000;
const BASIC_COMMANDS = [{ name: "usage", description: "Plan limits and session cost" }, { name: "context", description: "What fills the context window" }, { name: "compact", description: "Summarise the conversation to free context" }];
const DENIED = "The user denied this request in tandem.";

/** Push-based AsyncIterable of user messages: the prompt stream of one long-lived query. */
function createInbox() {
  const queue: SDKUserMessage[] = [];
  let wake: (() => void) | null = null;
  let closed = false;
  return {
    push(content: SDKUserMessage["message"]["content"], uuid?: string) {
      queue.push({ type: "user", message: { role: "user", content }, parent_tool_use_id: null, ...(uuid && { uuid: uuid as `${string}-${string}-${string}-${string}-${string}` }) });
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

/** Forks wait here until their first session starts: they resume the parent's transcript under a new session id. */
const forkPending = new Map<string, string | null>(); // fork conv id -> transcript entry to cut at (null: keep it all)

interface Session { q: AgentQuery; inbox: ReturnType<typeof createInbox>; turn: number; billed?: { cost: number; tokens: number }; idleTimer?: ReturnType<typeof setTimeout> }
interface Pending { req: PermissionRequest; resolve(r: PermissionResult): void }

export type AgentRuntime = ReturnType<typeof createAgentRuntime>;

export function createAgentRuntime(ctx: ServerCtx, opts: { hooks?: TurnHooks; sdk?: AgentSdk } = {}) {
  const { db, emit } = ctx;
  const hooks = opts.hooks ?? {};
  const sdk = opts.sdk ?? realSdk;
  // Claude goes through the Agent SDK (or the test fake); every other agent speaks ACP
  const sdkFor = (kind: Conversation["agent"]): AgentSdk => (kind === "claude" ? sdk : acpSdk(kind));
  const sessions = new Map<Id, Session>();
  const knownCommands = new Map<Id, { name: string; description: string }[]>();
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
    if (t.notify) emit({ type: "notify", kind: t.notify, convId, panelId: conv.panelId, title: conv.title || "Conversation", body });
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

  // every result arms the idle close (also after Stop or a failure, or the CLI lingers); unregister first so a
  // send racing the timer starts a fresh session instead of pushing into a closed inbox
  function armIdleClose(convId: Id, s: Session) {
    clearTimeout(s.idleTimer);
    if (mustGet(convId).remote) return; // a remote session stays up: the phone can only reach a live CLI
    s.idleTimer = setTimeout(() => {
      if (sessions.get(convId) === s) sessions.delete(convId);
      s.inbox.close();
    }, IDLE_CLOSE_MS);
  }

  async function endTurn(convId: Id, s: Session, m: SDKResultMessage) {
    await runHook("afterTurn", convId, s.turn);
    // the result's totals cover the whole live session, so add only what is new since the last one
    const total = { cost: m.total_cost_usd ?? 0, tokens: (m.usage?.input_tokens ?? 0) + (m.usage?.output_tokens ?? 0) };
    const was = s.billed ?? { cost: 0, tokens: 0 };
    s.billed = total;
    const conv = mustGet(convId);
    patch(convId, { costUsd: conv.costUsd + Math.max(0, total.cost - was.cost), tokens: conv.tokens + Math.max(0, total.tokens - was.tokens) });
    armIdleClose(convId, s);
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
        // a prompt from claude.ai or the Claude app starts a turn tandem did not send
        if (isTypedPrompt(m) && !["running", "needs-you"].includes(mustGet(convId).state)) {
          clearTimeout(s.idleTimer);
          s.turn = lastTurn(db, convId) + 1;
          move(convId, "send");
        }
        for (const t of toTandemMessages(m)) append(convId, s.turn, t.role, t.text, m);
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
      if (!sessions.has(convId)) {
        dropPending(convId); // a newer session owns any pending permissions
        if (getConversation(db, convId)?.remoteUrl) patch(convId, { remoteUrl: null }); // the bridge went with the CLI (gone if deleted)
      }
    }
  }

  /** `provider`: the agent's bound model provider (env + model), null = its own sign-in. */
  function startSession(conv: Conversation, turn: number, provider: Awaited<ReturnType<typeof agentProvider>> = null): { session: Session; resumed: boolean } {
    const folders = panelFolders(db, conv.panelId, conv.folderIds);
    const resume = conv.agentSessionId && sdkFor(conv.agent).sessionExists(conv.agentSessionId) ? conv.agentSessionId : null;
    if (conv.agentSessionId && !resume) patch(conv.id, { agentSessionId: null });
    const cutAt = forkPending.get(conv.id), forking = !!resume && forkPending.delete(conv.id);
    const inbox = createInbox();
    const options: Options = {
      cwd: folders[0]!.path,
      additionalDirectories: folders.slice(1).map((f) => f.path),
      ...(resume && { resume }),
      ...(forking && { forkSession: true, ...(cutAt && { resumeSessionAt: cutAt }) }),
      ...(conv.effort && { effort: conv.effort }),
      ...(!conv.thinking ? { thinking: { type: "disabled" as const } }
        : summarizesThinking(provider?.model ?? conv.model ?? process.env.TANDEM_AGENT_MODEL) && { thinking: { type: "adaptive" as const, display: "summarized" as const } }),
      // a provider's model wins (a gateway knows no Claude ids); unset = the agent's own default; TANDEM_AGENT_MODEL pins one (smoke runs use haiku)
      ...((provider?.model ?? conv.model ?? process.env.TANDEM_AGENT_MODEL) && { model: (provider?.model ?? conv.model ?? process.env.TANDEM_AGENT_MODEL)! }),
      systemPrompt: { type: "preset", preset: "claude_code" },
      settingSources: ["user", "project", "local"], // the user's plugins, skills, hooks and CLAUDE.md, like the CLI
      permissionMode: conv.permissionMode,
      ...(conv.permissionMode === "bypassPermissions" && { allowDangerouslySkipPermissions: true }),
      canUseTool: canUseTool(conv.id),
      includePartialMessages: true,
      env: withProvider(provider),
      extraArgs: chromeArgs(),
      stderr: (line) => console.error(`[agent ${conv.id}] ${line}`),
    };
    const session: Session = { q: sdkFor(conv.agent).query({ prompt: inbox, options }), inbox, turn };
    sessions.set(conv.id, session);
    consume(conv.id, session).catch((err) => console.error(`[agent] consume loop for ${conv.id} crashed:`, err));
    if (conv.remote) void connectRemote(conv.id, session).catch(() => undefined); // its failure is already in the chat
    return { session, resumed: !!resume };
  }

  async function send(convId: Id, prompt: string, images: z.infer<typeof zImage>[] = []) {
    const conv = mustGet(convId);
    const live = sessions.get(convId);
    const pics = images.map((i) => ({ type: "image" as const, source: { type: "base64" as const, media_type: i.mediaType, data: i.data } }));
    const content = (text: string) => (pics.length ? [...pics, ...(text.trim() ? [{ type: "text" as const, text }] : [])] : text);
    // images stay in the agent's transcript only: we keep the uuid we send them under, and image() reads them back
    const uuid = pics.length ? crypto.randomUUID() : undefined;
    const raw = uuid ? { type: "user", uuid, message: { role: "user", content: [...images.map((i) => ({ type: "image", source: { type: "transcript", media_type: i.mediaType } })), ...(prompt.trim() ? [{ type: "text", text: prompt }] : [])] } } : null;
    if (live && (conv.state === "running" || conv.state === "needs-you")) {
      // mid-turn: the CLI folds it into the current turn, so keep that turn's number, snapshot and state
      append(convId, live.turn, "user", prompt, raw);
      clearTimeout(live.idleTimer);
      live.inbox.push(content(prompt), uuid);
      return;
    }
    if (!conv.folderIds.length) throw new HttpError(409, "This conversation has no connected folders left; connect one first.");
    const turn = lastTurn(db, convId) + 1;
    append(convId, turn, "user", prompt, raw); // the SDK never echoes the prompt
    if (!conv.title) patch(convId, { title: clip(prompt || "Image", 60) });
    move(convId, "send");
    let started: { session: Session; resumed: boolean };
    try {
      started = live ? { session: live, resumed: true } : startSession(mustGet(convId), turn, await agentProvider(db, conv.agent));
    } catch (err) {
      append(convId, turn, "system", `Agent could not start: ${err instanceof Error ? err.message : String(err)}`, null);
      move(convId, "failed");
      throw err;
    }
    const { session, resumed } = started;
    clearTimeout(session.idleTimer);
    session.turn = turn;
    // the CLI boots while the snapshot runs; it gets the prompt only after, so the snapshot still sees the folder untouched
    await runHook("beforeTurn", convId, turn);
    // no transcript to resume (deleted, or never started): hand the model the gist instead
    session.inbox.push(content(!resumed && turn > 1 ? `${contextPreamble(conv, listTexts(db, convId).filter((m) => m.turn < turn))}\n\n${prompt}` : prompt), uuid);
  }

  async function summarize(convId: Id) {
    const messages = listTexts(db, convId);
    const first = messages.find((m) => m.role === "user")?.text;
    try {
      const { title, summary, steps } = await generateTitle(askHelper(db, sdkFor), messages, mustGet(convId).steps);
      const now = mustGet(convId); // it may have moved on while the helper wrote
      // the model names a conversation once: only while it still has the quick title from its first prompt, so a rename sticks
      patch(convId, { summary, steps: addSteps(now.steps, steps, messages.at(-1)?.turn ?? 0), ...(now.title === clip(first || "Image", 60) && { title }) });
    } catch (err) {
      console.error(`[agent] title/summary query failed for ${convId}, using the last reply:`, err);
      const text = lastAssistantText(messages);
      if (text) patch(convId, { summary: clip(text, 240) });
    }
  }

  async function create(body: z.infer<typeof zCreateConversation>) {
    const conv = insertConversation(db, {
      panelId: body.panelId, agent: body.agent ?? "claude", model: body.model ?? null, permissionMode: body.permissionMode ?? "acceptEdits", effort: body.effort ?? null, thinking: body.thinking ?? true, agentSessionId: null, title: clip(body.prompt, 60), summary: "", state: "idle",
      status: "open", folderIds: body.folderIds, x: body.x, y: body.y, isApp: false, closedAt: null,
    });
    emit({ type: "conversation.updated", conversation: conv });
    await send(conv.id, body.prompt, body.images);
    return mustGet(conv.id);
  }

  /** Branch after `turn` (default: the latest): a new card on the canvas that continues that history, and optionally sends its first message. */
  async function fork(convId: Id, prompt?: string, turn?: number) {
    const from = mustGet(convId);
    const last = lastTurn(db, convId), upTo = Math.min(turn ?? last, last);
    // Claude Code cuts its transcript at the turn's last chain entry; no such entry means the preamble carries the history instead
    const cut = upTo < last ? listMessages(db, convId).filter((m) => m.turn === upTo).map((m) => m.raw as { type?: string; uuid?: string } | null)
      .findLast((r) => (r?.type === "assistant" || r?.type === "user") && r.uuid)?.uuid ?? null : null;
    // shortcut: ACP agents have no stable session fork, so their fork starts fresh with the preamble; use session/fork once agents ship it
    const session = from.agent === "claude" && (upTo === last || cut) ? from.agentSessionId : null;
    // beside its original, in the first gap downward, so the two read as a pair
    const at = { x: from.x + 440, y: from.y }, cards = listOpenConversations(db, from.panelId);
    while (cards.some((c) => Math.abs(c.x - at.x) < 380 && Math.abs(c.y - at.y) < 230)) at.y += 240;
    let copy = insertConversation(db, {
      panelId: from.panelId, agent: from.agent, model: from.model, permissionMode: from.permissionMode, effort: from.effort, thinking: from.thinking,
      agentSessionId: session, title: forkTitle(db, from), forkedFrom: from.id, summary: from.summary, steps: from.steps.filter((s) => s.turn <= upTo), state: "idle", status: "open",
      folderIds: from.folderIds, ...at, isApp: false, closedAt: null,
    });
    if (from.featureId) copy = updateConversation(db, copy.id, { featureId: from.featureId });
    copyMessages(db, from.id, copy.id, upTo);
    if (session) forkPending.set(copy.id, cut);
    emit({ type: "conversation.updated", conversation: copy });
    if (prompt) await send(copy.id, prompt);
    return mustGet(copy.id);
  }

  /** An image the user sent, read back from the agent's transcript; only uuids of this conversation's own messages. */
  async function image(convId: Id, uuid: string, n: number) {
    const conv = mustGet(convId);
    if (!db.query("SELECT 1 FROM messages WHERE conv_id = ? AND json_extract(raw, '$.uuid') = ?").get(convId, uuid)) throw new HttpError(404, "no such message");
    const img = await sdkFor(conv.agent).userImage(uuid, n, conv.agentSessionId);
    if (!img) throw new HttpError(404, "the image is no longer in the agent's history");
    return img;
  }

  /** Slash commands and skills: asked of a live session, else the last answer we saw, else the few that work without one. */
  async function commands(convId: Id) {
    const q = sessions.get(convId)?.q;
    if (q?.supportedCommands) {
      const list = (await q.supportedCommands()).map(({ name, description }) => ({ name, description }));
      knownCommands.set(convId, list);
      return list;
    }
    return knownCommands.get(convId) ?? (mustGet(convId).agent === "claude" ? BASIC_COMMANDS : []); // the basics are Claude Code's
  }

  /** The user picked another model: a live session switches now, a stopped one picks it up at its next start. */
  async function setModel(convId: Id, model: string | null) {
    await sessions.get(convId)?.q.setModel?.(model ?? undefined);
  }

  /** Start Remote Control on a live session; on failure say why in the chat and turn the switch back off. */
  async function connectRemote(convId: Id, s: Session) {
    try {
      const r = await s.q.enableRemoteControl!(true, mustGet(convId).title || "tandem");
      if (sessions.get(convId) === s) patch(convId, { remoteUrl: r.session_url ?? null });
    } catch (err) {
      append(convId, s.turn, "system", `Remote Control could not start: ${err instanceof Error ? err.message : String(err)}`, null);
      patch(convId, { remote: false, remoteUrl: null });
      throw err;
    }
  }

  /** The Remote Control switch. On: starts the session if none is live, so the phone can reach it. Off: the session stays, local only. */
  async function setRemote(convId: Id, on: boolean) {
    const conv = mustGet(convId);
    if (on && conv.agent !== "claude") throw new HttpError(400, "Remote Control is only available for Claude Code conversations.");
    patch(convId, { remote: on });
    const live = sessions.get(convId);
    if (!on) {
      patch(convId, { remoteUrl: null });
      if (!live) return;
      await live.q.enableRemoteControl?.(false);
      if (!["running", "needs-you"].includes(mustGet(convId).state)) armIdleClose(convId, live);
      return;
    }
    if (live) return connectRemote(convId, live);
    if (!conv.folderIds.length) throw new HttpError(409, "This conversation has no connected folders left; connect one first.");
    startSession(mustGet(convId), lastTurn(db, convId), await agentProvider(db, conv.agent)); // connects on its own (conv.remote)
  }

  /** The user picked another permission mode: a live session switches now, a stopped one starts with it. */
  async function setPermissionMode(convId: Id, mode: PermissionMode) {
    await sessions.get(convId)?.q.setPermissionMode?.(mode);
  }

  /** Folders changed: an idle session still has the old cwd, so end it; the next send resumes in the new folders. A running turn keeps them until it ends. */
  function refresh(convId: Id) {
    const s = sessions.get(convId);
    if (!s || ["running", "needs-you"].includes(mustGet(convId).state)) return;
    sessions.delete(convId);
    s.inbox.close();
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

  async function remove(convId: Id) {
    if (sessions.has(convId)) await close(convId);
    deleteConversation(db, convId);
  }

  // the next send resumes via agentSessionId, or starts fresh with a context preamble if the transcript is gone
  const reopen = (convId: Id) => patch(convId, { status: "open", closedAt: null });

  // server start: nothing is live any more
  for (const id of liveConversationIds(db)) {
    append(id, lastTurn(db, id), "system", "Stopped by app restart", null);
    move(id, "app-start");
  }
  // remote conversations come back on: the phone should not need tandem's window to reach them
  for (const c of remoteConversations(db)) {
    if (c.remoteUrl) patch(c.id, { remoteUrl: null });
    if (c.status === "open") setRemote(c.id, true).catch((err) => console.error(`[agent] Remote Control for ${c.id} did not come back:`, err));
  }

  return { create, fork, send, image, commands, answer, interrupt, setModel, setPermissionMode, setRemote, refresh, close, reopen, remove, pending: (convId: Id) => pendingFor(convId).map((p) => p.req) };
}

/** Models that think adaptively and can say what they thought; the rest keep their own default (no words to show).
 *  null = the agent's own default, which is one of them. */
export const summarizesThinking = (model: string | null | undefined) =>
  !model || /^(opus|sonnet|haiku|fable|default|best)(\[1m\])?$/i.test(model) || /claude-(opus|sonnet|haiku|fable)-([5-9]|4-[6-9])/i.test(model);
