// GitHub REST/GraphQL over HTTP with the resolved credential (see credentials.ts).
/** `path` is relative to api.github.com. Resolves to the parsed JSON; rejects with GitHub's own message. */
export type Api = (method: string, path: string, body?: unknown) => Promise<unknown>;

/** Errors the poller and UI match on: "no token", "token rejected", anything with "rate limit". */
/** `host`: github.com, or a GitHub Enterprise Server host (REST under /api/v3, GraphQL at /api/graphql). */
export function createApi(readToken: () => Promise<string | null>, fetchFn: typeof fetch = fetch, host = "github.com"): Api {
  const base = host === "github.com" ? "https://api.github.com" : `https://${host}/api/v3`;
  return async (method, path, body) => {
    const token = await readToken();
    if (!token) throw new Error("no token");
    const url = path === "/graphql" && host !== "github.com" ? `https://${host}/api/graphql` : `${base}${path}`;
    const res = await fetchFn(url, {
      method,
      headers: { Authorization: `Bearer ${token}`, "User-Agent": "tandem", Accept: "application/vnd.github+json", ...(body !== undefined && { "Content-Type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = (await res.json().catch(() => null)) as { message?: string } | null;
    if (res.status === 401) throw new Error("token rejected");
    const limited = res.headers.get("x-ratelimit-remaining") === "0" || res.status === 429 || /rate limit/i.test(json?.message ?? "");
    if (limited) throw new Error("API rate limit exceeded");
    if (!res.ok) throw new Error(`${json?.message ?? res.status} (HTTP ${res.status})`);
    return json;
  };
}

export const graphql = (api: Api, query: string, variables: Record<string, unknown>) => api("POST", "/graphql", { query, variables });
