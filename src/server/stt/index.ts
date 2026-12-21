// Live speech-to-text over a WebSocket: the UI sends 16 kHz PCM frames and "end"; the server answers `{ text }` with everything
// said so far, then closes. Only the conversation's agent's own recognition lives here (Claude's); the UI uses the system's when this one closes with a code >= 4000.
import type { Server, ServerWebSocket } from "bun";
import type { Mount } from "../server";
import { claudeStream, type ClaudeStream } from "./claude";

type SttData = { kind: "stt"; stream?: ClaudeStream; early: Uint8Array<ArrayBuffer>[]; ended: boolean; language: string };

export function createStt(token: string): Mount {
  return {
    async fetch(req, server: Server<SttData>) {
      const url = new URL(req.url);
      if (url.pathname !== "/api/stt/live") return null;
      if (url.searchParams.get("token") !== token) return Response.json({ error: "unauthorized" }, { status: 401 });
      if ((url.searchParams.get("agent") ?? "claude") !== "claude") return Response.json({ error: "this agent has no speech recognition" }, { status: 501 });
      const language = (url.searchParams.get("language") ?? "en").slice(0, 16);
      return server.upgrade(req, { data: { kind: "stt", early: [], ended: false, language } }) ? "upgraded" : new Response("expected a WebSocket upgrade", { status: 400 });
    },
    websocket: {
      async open(ws: ServerWebSocket<SttData>) {
        const d = ws.data;
        try {
          d.stream = await claudeStream(d.language, (text) => ws.send(JSON.stringify({ text })), (error) => ws.close(error ? 4000 : 1000, error?.message.slice(0, 120)));
        } catch (e) { return ws.close(4000, (e as Error).message.slice(0, 120)); }
        for (const c of d.early.splice(0)) d.stream.send(c); // audio that arrived while connecting
        if (d.ended) d.stream.finish();
      },
      message(ws: ServerWebSocket<SttData>, msg: string | Buffer<ArrayBuffer>) {
        const d = ws.data;
        if (typeof msg === "string") { d.ended = true; return d.stream?.finish(); }
        if (d.stream) d.stream.send(msg); else d.early.push(msg);
      },
      close(ws: ServerWebSocket<SttData>) { ws.data.stream?.close(); },
    },
  };
}
