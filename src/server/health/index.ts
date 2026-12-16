import pkg from "../../../package.json";
import { route, type AreaRoutes } from "../route";

export const routes: AreaRoutes = () => [
  route("GET /api/health", () => ({ ok: true as const, version: pkg.version })),
];
