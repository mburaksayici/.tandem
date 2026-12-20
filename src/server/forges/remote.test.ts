import { expect, test } from "bun:test";
import { parseRemote } from "./remote";

test.each([
  ["https://github.com/acme/billing.git", { forge: "github", host: "github.com", repo: "acme/billing" }],
  ["git@github.com:acme/my.repo.git\n", { forge: "github", host: "github.com", repo: "acme/my.repo" }],
  ["ssh://git@github.com/acme/billing.git", { forge: "github", host: "github.com", repo: "acme/billing" }],
  ["https://x-access-token:abc@github.com/acme/billing/", { forge: "github", host: "github.com", repo: "acme/billing" }],
  ["git@gitlab.com:group/sub/proj.git", { forge: "gitlab", host: "gitlab.com", repo: "group/sub/proj" }],
  ["https://gitlab.acme.io/platform/api.git", { forge: "gitlab", host: "gitlab.acme.io", repo: "platform/api" }],
  ["git@bitbucket.org:team/web.git", { forge: "bitbucket", host: "bitbucket.org", repo: "team/web" }],
  ["https://jo@bitbucket.org/team/web.git", { forge: "bitbucket", host: "bitbucket.org", repo: "team/web" }],
  ["https://acme@dev.azure.com/acme/Shop/_git/checkout", { forge: "azure", host: "dev.azure.com", repo: "acme/Shop/checkout" }],
  ["git@ssh.dev.azure.com:v3/acme/Shop/checkout", { forge: "azure", host: "dev.azure.com", repo: "acme/Shop/checkout" }],
  ["https://acme.visualstudio.com/Shop/_git/checkout", { forge: "azure", host: "dev.azure.com", repo: "acme/Shop/checkout" }],
  ["https://codeberg.org/forgejo/forgejo.git", { forge: "gitea", host: "codeberg.org", repo: "forgejo/forgejo" }],
  ["https://git-codecommit.eu-west-1.amazonaws.com/v1/repos/payments", { forge: "aws", host: "eu-west-1", repo: "payments" }],
  ["ssh://APKAEIBAERJR2EXAMPLE@git-codecommit.us-east-2.amazonaws.com/v1/repos/payments", { forge: "aws", host: "us-east-2", repo: "payments" }],
  ["codecommit::eu-central-1://payments", { forge: "aws", host: "eu-central-1", repo: "payments" }],
])("%s", (url, ref) => expect(parseRemote(url)).toEqual(ref as never));

test("self-hosted hosts are placed by saved accounts", () => {
  expect(parseRemote("git@code.acme.io:team/api.git")).toBeNull();
  expect(parseRemote("git@code.acme.io:team/api.git", { "code.acme.io": "github" })).toEqual({ forge: "github", host: "code.acme.io", repo: "team/api" });
});

test("lookalikes and odd paths are null", () => {
  expect(parseRemote("https://github.com.evil.io/acme/billing")).toBeNull();
  expect(parseRemote("https://github.com/acme/billing/tree/main")).toBeNull();
  expect(parseRemote("/Users/me/repo")).toBeNull();
});
