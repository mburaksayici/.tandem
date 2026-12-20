import { expect, test } from "bun:test";
import { awsProfile, envCredential, firstCredential } from "./credentials";

test("first source with a credential wins; a throwing or empty source is skipped", async () => {
  const boom = async () => { throw new Error("no keychain"); };
  const env = async () => ({ cred: { token: "from-env" }, source: "env" as const });
  expect(await firstCredential([boom, async () => null, env], "github", "github.com")).toEqual({ cred: { token: "from-env" }, source: "env" });
  expect(await firstCredential([boom, async () => ({ cred: { token: "" }, source: "cli" as const })], "github", "github.com")).toBeNull();
});

test("env vars only stand in for the public host; aws needs both keys", () => {
  expect(envCredential("github", "github.com", { GITHUB_TOKEN: "t" })).toEqual({ token: "t" });
  expect(envCredential("github", "ghe.acme.io", { GITHUB_TOKEN: "t" })).toBeNull();
  expect(envCredential("aws", "eu-west-1", { AWS_SECRET_ACCESS_KEY: "s" })).toBeNull();
  expect(envCredential("aws", "eu-west-1", { AWS_SECRET_ACCESS_KEY: "s", AWS_ACCESS_KEY_ID: "AKIA1" })).toEqual({ token: "s", username: "AKIA1" });
});

test("aws credentials file: the default profile, not another one", () => {
  const ini = "[work]\naws_access_key_id = AKIAWORK\naws_secret_access_key = w\n\n[default]\naws_access_key_id=AKIADEF\naws_secret_access_key=d\n";
  expect(awsProfile(ini)).toEqual({ token: "d", username: "AKIADEF" });
  expect(awsProfile("[work]\naws_access_key_id = A\n")).toBeNull();
});
