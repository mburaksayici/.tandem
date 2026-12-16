import { expect, test } from "bun:test";
import { parseGitHubRemote } from "./remote";

test("https remote with .git", () => expect(parseGitHubRemote("https://github.com/acme/billing.git")).toBe("acme/billing"));
test("https remote without .git and trailing slash", () => expect(parseGitHubRemote("https://github.com/acme/billing/")).toBe("acme/billing"));
test("https remote with a token user", () => expect(parseGitHubRemote("https://x-access-token:abc@github.com/acme/billing.git")).toBe("acme/billing"));
test("scp-style ssh remote", () => expect(parseGitHubRemote("git@github.com:acme/my.repo.git\n")).toBe("acme/my.repo"));
test("ssh:// remote", () => expect(parseGitHubRemote("ssh://git@github.com/acme/billing.git")).toBe("acme/billing"));
test("non-GitHub host is null", () => expect(parseGitHubRemote("git@gitlab.com:acme/billing.git")).toBeNull());
test("lookalike host is null", () => expect(parseGitHubRemote("https://github.com.evil.io/acme/billing")).toBeNull());
test("extra path segments are null", () => expect(parseGitHubRemote("https://github.com/acme/billing/tree/main")).toBeNull());
