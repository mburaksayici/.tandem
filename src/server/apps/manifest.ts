// Pure: validate an app manifest from Haiku or the UI form and keep its cwd inside the allowed folders.
import { resolve, sep } from "node:path";
import { zAppManifest } from "@shared/api";
import type { z } from "zod";

export type AppManifest = z.infer<typeof zAppManifest>;

/** `path` is `folder` or below it, after resolving `..`. */
export const isInside = (path: string, folder: string) => {
  const p = resolve(path), f = resolve(folder);
  return p === f || p.startsWith(f.endsWith(sep) ? f : f + sep);
};

/** A valid manifest, or a message the UI can show next to the form. */
export function checkManifest(raw: unknown, folders: string[]): { manifest: AppManifest } | { error: string } {
  const parsed = zAppManifest.safeParse(raw);
  if (!parsed.success) return { error: parsed.error.issues.map((i) => `${i.path.join(".") || "manifest"}: ${i.message}`).join("; ") };
  const m = parsed.data;
  if (!folders.some((f) => isInside(m.cwd, f))) return { error: `cwd ${m.cwd} is not inside this conversation's folders` };
  if (m.url && !/^https?:$/.test(new URL(m.url).protocol)) return { error: "url must be http or https" };
  return { manifest: { ...m, cwd: resolve(m.cwd) } };
}

/** Where to look for the app: its url, else localhost on its port. */
export const appUrl = (m: Pick<AppManifest, "url" | "port">) => m.url ?? (m.port ? `http://localhost:${m.port}` : null);
