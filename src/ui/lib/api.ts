import type { Api, ApiKey, ServerEvent } from "@shared/api";

declare global {
  interface Window { __TANDEM__?: { port: number; token: string; material?: boolean } }
}

// Injected by the Tauri shell; a plain browser on `bun run dev` talks to the dev server.
const boot = window.__TANDEM__ ?? { port: 7420, token: "dev" };
const origin = `127.0.0.1:${boot.port}`;

/** Typed call to the tandem server: `api("PATCH /api/panels/:id", { params: { id }, body: { name } })`. */
export async function api<K extends ApiKey>(
  key: K,
  opts: { params?: Record<string, string>; query?: Record<string, string>; body?: Api[K]["body"] } = {},
): Promise<Api[K]["res"]> {
  const [method, pattern] = key.split(" ") as [string, string];
  const path = pattern.replace(/:(\w+)/g, (_, name: string) => {
    const value = opts.params?.[name];
    if (value === undefined) throw new Error(`api ${key}: missing param ${name}`);
    return encodeURIComponent(value);
  });
  const res = await fetch(`http://${origin}${path}${opts.query ? `?${new URLSearchParams(opts.query)}` : ""}`, {
    method,
    headers: { Authorization: `Bearer ${boot.token}`, ...(opts.body !== undefined && { "Content-Type": "application/json" }) },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  }).catch(() => { throw new Error("tandem's background process is not answering. Wait a moment and try again, or restart the app."); });
  if (!res.ok) {
    const err = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(err?.error ?? `${method} ${path}: ${res.status} ${res.statusText}`);
  }
  return res.headers.get("content-type")?.includes("application/json") ? res.json() : res.blob();
}

/** URL for things the browser loads itself (img src, iframes): the token goes in the query. */
export const serverUrl = (path: string) => `http://${origin}${path}${path.includes("?") ? "&" : "?"}token=${encodeURIComponent(boot.token)}`;

type Listener = (event: ServerEvent) => void;
const listeners = new Set<Listener>();
let socket: WebSocket | null = null;

function connect() {
  const ws = new WebSocket(`ws://${origin}/api/events?token=${encodeURIComponent(boot.token)}`);
  // shortcut: events are trusted as typed (our own local server); validate with zod if they ever come from elsewhere
  ws.onmessage = (m) => {
    const event = JSON.parse(m.data) as ServerEvent; // once, not per listener: a tool result can be large
    listeners.forEach((listener) => listener(event));
  };
  ws.onclose = () => {
    if (socket !== ws) return; // closed on purpose by the last unsubscribe
    socket = null;
    setTimeout(() => listeners.size && !socket && connect(), 1000);
  };
  socket = ws;
}

/** Listen to server events over one shared WebSocket that reconnects on its own. Returns unsubscribe. */
export function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  if (!socket) connect();
  return () => {
    listeners.delete(listener);
    if (listeners.size || !socket) return;
    const ws = socket;
    socket = null;
    ws.close();
  };
}
