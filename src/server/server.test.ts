import { afterAll, expect, spyOn, test } from "bun:test";
import { zCreatePanel, type ServerEvent } from "@shared/api";
import { HttpError, route } from "./route";
import { EVENTS_TOPIC, startServer } from "./server";

const server = startServer({
  port: 0,
  token: "t0k",
  routes: [
    route("GET /api/health", () => ({ ok: true as const, version: "test" })),
    route("PATCH /api/panels/:id", ({ params, body }) => ({ id: params.id, ...body }) as never),
    route("POST /api/panels", ({ body }) => ({ name: body.name }) as never, zCreatePanel),
    route("DELETE /api/panels/:id", () => { throw new HttpError(404, "no such panel"); }),
    route("DELETE /api/folders/:id", () => { throw new Error("disk on fire"); }),
  ],
});
afterAll(() => server.stop(true));

const base = `http://127.0.0.1:${server.port}`;
const call = (method: string, path: string, init: { body?: unknown; token?: string; origin?: string } = {}) =>
  fetch(base + path, {
    method,
    headers: {
      Authorization: `Bearer ${init.token ?? "t0k"}`,
      ...(init.origin && { Origin: init.origin }),
    },
    body: init.body === undefined ? undefined : typeof init.body === "string" ? init.body : JSON.stringify(init.body),
  });

test("matches a static route", async () => {
  expect(await (await call("GET", "/api/health")).json()).toEqual({ ok: true, version: "test" });
});

test("passes decoded path params to the handler", async () => {
  const res = await call("PATCH", "/api/panels/a%20b");
  expect(await res.json()).toEqual({ id: "a b" });
});

test("unknown path or method is 404", async () => {
  expect((await call("GET", "/api/nope")).status).toBe(404);
  expect((await call("PUT", "/api/panels/x")).status).toBe(404);
});

test("rejects a missing or wrong token with 401", async () => {
  expect((await fetch(base + "/api/health")).status).toBe(401);
  expect((await call("GET", "/api/health", { token: "wrong" })).status).toBe(401);
});

test("accepts the token as ?token= for img and iframe loads", async () => {
  expect((await fetch(base + "/api/health?token=t0k")).status).toBe(200);
});

test("invalid body is 400 with the zod message", async () => {
  const res = await call("POST", "/api/panels", { body: { name: "" } });
  expect(res.status).toBe(400);
  expect((await res.json()).error).toContain("name");
});

test("non-JSON body is 400", async () => {
  expect((await call("POST", "/api/panels", { body: "{oops" })).status).toBe(400);
});

test("valid body reaches the handler parsed", async () => {
  expect(await (await call("POST", "/api/panels", { body: { name: "Billing" } })).json()).toEqual({ name: "Billing" });
});

test("HttpError maps to its status", async () => {
  const res = await call("DELETE", "/api/panels/x");
  expect(res.status).toBe(404);
  expect(await res.json()).toEqual({ error: "no such panel" });
});

test("unexpected errors are 500 and logged, without leaking the message", async () => {
  const log = spyOn(console, "error").mockImplementation(() => {});
  const res = await call("DELETE", "/api/folders/x");
  expect(res.status).toBe(500);
  expect(await res.json()).toEqual({ error: "internal error" });
  expect(log).toHaveBeenCalled();
  log.mockRestore();
});

test("CORS allows the Vite origin and preflight needs no token", async () => {
  const pre = await fetch(base + "/api/panels", { method: "OPTIONS", headers: { Origin: "http://localhost:5173" } });
  expect(pre.status).toBe(204);
  expect(pre.headers.get("access-control-allow-origin")).toBe("http://localhost:5173");
  const other = await call("GET", "/api/health", { origin: "http://localhost:5199" });
  expect(other.headers.get("access-control-allow-origin")).toBe("http://localhost:5199");
  const res = await call("GET", "/api/health", { origin: "https://evil.example" });
  expect(res.headers.get("access-control-allow-origin")).toBeNull();
});

test("events WebSocket needs the token and receives published events", async () => {
  expect((await fetch(base + "/api/events?token=wrong", { headers: { Upgrade: "websocket" } })).status).toBe(401);
  const ws = new WebSocket(`ws://127.0.0.1:${server.port}/api/events?token=t0k`);
  await new Promise((resolve) => (ws.onopen = resolve));
  const event: ServerEvent = { type: "notify", kind: "done", convId: null, title: "t", body: "b" };
  const got = new Promise((resolve) => (ws.onmessage = (m) => resolve(JSON.parse(m.data))));
  server.publish(EVENTS_TOPIC, JSON.stringify(event));
  expect(await got).toEqual(event);
  ws.close();
});
