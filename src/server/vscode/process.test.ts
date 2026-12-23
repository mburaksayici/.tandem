import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { install } from "./process";

const dir = mkdtempSync(join(tmpdir(), "tandem-install-"));
mkdirSync(join(dir, "src/out"), { recursive: true });
writeFileSync(join(dir, "src/out/server-main.js"), "// stub");
await Bun.$`tar -czf ${join(dir, "a.tar.gz")} -C ${join(dir, "src")} .`.quiet();
const tgz = await Bun.file(join(dir, "a.tar.gz")).bytes();
const sha = new Bun.CryptoHasher("sha256").update(tgz).digest("hex");
const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response(tgz) });
afterAll(() => server.stop(true));
const url = `http://127.0.0.1:${server.port}/a.tar.gz`;

test("a download matching its checksum is unpacked into place", async () => {
  const root = join(dir, "ok/1.0");
  await install(url, sha, root);
  expect(readFileSync(join(root, "out/server-main.js"), "utf8")).toBe("// stub");
  expect(existsSync(`${root}.partial`)).toBe(false);
});

test("a download with the wrong checksum installs nothing", async () => {
  const root = join(dir, "bad/1.0");
  await expect(install(url, "0".repeat(64), root)).rejects.toThrow("checksum");
  expect(existsSync(root)).toBe(false);
});
