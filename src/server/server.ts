import type { Server } from "bun";
import { HttpError, type RouteDef } from "./route";

export const EVENTS_TOPIC = "events";
const ALLOWED_ORIGINS = new Set(["http://localhost:5173", "tauri://localhost", "http://tauri.localhost"]);

type ParamRequest = Request & { params: Record<string, string> };

function withCors(req: Request, res: Response): Response {
  const origin = req.headers.get("origin");
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    res.headers.set("Access-Control-Allow-Origin", origin);
    res.headers.set("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS");
    res.headers.set("Access-Control-Allow-Headers", "Authorization, Content-Type");
    res.headers.set("Vary", "Origin");
  }
  return res;
}

const errorJson = (status: number, error: string) => Response.json({ error }, { status });

/** `Authorization: Bearer <token>`, or `?token=` where the browser can't set headers (WebSocket, img, iframe). */
const isAuthorized = (req: Request, url: URL, token: string) =>
  req.headers.get("authorization") === `Bearer ${token}` || url.searchParams.get("token") === token;

/** Auth, body validation and error mapping around one route handler. */
async function run(def: RouteDef, token: string, req: ParamRequest): Promise<Response> {
  const url = new URL(req.url);
  if (!isAuthorized(req, url, token)) return errorJson(401, "unauthorized");
  try {
    let body: unknown;
    if (def.schema) {
      const json = await req.json().catch(() => { throw new HttpError(400, "body must be JSON"); });
      const parsed = def.schema.safeParse(json);
      if (!parsed.success) throw new HttpError(400, parsed.error.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; "));
      body = parsed.data;
    }
    const res = await def.handler({ params: req.params, body: body as never, url });
    return res instanceof Response ? res : Response.json(res);
  } catch (err) {
    if (err instanceof HttpError) return errorJson(err.status, err.message);
    console.error(`[server] ${def.key} failed:`, err);
    return errorJson(500, "internal error");
  }
}

/** Bun.serve on 127.0.0.1 with the route table, CORS, token auth and the events WebSocket. */
export function startServer(opts: { port: number; token: string; routes: RouteDef<any>[] }): Server<undefined> {
  // Bun's router does the matching: "/api/panels/:id" -> { GET, PATCH, ... }; static paths win over params
  const table: Record<string, Record<string, (req: ParamRequest) => Promise<Response>>> = {};
  for (const def of opts.routes) {
    const [method, path] = def.key.split(" ") as [string, string];
    (table[path] ??= {})[method] = async (req) => withCors(req, await run(def, opts.token, req));
  }

  return Bun.serve({
    hostname: "127.0.0.1",
    port: opts.port,
    routes: table,
    fetch(req, server) {
      const url = new URL(req.url);
      if (req.method === "OPTIONS") return withCors(req, new Response(null, { status: 204 }));
      if (req.method === "GET" && url.pathname === "/api/events") {
        if (!isAuthorized(req, url, opts.token)) return errorJson(401, "unauthorized");
        if (server.upgrade(req)) return;
        return errorJson(400, "expected a WebSocket upgrade");
      }
      return withCors(req, errorJson(404, `no route ${req.method} ${url.pathname}`));
    },
    websocket: {
      open(ws) { ws.subscribe(EVENTS_TOPIC); },
      message() {}, // UI -> server goes over HTTP; nothing to read here
    },
  });
}
