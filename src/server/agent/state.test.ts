import { expect, test } from "bun:test";
import { transition } from "./state";

test("send starts a turn from idle, done and error", () => {
  for (const from of ["idle", "done", "error"] as const) expect(transition(from, "send")).toEqual({ state: "running", notify: null });
});

test("send while the agent waits on the user keeps needs-you", () => {
  expect(transition("needs-you", "send").state).toBe("needs-you");
});

test("first permission beeps needs-you, a second one does not", () => {
  expect(transition("running", "permission")).toEqual({ state: "needs-you", notify: "needs-you" });
  expect(transition("needs-you", "permission")).toEqual({ state: "needs-you", notify: null });
});

test("answering all permissions resumes running", () => {
  expect(transition("needs-you", "permissions-cleared").state).toBe("running");
  expect(transition("idle", "permissions-cleared").state).toBe("idle");
});

test("ok result is done with a done beep", () => {
  expect(transition("running", "result-ok")).toEqual({ state: "done", notify: "done" });
});

test("interrupt goes idle silently, failure goes error silently", () => {
  expect(transition("needs-you", "interrupted")).toEqual({ state: "idle", notify: null });
  expect(transition("running", "failed")).toEqual({ state: "error", notify: null });
});

test("app start resets live states to idle and leaves the rest", () => {
  expect(transition("running", "app-start").state).toBe("idle");
  expect(transition("needs-you", "app-start").state).toBe("idle");
  expect(transition("done", "app-start").state).toBe("done");
  expect(transition("error", "app-start").state).toBe("error");
});
