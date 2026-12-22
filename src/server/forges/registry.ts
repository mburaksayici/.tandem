import type { ForgeKind } from "@shared/types";
import { createAws } from "./aws";
import { createAzure } from "./azure";
import { createBitbucket } from "./bitbucket";
import { createGitea } from "./gitea";
import { createGitHub } from "./github/forge";
import { createGitLab } from "./gitlab";
import type { Forge } from "./types";

/** Every code host tandem talks to, in the order Settings lists them. */
export const createForges = (fetchFn: typeof fetch = fetch): Record<ForgeKind, Forge> => ({
  github: createGitHub(fetchFn),
  gitlab: createGitLab(fetchFn),
  bitbucket: createBitbucket(fetchFn),
  azure: createAzure(fetchFn),
  gitea: createGitea(fetchFn),
  aws: createAws(fetchFn),
});
