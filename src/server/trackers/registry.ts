import type { TrackerKind } from "@shared/types";
import { createAsana } from "./asana";
import { createClickUp } from "./clickup";
import { createJira } from "./jira";
import { createMonday } from "./monday";
import { createRedmine } from "./redmine";
import { createSmartsheet } from "./smartsheet";
import { createTrello } from "./trello";
import type { Tracker } from "./types";

export const createTrackers = (fetchFn: typeof fetch = fetch): Record<TrackerKind, Tracker> => ({
  jira: createJira(fetchFn), monday: createMonday(fetchFn), trello: createTrello(fetchFn), smartsheet: createSmartsheet(fetchFn),
  asana: createAsana(fetchFn), clickup: createClickUp(fetchFn), redmine: createRedmine(fetchFn),
});
