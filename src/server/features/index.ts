import { zCreateFeature, zSuggestGroups } from "@shared/api";
import type { AgentKind, Feature } from "@shared/types";
import { acpSdk } from "../agent/acp";
import { realSdk, type AgentSdk } from "../agent/sdk";
import type { ServerCtx } from "../ctx";
import { route, type AreaRoutes } from "../route";
import { MAX_CANDIDATES, oneShot, suggestGroups } from "./suggest";

interface Row { id: string; panel_id: string; name: string; created_at: number }
const toFeature = (r: Row): Feature => ({ id: r.id, panelId: r.panel_id, name: r.name, createdAt: r.created_at });

/** A feature is a name; its members are the conversations whose `featureId` points at it (set through PATCH /api/conversations/:id). */
export const featureRoutes = ({ db }: ServerCtx, sdkFor: (kind: AgentKind) => AgentSdk = (k) => (k === "claude" ? realSdk : acpSdk(k))) => {
  // a feature with no open member has nothing to draw
  const listed = (panelId: string) =>
    db.query<Row, [string]>(
      `SELECT * FROM features f WHERE panel_id = ? AND EXISTS (SELECT 1 FROM conversations c WHERE c.feature_id = f.id AND c.status = 'open') ORDER BY created_at`,
    ).all(panelId).map(toFeature);

  return [
  route("GET /api/panels/:id/features", ({ params }) => listed(params.id!)),

  // read-only: proposes, the UI applies through POST /api/features + PATCH /api/conversations/:id
  route("POST /api/panels/:id/features/suggest", ({ params, body }) => {
    const cands = db.query<{ id: string; title: string }, [string, number]>(
      "SELECT id, title FROM conversations WHERE panel_id = ? AND status = 'open' AND feature_id IS NULL ORDER BY updated_at DESC LIMIT ?",
    ).all(params.id!, MAX_CANDIDATES);
    return suggestGroups(oneShot(sdkFor(body.agent), body.agent), cands, listed(params.id!));
  }, zSuggestGroups),

  route("POST /api/features", ({ body }) => {
    const feature: Feature = { id: crypto.randomUUID(), panelId: body.panelId, name: body.name, createdAt: Date.now() };
    db.run("INSERT INTO features (id, panel_id, name, created_at) VALUES (?, ?, ?, ?)", [feature.id, feature.panelId, feature.name, feature.createdAt]);
    return feature;
  }, zCreateFeature),
  ];
};

export const features: AreaRoutes = (ctx) => featureRoutes(ctx);
