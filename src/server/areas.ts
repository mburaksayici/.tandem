import { routes as health } from "./health";
import { panels } from "./panels";
import { plugins } from "./plugins";
import type { AreaRoutes } from "./route";

/** Every server area's routes. Append your area here. */
export const areas: AreaRoutes[] = [health, plugins, panels];
