import { expect, test } from "bun:test";
import { createApi } from "./api";

const res = (body: unknown, init: ResponseInit = {}) => Response.json(body, init);
const api = (r: Response, token: string | null = "ghp_x") => createApi(async () => token, (async () => r) as unknown as typeof fetch);

test("no credential, rejected credential and rate limit each get their own message", async () => {
  await expect(api(res({}), null)("GET", "/user")).rejects.toThrow("no token");
  await expect(api(res({}, { status: 401 }))("GET", "/user")).rejects.toThrow("token rejected");
  await expect(api(res({ message: "API rate limit exceeded" }, { status: 403 }))("GET", "/user")).rejects.toThrow("rate limit");
});

test("GitHub's message and status reach the caller; success returns the JSON", async () => {
  await expect(api(res({ message: "Not Found" }, { status: 404 }))("PUT", "/x")).rejects.toThrow("Not Found (HTTP 404)");
  expect(await api(res({ ok: 1 }))("GET", "/x")).toEqual({ ok: 1 });
});
