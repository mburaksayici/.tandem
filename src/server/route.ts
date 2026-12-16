import type { ZodType } from "zod";
import type { Api, ApiKey } from "@shared/api";
import type { ServerCtx } from "./ctx";

/** A handler gets path params and the already-validated body. Throw HttpError for 4xx. */
export type Handler<K extends ApiKey> = (args: {
  params: Record<string, string>;
  body: Api[K]["body"];
  url: URL;
}) => Promise<Api[K]["res"] | Response> | Api[K]["res"] | Response;

export interface RouteDef<K extends ApiKey = ApiKey> {
  key: K;
  schema?: ZodType; // body validator from @shared/api
  handler: Handler<K>;
}

/** Each area exports `routes(ctx): RouteDef[]` from its index.ts; main.ts mounts them all. */
export type AreaRoutes = (ctx: ServerCtx) => RouteDef<any>[];

export const route = <K extends ApiKey>(key: K, handler: Handler<K>, schema?: ZodType): RouteDef<K> => ({ key, handler, schema });

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
