// The cheap helper-agent one-shot that reads a conversation and says how to run the app it built.
import type { Ask } from "../agent/helper";
import type { TextMessage } from "../agent/store";

const job = {
  system: "You read coding-agent conversations and extract how to run the internal web app they built or used. Be exact; never invent commands.",
  schema: {
      type: "object",
      properties: {
        name: { type: "string", description: "short human name of the app" },
        cwd: { type: "string", description: "absolute directory to run the command in" },
        run: { type: "string", description: "shell command that starts the app, e.g. bun run dev" },
        url: { type: ["string", "null"], description: "http URL the app serves, if known" },
        port: { type: ["integer", "null"], description: "TCP port the app listens on, if known" },
      },
      required: ["name", "cwd", "run", "url", "port"],
      additionalProperties: false,
  },
};

/** Raw (unvalidated) manifest from the helper agent; throws if the query failed. Validate with checkManifest. */
export async function extractManifest(ask: Ask, messages: TextMessage[], folders: string[]): Promise<unknown> {
  const transcript = messages.filter((m) => m.role !== "system").map((m) => `${m.role}: ${m.text}`).join("\n");
  // shortcut: last 12000 chars only; run commands are usually near the end, summarise older turns if extraction misses them
  const prompt = [
    `Folders of this conversation (cwd must be one of them or inside one):\n${folders.join("\n")}`,
    `Conversation:\n${transcript.slice(-12_000)}`,
    "Which app does this conversation run? Give its name, cwd, run command, url and port.",
  ].join("\n\n");
  return ask({ ...job, prompt });
}
