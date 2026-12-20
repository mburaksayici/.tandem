import type { RepoStatus } from "@shared/types";
import { useEffect, useState } from "react";
import { api, subscribe } from "../lib/api";

/** Every connected repo's status on its code host, loaded once and kept live by `repo.updated` events. */
export function useRepos() {
  const [statuses, setStatuses] = useState<RepoStatus[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const load = () => {
    setLoading(true);
    api("GET /api/repos").then((s) => { setStatuses(s); setError(null); }, (err: Error) => setError(err.message)).finally(() => setLoading(false));
  };
  useEffect(() => {
    load();
    return subscribe((e) => {
      if (e.type === "repo.updated") setStatuses((prev) => [...(prev ?? []).filter((s) => s.folderId !== e.status.folderId), e.status]);
      if (e.type === "accounts.updated") load(); // a new sign-in changes what can be read
    });
  }, []);
  return { statuses, error, loading, load };
}
