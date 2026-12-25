import { routes as health } from "./health";
import { forges } from "./forges";
import { history } from "./history";
import { features } from "./features";
import { panels } from "./panels";
import { plugins } from "./plugins";
import { snapshots } from "./snapshot";
import { timeline } from "./timeline";
import { agentWithDiffs } from "./turn-diffs";
import { apps } from "./apps";
import { sessionImport } from "./agent/import";
import { helper } from "./agent/helper";
import { agentSetup } from "./agent/setup";
import { providers } from "./providers";
import { trackers } from "./trackers";
import { files } from "./files";
import type { AreaRoutes } from "./route";

/** Every server area's routes. Append your area here. */
export const areas: AreaRoutes[] = [health, plugins, forges, snapshots, agentWithDiffs, panels, features, history, timeline, apps, trackers, sessionImport, agentSetup, helper, providers, files];
