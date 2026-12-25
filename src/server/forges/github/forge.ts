// GitHub (github.com and GitHub Enterprise Server) as a Forge: GraphQL for status, REST for files and writes.
import type { Forge } from "../types";
import { createApi, graphql } from "./api";
import { mapRepo, REPO_QUERY, zRepoResponse } from "./map";
import { commentPull, fetchPull, jobLog, mergePull, replyThread, resolveThread } from "./pr";

export function createGitHub(fetchFn: typeof fetch = fetch): Forge {
  const apiFor = (host: string, token: string) => createApi(async () => token, fetchFn, host);
  return {
    kind: "github",
    label: "GitHub",
    defaultHost: "github.com",
    async verify(host, cred) {
      const me = (await apiFor(host, cred.token)("GET", "/user")) as { login?: string } | null;
      return me?.login ?? "unknown";
    },
    async snapshot(ref, cred) {
      const [owner, name] = ref.repo.split("/");
      const parsed = zRepoResponse.safeParse(await graphql(apiFor(ref.host, cred.token), REPO_QUERY, { owner, name }));
      if (!parsed.success) throw new Error("GitHub: unexpected response");
      const { data, errors } = parsed.data;
      if (errors?.some((e) => e.type === "RATE_LIMITED")) throw new Error("GitHub: API rate limit exceeded");
      if (!data?.repository) throw new Error(`GitHub: ${errors?.[0]?.message ?? "repository not found"}`);
      return mapRepo(ref, data.repository, Date.now());
    },
    pull: (ref, n, cred) => fetchPull(apiFor(ref.host, cred.token), ref.repo, n),
    async merge(ref, n, method, cred) { await mergePull(apiFor(ref.host, cred.token), ref.repo, n, method); },
    async comment(ref, n, body, cred) { await commentPull(apiFor(ref.host, cred.token), ref.repo, n, body); },
    async reply(ref, n, threadId, body, cred) { await replyThread(apiFor(ref.host, cred.token), ref.repo, n, threadId, body); },
    resolve: (ref, _n, threadId, cred) => resolveThread(apiFor(ref.host, cred.token), threadId),
    checkLog: (ref, checkId, cred) => jobLog(apiFor(ref.host, cred.token), ref.repo, checkId),
  };
}
