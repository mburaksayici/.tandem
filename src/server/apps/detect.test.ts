import { expect, test } from "bun:test";
import { detectDevServer } from "./detect";

test("finds a package-manager dev script", () => {
  expect(detectDevServer(['{"command":"cd web && pnpm run dev"}'])).toBe("ran `pnpm run dev`");
});

test("finds python and docker servers", () => {
  expect(detectDevServer(["uvicorn app.main:app --reload"])).toBe("ran `uvicorn app.main:app`");
  expect(detectDevServer(["docker compose up -d"])).toBe("ran `docker compose up`");
  expect(detectDevServer(["python3 -m http.server 8000"])).toBe("ran `python3 -m http.server`");
});

test("a command wins over a URL in an earlier message", () => {
  expect(detectDevServer(["see http://localhost:3000", "bun run dev"])).toBe("ran `bun run dev`");
});

test("falls back to a localhost URL in output", () => {
  expect(detectDevServer(["  ➜  Local:   http://127.0.0.1:5173/\n"])).toBe("served http://127.0.0.1:5173/");
});

test("ignores builds, tests and remote URLs", () => {
  expect(detectDevServer(["npm run build", "bun test", "https://example.com:8080/x", "npm install vite"])).toBeNull();
});

test("finds a bare framework CLI at a command start", () => {
  expect(detectDevServer(['{"command":"npx vite --port 4000"}'])).toBe("ran `vite`");
  expect(detectDevServer(["cd web && next dev"])).toBe("ran `next dev`");
});
