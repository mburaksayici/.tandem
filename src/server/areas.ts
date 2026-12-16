import { routes as health } from "./health";
import { github } from "./github";
import { plugins } from "./plugins";
import type { AreaRoutes } from "./route";

/** Every server area's routes. Append your area here. */
export const areas: AreaRoutes[] = [health, plugins, github];
