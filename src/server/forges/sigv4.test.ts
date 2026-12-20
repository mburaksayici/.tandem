import { expect, test } from "bun:test";
import { signRequest } from "./sigv4";

// AWS SigV4 test suite: get-vanilla / post-vanilla
const base = {
  url: "https://example.amazonaws.com/", region: "us-east-1", service: "service", body: "", headers: {},
  accessKeyId: "AKIDEXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY", now: new Date("2015-08-30T12:36:00Z"),
};
const auth = (sig: string) => `AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, SignedHeaders=host;x-amz-date, Signature=${sig}`;

test("get-vanilla matches the AWS test vector", () => {
  const h = signRequest({ ...base, method: "GET" });
  expect(h.Authorization).toBe(auth("5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31"));
  expect(h["X-Amz-Date"]).toBe("20150830T123600Z");
});

test("post-vanilla matches the AWS test vector", () => {
  expect(signRequest({ ...base, method: "POST" }).Authorization).toBe(auth("5da7c1a2acd57cee7505fc6676e4e544621c30862966e37dddb68e92efbe5d6b"));
});

test("a session token is sent and signed", () => {
  const h = signRequest({ ...base, method: "GET", sessionToken: "tok" });
  expect(h["X-Amz-Security-Token"]).toBe("tok");
  expect(h.Authorization).toContain("SignedHeaders=host;x-amz-date;x-amz-security-token,");
});
