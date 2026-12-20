// AWS Signature Version 4: signs one request so AWS APIs accept it. No SDK; the spec is a few hashes.
import { createHash, createHmac } from "node:crypto";

export interface SignInput {
  method: string;
  url: string;
  region: string;
  service: string;
  body: string;
  headers: Record<string, string>;
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
  now: Date;
}

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const hmac = (key: string | Buffer, s: string) => createHmac("sha256", key).update(s).digest();
// RFC 3986: encodeURIComponent leaves !'()* alone, SigV4 wants them escaped
const encode = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/** Returns `headers` plus X-Amz-Date, X-Amz-Security-Token (if a session) and Authorization. */
export function signRequest(i: SignInput): Record<string, string> {
  const url = new URL(i.url);
  const amzDate = i.now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, ""); // 20150830T123600Z
  const day = amzDate.slice(0, 8);
  const headers: Record<string, string> = { ...i.headers, Host: url.host, "X-Amz-Date": amzDate };
  if (i.sessionToken) headers["X-Amz-Security-Token"] = i.sessionToken;

  const canon = Object.entries(headers)
    .map(([k, v]) => [k.toLowerCase(), v.trim().replace(/\s+/g, " ")] as const)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const signedHeaders = canon.map(([k]) => k).join(";");
  const query = [...url.searchParams].map(([k, v]) => `${encode(k)}=${encode(v)}`).sort().join("&");
  const request = [
    i.method.toUpperCase(), url.pathname || "/", query,
    canon.map(([k, v]) => `${k}:${v}\n`).join(""), signedHeaders, sha256(i.body),
  ].join("\n");

  const scope = `${day}/${i.region}/${i.service}/aws4_request`;
  const toSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256(request)].join("\n");
  const key = [i.region, i.service, "aws4_request"].reduce<Buffer>((k, part) => hmac(k, part), hmac(`AWS4${i.secretAccessKey}`, day));
  const signature = createHmac("sha256", key).update(toSign).digest("hex");
  const { Host: _, ...send } = headers; // fetch sets Host itself, from the same url
  return { ...send, Authorization: `AWS4-HMAC-SHA256 Credential=${i.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}` };
}
