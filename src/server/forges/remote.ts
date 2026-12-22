// Pure: a git remote URL -> which forge and repo it points at.
import type { ForgeKind, RepoRef } from "@shared/types";

/** Hosts recognised by name. Self-hosted ones (GitHub Enterprise, a company GitLab or Gitea) come from saved accounts. */
const PUBLIC: Record<string, ForgeKind> = {
  "github.com": "github", "gitlab.com": "gitlab", "bitbucket.org": "bitbucket", "dev.azure.com": "azure",
  "ssh.dev.azure.com": "azure", "gitea.com": "gitea", "codeberg.org": "gitea",
};

/** { host, path } from https, ssh://, git:// and scp-style (git@host:path) URLs; user and port dropped. */
function split(url: string): { host: string; path: string } | null {
  const u = url.trim();
  const full = /^(?:https?|ssh|git):\/\/(?:[^@/]+@)?([^/:]+)(?::\d+)?\/(.+)$/i.exec(u);
  const scp = full ? null : /^(?:[^@/\s]+@)?([^/:\s]+):(?!\/)(.+)$/.exec(u);
  const m = full ?? scp;
  return m ? { host: m[1]!.toLowerCase(), path: m[2]!.replace(/\.git\/?$|\/$/g, "") } : null;
}

const forgeOf = (host: string, known: Record<string, ForgeKind>): ForgeKind | null =>
  known[host] ?? PUBLIC[host] ?? (host.endsWith(".visualstudio.com") ? "azure" : /(^|\.)gitlab\./.test(host) ? "gitlab" : /(^|\.)(gitea|forgejo)\./.test(host) ? "gitea" : null);

/** `known`: extra host -> forge pairs from saved accounts. Null for hosts tandem can't place. */
export function parseRemote(url: string, known: Record<string, ForgeKind> = {}): RepoRef | null {
  // AWS CodeCommit: codecommit::<region>://<name>, codecommit://<name> (region from config: unknown), or the git-codecommit HTTPS/SSH host
  const cc = /^codecommit::([a-z0-9-]+):\/\/(?:[^@/]+@)?([\w.-]+)$/.exec(url.trim());
  if (cc) return { forge: "aws", host: cc[1]!, repo: cc[2]! };
  const parts = split(url);
  if (!parts) return null;
  const { host, path } = parts;
  const aws = /^git-codecommit\.([a-z0-9-]+)\.amazonaws\.com$/.exec(host);
  if (aws) {
    const m = /^v1\/repos\/([\w.-]+)$/.exec(path);
    return m ? { forge: "aws", host: aws[1]!, repo: m[1]! } : null;
  }
  const forge = forgeOf(host, known);
  if (!forge) return null;
  const segs = path.split("/").filter(Boolean);
  if (forge === "azure") {
    // https://dev.azure.com/org/project/_git/repo, git@ssh.dev.azure.com:v3/org/project/repo, https://org.visualstudio.com/project/_git/repo
    if (host.endsWith(".visualstudio.com")) {
      const i = segs.indexOf("_git");
      return i === 1 && segs[2] ? { forge, host: "dev.azure.com", repo: `${host.split(".")[0]}/${segs[0]}/${segs[2]}` } : null;
    }
    const s = segs[0] === "v3" ? segs.slice(1) : segs.filter((x) => x !== "_git");
    return s.length === 3 ? { forge, host: "dev.azure.com", repo: s.join("/") } : null;
  }
  if (segs.some((s) => !/^[\w.-]+$/.test(s))) return null;
  if (forge === "gitlab") return segs.length >= 2 ? { forge, host, repo: segs.join("/") } : null;
  return segs.length === 2 ? { forge, host, repo: segs.join("/") } : null;
}
