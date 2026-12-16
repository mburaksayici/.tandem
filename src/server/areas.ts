import { routes as health } from "./health";
import { github } from "./github";
import { history } from "./history";
import { panels } from "./panels";
import { plugins } from "./plugins";
import { snapshots } from "./snapshot";
import { agentWithDiffs } from "./turn-diffs";
import type { AreaRoutes } from "./route";

/** Every server area's routes. Append your area here. */
export const areas: AreaRoutes[] = [health, plugins, github, snapshots, agentWithDiffs, panels, history];
