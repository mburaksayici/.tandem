// What the UI knows about each code host: names, where to make a token, what else a sign-in needs, how to check out a PR.
import type { ForgeKind } from "@shared/types";

export interface ForgeInfo {
  kind: ForgeKind;
  label: string;
  blurb: string;
  defaultHost: string | null; // null: you always type the host (Gitea / Forgejo)
  selfHosted: boolean; // another host can be added (GitHub Enterprise, your GitLab, ...)
  hostLabel: string; // "Host" or, for AWS, "Region"
  extra: { label: string; placeholder: string; hint: string } | null; // stored as the account's username
  secretLabel: string;
  secretPlaceholder: string;
  scopes: string; // what the token needs
  tokenUrl(host: string, extra: string): string;
  change: "Pull request" | "Merge request";
  prefix: "#" | "!";
  checkout(n: number, head: string): string;
}

const fetchBranch = (_n: number, head: string) => `git fetch origin ${head} && git switch ${head}`;

export const FORGES: ForgeInfo[] = [
  {
    kind: "github", label: "GitHub", blurb: "Pull requests, Actions checks, deployments. github.com and GitHub Enterprise Server.",
    defaultHost: "github.com", selfHosted: true, hostLabel: "Host", extra: null,
    secretLabel: "Personal access token", secretPlaceholder: "ghp_… or github_pat_…", scopes: "repo, read:org, workflow",
    tokenUrl: (host) => `https://${host}/settings/tokens/new?description=tandem&scopes=repo,read:org,workflow`,
    change: "Pull request", prefix: "#", checkout: (n) => `gh pr checkout ${n}`,
  },
  {
    kind: "gitlab", label: "GitLab", blurb: "Merge requests, pipelines, environments. gitlab.com or your own instance.",
    defaultHost: "gitlab.com", selfHosted: true, hostLabel: "Host", extra: null,
    secretLabel: "Personal access token", secretPlaceholder: "glpat-…", scopes: "api",
    tokenUrl: (host) => `https://${host}/-/user_settings/personal_access_tokens?name=tandem&scopes=api`,
    change: "Merge request", prefix: "!", checkout: (n) => `glab mr checkout ${n}`,
  },
  {
    kind: "bitbucket", label: "Bitbucket", blurb: "Pull requests, Pipelines build statuses and deployments on Bitbucket Cloud.",
    defaultHost: "bitbucket.org", selfHosted: false, hostLabel: "Host",
    extra: { label: "Atlassian email", placeholder: "you@company.com", hint: "The email you sign in to Atlassian with." },
    secretLabel: "API token", secretPlaceholder: "ATATT…", scopes: "read and write for repositories and pull requests",
    tokenUrl: () => "https://id.atlassian.com/manage-profile/security/api-tokens",
    change: "Pull request", prefix: "#", checkout: fetchBranch,
  },
  {
    kind: "azure", label: "Azure DevOps", blurb: "Azure Repos pull requests and Azure Pipelines builds.",
    defaultHost: "dev.azure.com", selfHosted: false, hostLabel: "Host",
    extra: { label: "Organization", placeholder: "contoso", hint: "From dev.azure.com/<organization>. The token is checked against it." },
    secretLabel: "Personal access token", secretPlaceholder: "52-character token", scopes: "Code (Read & write), Build (Read)",
    tokenUrl: (_host, org) => (org ? `https://dev.azure.com/${encodeURIComponent(org)}/_usersSettings/tokens` : "https://dev.azure.com"),
    change: "Pull request", prefix: "#", checkout: (n) => `az repos pr checkout --id ${n}`,
  },
  {
    kind: "gitea", label: "Gitea / Forgejo", blurb: "Self-hosted Gitea or Forgejo, and Codeberg. Pull requests and commit statuses.",
    defaultHost: null, selfHosted: true, hostLabel: "Host", extra: null,
    secretLabel: "Access token", secretPlaceholder: "40-character token", scopes: "repository (read & write), user (read)",
    tokenUrl: (host) => `https://${host || "codeberg.org"}/user/settings/applications`,
    change: "Pull request", prefix: "#", checkout: fetchBranch,
  },
  {
    kind: "aws", label: "AWS CodeCommit", blurb: "CodeCommit pull requests and the CodePipeline runs fed by each repo.",
    defaultHost: "us-east-1", selfHosted: true, hostLabel: "Region",
    extra: { label: "Access key ID", placeholder: "AKIA…", hint: "An IAM user's key with CodeCommit and CodePipeline read access (write to merge)." },
    secretLabel: "Secret access key", secretPlaceholder: "40-character secret", scopes: "codecommit:*, codepipeline:List*/Get*, sts:GetCallerIdentity",
    tokenUrl: () => "https://console.aws.amazon.com/iam/home#/security_credentials",
    change: "Pull request", prefix: "#", checkout: fetchBranch,
  },
];

export const forgeInfo = (kind: ForgeKind) => FORGES.find((f) => f.kind === kind)!;

/** The repo's own page on its host. */
export function repoUrl(r: { forge: ForgeKind; host: string; repo: string }): string {
  if (r.forge === "azure") { const [org, project, name] = r.repo.split("/"); return `https://dev.azure.com/${org}/${project}/_git/${name}`; }
  if (r.forge === "aws") return `https://${r.host}.console.aws.amazon.com/codesuite/codecommit/repositories/${r.repo}/browse?region=${r.host}`;
  return `https://${r.host}/${r.repo}`;
}

/** One commit's page on its host. */
export function commitUrl(r: { forge: ForgeKind; host: string; repo: string }, sha: string): string {
  if (r.forge === "aws") return `https://${r.host}.console.aws.amazon.com/codesuite/codecommit/repositories/${r.repo}/commit/${sha}?region=${r.host}`;
  const path = { github: "commit", gitlab: "-/commit", bitbucket: "commits", azure: "commit", gitea: "commit" }[r.forge];
  return `${repoUrl(r)}/${path}/${sha}`;
}
