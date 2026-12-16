import { expect, test } from "bun:test";
import { checkManifest } from "./manifest";

const ok = { name: "Admin", cwd: "/work/api/admin", run: "bun run dev", url: "http://localhost:3000", port: 3000 };

test("accepts a cwd inside a folder", () => {
  expect(checkManifest(ok, ["/work/api"])).toEqual({ manifest: ok });
});

test("accepts the folder itself", () => {
  expect("manifest" in checkManifest({ ...ok, cwd: "/work/api" }, ["/work/api"])).toBe(true);
});

test("rejects a sibling with a shared prefix", () => {
  expect(checkManifest({ ...ok, cwd: "/work/api-old" }, ["/work/api"])).toHaveProperty("error");
});

test("rejects a cwd that climbs out with ..", () => {
  expect(checkManifest({ ...ok, cwd: "/work/api/../secrets" }, ["/work/api"])).toHaveProperty("error");
});

test("rejects a non-http url", () => {
  expect(checkManifest({ ...ok, url: "file:///etc/passwd" }, ["/work/api"])).toEqual({ error: "url must be http or https" });
});

test("rejects a missing run command with the field name", () => {
  const r = checkManifest({ ...ok, run: "" }, ["/work/api"]);
  expect("error" in r && r.error.startsWith("run:")).toBe(true);
});
