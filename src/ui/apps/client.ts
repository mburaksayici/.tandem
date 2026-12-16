import type { ApiKey } from "@shared/api";
import { api } from "../lib/api";

/**
 * Calls routes the apps server area adds beyond src/shared/api.ts (POST /api/apps, PATCH /api/apps/:id,
 * GET /api/apps/:id/logs, POST /api/open-url). shortcut: typed here until they're added to the shared contract.
 */
export const extraApi = <T>(key: string, opts: { params?: Record<string, string>; body?: unknown } = {}) =>
  api(key as ApiKey, opts as never) as Promise<T>;
