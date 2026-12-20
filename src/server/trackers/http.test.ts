import { expect, test } from "bun:test";
import { baseUrl, dayMs, safeUrl, timeMs } from "./http";

test("http only for local hosts", () => {
  expect(baseUrl("acme.atlassian.net")).toBe("https://acme.atlassian.net");
  expect(baseUrl("192.168.1.5:3000")).toBe("http://192.168.1.5:3000");
  expect(baseUrl("redmine.corp.internal")).toBe("http://redmine.corp.internal");
  expect(baseUrl("10.example.com")).toBe("https://10.example.com"); // looks like 10.x but is a public name
});

test("dates", () => {
  expect(dayMs("2025-03-01")).toBe(Date.UTC(2025, 2, 1));
  expect(dayMs(null)).toBeNull();
  expect(timeMs("2025-03-01T10:00:00.000+0100")).toBe(Date.UTC(2025, 2, 1, 9));
  expect(timeMs(undefined)).toBe(0);
});

test("only http(s) links pass", () => {
  expect(safeUrl("javascript:alert(1)")).toBe("");
  expect(safeUrl("https://x.test/a")).toBe("https://x.test/a");
});
