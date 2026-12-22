// The one interface every code host implements. Each forge maps its own API onto the shared status types.
import type { ForgeKind, PullDetail, RepoRef, RepoStatus } from "@shared/types";

/** A saved or discovered sign-in. `username`: Bitbucket's Atlassian email, AWS's access key id. */
export interface Credential { token: string; username?: string }

/** One repo's status before it is fanned out to the folders that point at it. */
export type RepoSnapshot = Omit<RepoStatus, "folderId" | "error"> & { defaultBranch: string };

export type MergeMethod = "squash" | "merge" | "rebase";

/**
 * Errors: throw `Error` whose message is exactly "token rejected" (401/invalid credential) or contains
 * "rate limit" (back off); anything else is shown to the user as is, so make it readable
 * ("GitLab: 404 Project Not Found"). Never put the token in a message.
 */
export interface Forge {
  kind: ForgeKind;
  label: string; // "GitLab"
  /** Public host signed in by default ("gitlab.com"), or null when there is none (Gitea is self-hosted). AWS: a default region. */
  defaultHost: string | null;
  /** Checks the credential; returns who it belongs to. */
  verify(host: string, cred: Credential): Promise<string>;
  /** Open PRs/MRs (newest updated first, max 20) with their head commit's checks, failing checks on the default branch, latest deployments (max 10). */
  snapshot(ref: RepoRef, cred: Credential): Promise<RepoSnapshot>;
  pull(ref: RepoRef, number: number, cred: Credential): Promise<PullDetail>;
  merge(ref: RepoRef, number: number, method: MergeMethod, cred: Credential): Promise<void>;
  comment(ref: RepoRef, number: number, body: string, cred: Credential): Promise<void>;
}

/** Shared HTTP JSON helper for forges: maps 401 -> "token rejected", 429 -> rate limit, else "<label>: <their message> (HTTP n)". */
export async function httpJson(fetchFn: typeof fetch, label: string, url: string, init: RequestInit & { json?: unknown } = {}): Promise<unknown> {
  const { json, headers, ...rest } = init;
  const res = await fetchFn(url, {
    ...rest,
    headers: { "User-Agent": "tandem", Accept: "application/json", ...(json !== undefined && { "Content-Type": "application/json" }), ...headers },
    body: json === undefined ? rest.body : JSON.stringify(json),
  });
  const text = await res.text();
  let body: unknown = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  if (res.status === 401) throw new Error("token rejected");
  if (res.status === 429) throw new Error(`${label}: rate limit reached`);
  if (!res.ok) {
    const b = body as { message?: unknown; error?: { message?: unknown } | string; error_description?: unknown } | string | null;
    const msg = typeof b === "string" ? b.slice(0, 200)
      : typeof b?.message === "string" ? b.message
      : typeof b?.error === "object" && typeof b.error?.message === "string" ? b.error.message
      : typeof b?.error === "string" ? b.error
      : res.statusText;
    throw new Error(`${label}: ${msg} (HTTP ${res.status})`);
  }
  return body;
}
