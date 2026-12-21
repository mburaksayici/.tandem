import { zCreateFeature } from "@shared/api";
import type { Feature } from "@shared/types";
import type { ServerCtx } from "../ctx";
import { route, type AreaRoutes } from "../route";

interface Row { id: string; panel_id: string; name: string; created_at: number }
const toFeature = (r: Row): Feature => ({ id: r.id, panelId: r.panel_id, name: r.name, createdAt: r.created_at });

/** A feature is a name; its members are the conversations whose `featureId` points at it (set through PATCH /api/conversations/:id). */
export const features: AreaRoutes = ({ db }: ServerCtx) => [
  // a feature with no open member has nothing to draw
  route("GET /api/panels/:id/features", ({ params }) =>
    db.query<Row, [string]>(
      `SELECT * FROM features f WHERE panel_id = ? AND EXISTS (SELECT 1 FROM conversations c WHERE c.feature_id = f.id AND c.status = 'open') ORDER BY created_at`,
    ).all(params.id!).map(toFeature)),

  route("POST /api/features", ({ body }) => {
    const feature: Feature = { id: crypto.randomUUID(), panelId: body.panelId, name: body.name, createdAt: Date.now() };
    db.run("INSERT INTO features (id, panel_id, name, created_at) VALUES (?, ?, ?, ?)", [feature.id, feature.panelId, feature.name, feature.createdAt]);
    return feature;
  }, zCreateFeature),
];
