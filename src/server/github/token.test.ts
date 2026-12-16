import { expect, test } from "bun:test";
import { saveToken } from "./token";

// Only the paths that stop before the keychain; writing the real keychain in tests is off limits.
test("a token with shell-ish characters is refused before any network call", async () => {
  let called = false;
  const f = (async () => { called = true; return new Response(); }) as unknown as typeof fetch;
  await expect(saveToken('ghp_abc" -w "x', f)).rejects.toThrow("unexpected characters");
  expect(called).toBe(false);
});

test("a token GitHub rejects is not stored", async () => {
  const f = (async () => new Response(null, { status: 401 })) as unknown as typeof fetch;
  await expect(saveToken("ghp_notvalid123", f)).rejects.toThrow("GitHub rejected the token (401)");
});
