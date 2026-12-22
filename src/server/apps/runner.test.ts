import { expect, test } from "bun:test";
import { createRunner } from "./runner";

const freePort = () => {
  const s = Bun.serve({ port: 0, fetch: () => new Response() });
  const port = s.port!;
  s.stop(true);
  return port;
};

test("runs a real server, sees it ready, keeps its output and stops the whole group", async () => {
  const port = freePort();
  const url = `http://127.0.0.1:${port}`;
  let ready!: () => void;
  const isReady = new Promise<void>((r) => (ready = r));
  const exits: string[] = [];
  const runner = createRunner({ onReady: () => ready(), onExit: (id) => exits.push(id) }, { readyTimeoutMs: 10_000, pollMs: 100 });

  // the trailing echo keeps sh alive as the parent, so only a group kill reaches the server
  const script = `Bun.serve({ port: ${port}, fetch: () => new Response("hi") }); console.log("listening")`;
  runner.start("a", `'${process.execPath}' -e '${script}'; echo after`, import.meta.dir, url);
  await isReady;

  expect(runner.isRunning("a")).toBe(true);
  expect(await (await fetch(url)).text()).toBe("hi");
  expect(runner.logs("a")).toContain("listening");

  await runner.stop("a");
  await Bun.sleep(200);
  expect(runner.isRunning("a")).toBe(false);
  expect(exits).toEqual(["a"]);
  expect(await fetch(url).then(() => "up", () => "down")).toBe("down");
});

test("a command that exits on its own is marked stopped with its output", async () => {
  let exited!: () => void;
  const done = new Promise<void>((r) => (exited = r));
  const runner = createRunner({ onReady: () => {}, onExit: () => exited() });
  runner.start("b", "echo oops; exit 3", import.meta.dir, null);
  await done;
  expect(runner.isRunning("b")).toBe(false);
  expect(runner.logs("b")).toEqual(["$ echo oops; exit 3", "oops", "[tandem] exited with 3"]);
});
