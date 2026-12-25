import { zCreateFeature, zSuggestGroups } from "@shared/api";
import type { AgentKind, Feature } from "@shared/types";
import { ask, sdkOf } from "../agent/helper";
import { withProvider, type AgentSdk } from "../agent/sdk";
import { agentProvider } from "../providers";
import type { ServerCtx } from "../ctx";
import { route, type AreaRoutes } from "../route";
import { MAX_CANDIDATES, groupsSchema, suggestGroups } from "./suggest";

interface Row { id: string; panel_id: string; name: string; created_at: number }
const toFeature = (r: Row): Feature => ({ id: r.id, panelId: r.panel_id, name: r.name, createdAt: r.created_at });

/** A feature is a name; its members are the conversations whose `featureId` points at it (set through PATCH /api/conversations/:id). */
export const featureRoutes = ({ db }: ServerCtx, sdkFor: (kind: AgentKind) => AgentSdk = sdkOf) => {
  // a feature with no open member has nothing to draw
  const listed = (panelId: string) =>
    db.query<Row, [string]>(
      `SELECT * FROM features f WHERE panel_id = ? AND EXISTS (SELECT 1 FROM conversations c WHERE c.feature_id = f.id AND c.status = 'open') ORDER BY created_at`,
    ).all(panelId).map(toFeature);

  return [
  route("GET /api/panels/:id/features", ({ params }) => listed(params.id!)),

  // read-only: proposes, the UI applies through POST /api/features + PATCH /api/conversations/:id
  route("POST /api/panels/:id/features/suggest", async ({ params, body }) => {
    const kept = listed(params.id!).filter((f) => body.keep.includes(f.id));
    const cands = db.query<{ id: string; title: string }, [string, string, number]>(
      `SELECT id, title FROM conversations WHERE panel_id = ? AND status = 'open' AND (feature_id IS NULL OR feature_id NOT IN (SELECT value FROM json_each(?)))
       ORDER BY updated_at DESC LIMIT ?`,
    ).all(params.id!, JSON.stringify(kept.map((f) => f.id)), MAX_CANDIDATES);
    const env = withProvider(await agentProvider(db, body.agent));
    return suggestGroups((prompt) => ask(sdkFor(body.agent), body.agent, { prompt, schema: groupsSchema, model: null, env }), cands, kept, body.count); // the default model: grouping is worth more than Haiku
  }, zSuggestGroups),

  route("POST /api/features", ({ body }) => {
    const feature: Feature = { id: crypto.randomUUID(), panelId: body.panelId, name: body.name, createdAt: Date.now() };
    db.run("INSERT INTO features (id, panel_id, name, created_at) VALUES (?, ?, ?, ?)", [feature.id, feature.panelId, feature.name, feature.createdAt]);
    return feature;
  }, zCreateFeature),
  ];
};

export const features: AreaRoutes = (ctx) => featureRoutes(ctx);
