import { expect, test } from "bun:test";
import { asPath, hrefPath } from "./paths";

test("paths are found, with their line", () => {
  expect(asPath("src/ui/chat/Prose.tsx:12")).toEqual({ path: "src/ui/chat/Prose.tsx", line: 12 });
  expect(asPath("src/a.ts:12-20")).toEqual({ path: "src/a.ts", line: 12 });
  expect(asPath("src/a.ts#L7")).toEqual({ path: "src/a.ts", line: 7 });
  expect(asPath("package.json")).toEqual({ path: "package.json", line: undefined });
  expect(asPath("src/")?.path).toBe("src/");
  expect(asPath("~/Desktop/out.gif")?.path).toBe("~/Desktop/out.gif");
  expect(asPath("/Users/me/My Folder/a.md")?.path).toBe("/Users/me/My Folder/a.md");
  expect(asPath("C:\\repo\\a.py:3")).toEqual({ path: "C:\\repo\\a.py", line: 3 });
  expect(asPath("file:///tmp/x.png")?.path).toBe("/tmp/x.png");
  expect(asPath("/c/Users/me/a.ts")?.path).toBe("/c/Users/me/a.ts");
  expect(asPath("/C:/Users/me/a.ts:4")).toEqual({ path: "C:/Users/me/a.ts", line: 4 });
  expect(asPath("\\\\server\\share\\a.md")?.path).toBe("\\\\server\\share\\a.md");
  expect(asPath("src/server/fşewş.py")?.path).toBe("src/server/fşewş.py");
  expect(asPath("src/server/snapshot/*")?.path).toBe("src/server/snapshot/");
});

test("code, commands, URLs and routes are not paths", () => {
  for (const s of ["console.log", "os.path", "bun run dev", "foo()", "https://x.dev/a", "@types/node", "/api/files/raw", "1/2", "v1.2", "$HOME/x", "a | b"]) {
    expect(asPath(s)).toBeNull();
  }
});

test("link hrefs: relative and file:// are paths, web and mail links are not", () => {
  expect(hrefPath("docs/plan.md")?.path).toBe("docs/plan.md");
  expect(hrefPath("file:///Users/me/a%20b.png")?.path).toBe("/Users/me/a b.png");
  expect(hrefPath("docs/my%20notes.md")?.path).toBe("docs/my notes.md");
  expect(hrefPath("/C:/x/y.ts")?.path).toBe("C:/x/y.ts");
  expect(hrefPath("C:\\x\\y.ts")?.path).toBe("C:\\x\\y.ts");
  for (const h of ["https://x.dev", "mailto:a@b.c", "#top"]) expect(hrefPath(h)).toBeNull();
});
