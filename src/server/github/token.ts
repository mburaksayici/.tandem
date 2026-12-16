// GitHub token: macOS keychain (service "aide-github"), else env GITHUB_TOKEN. Never logged, never returned to the UI.
import { HttpError } from "../route";

const SERVICE = "aide-github";
const ACCOUNT = "default";
// GitHub tokens (ghp_, github_pat_, gho_ ...) are word characters; anything else could break out of the keychain command line.
const TOKEN_SHAPE = /^[A-Za-z0-9_]+$/;

async function run(args: string[], stdin?: string): Promise<{ code: number; out: string }> {
  const proc = Bun.spawn(args, { stdin: stdin === undefined ? "ignore" : new Blob([stdin]), stdout: "pipe", stderr: "pipe", timeout: 10_000 });
  const [out, code] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
  return { code, out: out.trim() };
}

export async function readToken(): Promise<string | null> {
  try {
    const { code, out } = await run(["security", "find-generic-password", "-s", SERVICE, "-a", ACCOUNT, "-w"]);
    if (code === 0 && out) return out;
  } catch (err) {
    console.error(`[github] keychain read failed: ${err instanceof Error ? err.message : "unknown"}`);
  }
  return process.env.GITHUB_TOKEN || null;
}

/** Checks the token against GET /user, then stores it. Throws HttpError 400 if GitHub rejects it. */
export async function saveToken(token: string, fetchFn: typeof fetch = fetch): Promise<void> {
  if (!TOKEN_SHAPE.test(token)) throw new HttpError(400, "token has unexpected characters");
  const res = await fetchFn("https://api.github.com/user", { headers: { Authorization: `Bearer ${token}`, "User-Agent": "aide" } });
  if (!res.ok) throw new HttpError(400, `GitHub rejected the token (${res.status})`);
  // Via `security -i` stdin, so the token never shows up in the process list.
  const { code } = await run(["security", "-i"], `add-generic-password -U -s "${SERVICE}" -a "${ACCOUNT}" -w "${token}"\n`);
  if (code !== 0 || (await readToken()) !== token) throw new HttpError(500, "could not store the token in the keychain");
}
