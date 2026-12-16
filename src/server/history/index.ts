import { zHistoryQuery } from "@shared/api";
import { route, type AreaRoutes } from "../route";
import { searchHistory } from "./search";

export const history: AreaRoutes = ({ db }) => [
  route("POST /api/history/search", ({ body }) => searchHistory(db, body), zHistoryQuery),
];
