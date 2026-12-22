// Forge credentials. Order: saved in tandem (macOS keychain), then environment variables, then a CLI login
// (`gh auth token`, ~/.aws/credentials). Never logged, never returned to the UI.
// Keychain: service "aide-forge", account "<forge>:<host>", password = base64(JSON credential).
import { homedir } from "node:os";
import { join } from "node:path";
import type { ForgeAccount, ForgeKind } from "@shared/types";
import type { Credential } from "./types";

const SERVICE = "aide-forge";

export async function run(args: string[], stdin?: string): Promise<{ code: number; out: string }> {
  const proc = Bun.spawn(args, { stdin: stdin === undefined ? "ignore" : new Blob([stdin]), stdout: "pipe", stderr: "pipe", timeout: 10_000 });
  const [out, code] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
  return { code, out: out.trim() };
}

type Found = { cred: Credential; source: NonNullable<ForgeAccount["source"]> };
type Source = (forge: string, host: string) => Promise<Found | null>;

/** First source that yields a credential; a source that throws (no keychain, no CLI) is skipped. */
export async function firstCredential(sources: Source[], forge: string, host: string): Promise<Found | null> {
  for (const source of sources) {
    try {
      const found = await source(forge, host);
      if (found?.cred.token) return found;
    } catch { /* unavailable: try the next */ }
  }
  return null;
}

const account = (forge: string, host: string) => `${forge}:${host}`;

export const fromKeychain: Source = async (forge, host) => {
  const { code, out } = await run(["security", "find-generic-password", "-s", SERVICE, "-a", account(forge, host), "-w"]);
  if (code === 0 && out) return { cred: JSON.parse(Buffer.from(out, "base64").toString()) as Credential, source: "saved" };
  // tokens saved before tandem knew other forges
  if (forge !== "github" || host !== "github.com") return null;
  const old = await run(["security", "find-generic-password", "-s", "aide-github", "-a", "default", "-w"]);
  return old.code === 0 && old.out ? { cred: { token: old.out }, source: "saved" } : null;
};

/** Pure: the env var credential for a forge's public host. */
export function envCredential(forge: string, host: string, env: Record<string, string | undefined>): Credential | null {
  const pick = (...names: string[]) => names.map((n) => env[n]).find(Boolean);
  const token = forge === "github" && host === "github.com" ? pick("GH_TOKEN", "GITHUB_TOKEN")
    : forge === "gitlab" && host === "gitlab.com" ? pick("GITLAB_TOKEN")
    : forge === "gitea" ? pick("GITEA_TOKEN")
    : forge === "azure" ? pick("AZURE_DEVOPS_EXT_PAT")
    : forge === "aws" ? pick("AWS_SECRET_ACCESS_KEY") : undefined;
  if (!token) return null;
  return forge === "aws" ? (env.AWS_ACCESS_KEY_ID ? { token, username: env.AWS_ACCESS_KEY_ID } : null) : { token };
}
const fromEnv: Source = async (forge, host) => {
  const cred = envCredential(forge, host, process.env);
  return cred && { cred, source: "env" };
};

/** Pure: the [default] profile's keys from an ~/.aws/credentials file. */
export function awsProfile(ini: string, profile = "default"): Credential | null {
  const section = ini.split(/^\s*\[/m).find((s) => s.startsWith(`${profile}]`));
  const get = (key: string) => section && new RegExp(`^\\s*${key}\\s*=\\s*(\\S+)`, "m").exec(section)?.[1];
  const id = get("aws_access_key_id");
  const secret = get("aws_secret_access_key");
  return id && secret ? { token: secret, username: id } : null;
}
const fromCli: Source = async (forge, host) => {
  if (forge === "github") {
    const { code, out } = await run(["gh", "auth", "token", "--hostname", host]);
    return code === 0 && out ? { cred: { token: out }, source: "cli" } : null;
  }
  if (forge === "aws") {
    const cred = awsProfile(await Bun.file(join(homedir(), ".aws", "credentials")).text());
    return cred && { cred, source: "cli" };
  }
  return null; // shortcut: no glab / az CLI logins; tokens or env vars only
};

export const readCredential = (forge: ForgeKind, host: string) => firstCredential([fromKeychain, fromEnv, fromCli], forge, host);

/** Stores (or replaces) the credential. The caller has already checked it with the forge. */
export async function saveCredential(forge: string, host: string, cred: Credential): Promise<void> {
  const value = Buffer.from(JSON.stringify(cred)).toString("base64"); // base64: no quote can break out of the command line
  // Via `security -i` stdin, so the secret never shows up in the process list. forge and host are validated (no quotes).
  const { code } = await run(["security", "-i"], `add-generic-password -U -s "${SERVICE}" -a "${account(forge, host)}" -w "${value}"\n`);
  if (code !== 0 || (await fromKeychain(forge, host))?.cred.token !== cred.token) throw new Error("could not store the credential in the keychain");
}

export async function removeCredential(forge: string, host: string): Promise<void> {
  await run(["security", "delete-generic-password", "-s", SERVICE, "-a", account(forge, host)]);
  if (forge === "github" && host === "github.com") await run(["security", "delete-generic-password", "-s", "aide-github", "-a", "default"]);
}
