import type { Task, TrackerAccount } from "@shared/types";
import { useEffect, useState } from "react";
import { api, subscribe } from "../lib/api";

/** Every connected tracker's account and tasks, loaded once and kept live by `trackers.updated`. */
export function useTasks() {
  const [accounts, setAccounts] = useState<TrackerAccount[] | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    Promise.all([api("GET /api/trackers/accounts"), api("GET /api/trackers/tasks")]).then(([a, t]) => { setAccounts(a); setTasks(t); }, (err: Error) => setError(err.message));
    return subscribe((e) => { if (e.type === "trackers.updated") { setAccounts(e.accounts); setTasks(e.tasks); } });
  }, []);
  const refresh = () => {
    setLoading(true);
    api("POST /api/trackers/refresh", { body: {} }).then(() => setError(null), (err: Error) => setError(err.message)).finally(() => setLoading(false));
  };
  return { accounts, tasks, error, loading, refresh };
}
