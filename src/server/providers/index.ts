// Model providers: vendors or gateways an agent's model calls go to. The key lives in the keychain (account "provider:<id>").
import type { Database } from "bun:sqlite";
import { zBindProvider, zSaveProvider } from "@shared/api";
import type { AgentKind, ModelProvider } from "@shared/types";
import { firstCredential, fromKeychain, removeCredential, saveCredential } from "../forges/credentials";
import { HttpError, route, type AreaRoutes } from "../route";
import { keyHint, PROTOCOL, providerEnv } from "./env";

interface Row { id: string; name: string; preset_id: string | null; endpoints: string; model: string | null; key_hint: string; agents: string }
const toProvider = (r: Row): ModelProvider => ({ id: r.id, name: r.name, presetId: r.preset_id, endpoints: JSON.parse(r.endpoints), model: r.model, keyHint: r.key_hint, agents: JSON.parse(r.agents) });
const list = (db: Database) => db.query<Row, []>("SELECT * FROM providers ORDER BY created_at").all().map(toProvider);
const SLOT = "provider";

/** Env and model for a new session of `agent`: its bound provider's, or nothing (the agent's own sign-in). */
export async function agentProvider(db: Database, agent: AgentKind): Promise<{ env: Record<string, string>; model: string | null } | null> {
  const p = list(db).find((x) => x.agents.includes(agent));
  if (!p) return null;
  const key = (await firstCredential([fromKeychain], SLOT, p.id))?.cred.token;
  if (!key) throw new Error(`The API key for ${p.name} is missing from the keychain. Add it again in Settings > Model providers.`);
  return { env: providerEnv(agent, p, key), model: p.model };
}

export const providers: AreaRoutes = ({ db }) => [
  route("GET /api/providers", () => list(db)),
  route("POST /api/providers", async ({ body }) => {
    const old = body.id ? list(db).find((p) => p.id === body.id) : undefined;
    if (body.id && !old) throw new HttpError(404, "This provider no longer exists.");
    if (!old && !body.apiKey) throw new HttpError(400, "Paste the API key.");
    const id = old?.id ?? crypto.randomUUID();
    const next = { ...body, agents: old?.agents ?? [] };
    for (const a of next.agents) {
      try { providerEnv(a, next, "check"); } catch (err) { throw new HttpError(400, `${(err as Error).message} Or switch the agent to its own sign-in first.`); }
    }
    if (body.apiKey) await saveCredential(SLOT, id, { token: body.apiKey });
    db.query(`INSERT INTO providers (id, name, preset_id, endpoints, model, key_hint, agents, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET name = excluded.name, preset_id = excluded.preset_id, endpoints = excluded.endpoints, model = excluded.model, key_hint = excluded.key_hint`)
      .run(id, body.name, body.presetId, JSON.stringify(body.endpoints), body.model, body.apiKey ? keyHint(body.apiKey) : old!.keyHint, JSON.stringify(next.agents), Date.now());
    return list(db).find((p) => p.id === id)!;
  }, zSaveProvider),
  route("DELETE /api/providers/:id", async ({ params }) => {
    if (!list(db).some((p) => p.id === params.id)) throw new HttpError(404, "This provider no longer exists.");
    await removeCredential(SLOT, params.id!);
    db.query("DELETE FROM providers WHERE id = ?").run(params.id!);
    return { ok: true as const };
  }),
  route("POST /api/providers/bind", ({ body }) => {
    const all = list(db);
    const target = body.providerId === null ? null : all.find((p) => p.id === body.providerId);
    if (body.providerId !== null && !target) throw new HttpError(404, "This provider no longer exists.");
    if (target) {
      try { providerEnv(body.agent, target, "check"); } catch (err) { throw new HttpError(400, `${(err as Error).message}.`); }
    }
    const set = db.query("UPDATE providers SET agents = ? WHERE id = ?");
    db.transaction(() => all.forEach((p) => {
      const agents = p.agents.filter((a) => a !== body.agent).concat(p.id === target?.id ? [body.agent] : []);
      set.run(JSON.stringify(agents), p.id);
    }))();
    return list(db);
  }, zBindProvider),
];

