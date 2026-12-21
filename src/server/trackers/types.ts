// The one interface every task tracker implements; each maps its own API onto the shared Task.
import type { Task, TrackerKind } from "@shared/types";
import type { Credential } from "../forges/types";

export interface NewTask { title: string; notes?: string; destination: string }

export const MAX_TASKS = 200; // per account: a list longer than this is not a to-do list

/**
 * Errors follow the forges' rule: "token rejected" (401), a message containing "rate limit" (back off),
 * anything else is shown as is. Never put the token in a message.
 */
export interface Tracker {
  kind: TrackerKind;
  label: string;
  /** Host signed in by default, or null when the user must type it (Jira site, Redmine server). */
  defaultHost: string | null;
  /** Checks the credential; returns who it belongs to. */
  verify(host: string, cred: Credential): Promise<string>;
  /** Open tasks assigned to the token's owner, newest update first, at most MAX_TASKS. `scope`: ids the user chose, or null. */
  mine(host: string, cred: Credential, scope: string[] | null): Promise<Task[]>;
  /** Where a new task can go: projects, lists, boards or sheets, depending on the tracker. */
  destinations(host: string, cred: Credential): Promise<{ id: string; name: string }[]>;
  /** Creates a task in `destination`, assigned to the token's owner so it shows up in `mine`. Returns where to open it. */
  create(host: string, cred: Credential, input: NewTask): Promise<{ url: string }>;
  /** Boards / sheets the user can choose to watch (Monday, Smartsheet). */
  choices?(host: string, cred: Credential): Promise<{ id: string; name: string }[]>;
}
