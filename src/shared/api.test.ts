import { expect, test } from "bun:test";
import { zAddFolders } from "./api";

test("folders may be absolute paths on macOS, Linux and Windows, never relative", () => {
  const ok = (p: string) => zAddFolders.safeParse({ paths: [p] }).success;
  for (const p of ["/Users/me/repo", "C:\\Users\\me\\repo", "d:/work", "\\\\server\\share\\repo"]) expect(ok(p)).toBe(true);
  for (const p of ["repo", "./repo", "C:repo", "~/repo", ""]) expect(ok(p)).toBe(false);
});
