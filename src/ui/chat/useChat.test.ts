import { afterEach, expect, spyOn, test } from "bun:test";
import type { PermissionRequest } from "@shared/types";

(globalThis as { window?: unknown }).window ??= {}; // lib/api reads the shell's port from it
const { answerPermission, createLive } = await import("./useChat");
const calls: string[] = [];
const fetchSpy = spyOn(globalThis, "fetch").mockImplementation((async (url: string, init: RequestInit) => {
  calls.push(`${init.method} ${String(url).replace(/^https?:\/\/[^/]+/, "").replace(/\?.*/, "")} ${init.body}`);
  return Response.json({});
}) as unknown as typeof fetch);
afterEach(() => { calls.length = 0; });
const ask = (toolName: string) => ({ id: "p1", convId: "c1", toolName, input: {} }) as unknown as PermissionRequest;

test("auto-mode is switched on before the call is allowed; an approved plan leaves plan mode", async () => {
  await answerPermission(ask("Bash"), true, undefined, "auto");
  expect(calls).toEqual(['PATCH /api/conversations/c1 {"permissionMode":"auto"}', 'POST /api/permissions/p1 {"allow":true}']);
  calls.length = 0;
  await answerPermission(ask("ExitPlanMode"), true);
  expect(calls).toEqual(['POST /api/permissions/p1 {"allow":true}', 'PATCH /api/conversations/c1 {"permissionMode":"acceptEdits"}']);
  calls.length = 0;
  await answerPermission(ask("ExitPlanMode"), false, "smaller");
  expect(calls).toEqual(['POST /api/permissions/p1 {"allow":false,"message":"smaller"}']);
  fetchSpy.mockRestore();
});

test("live text grows per block, and a stored message takes only its own blocks away", () => {
  const live = createLive(), seen: string[] = [];
  const off = live.subscribe((t) => seen.push(t));
  live.add({ "m1:0": "Hel" });
  live.add({ "m1:0": "lo", "m2:0": "next" });
  live.drop("m1");
  off();
  live.drop();
  expect(seen).toEqual(["Hel", "Hello\n\nnext", "next"]);
  expect(live.text()).toBe("");
});
