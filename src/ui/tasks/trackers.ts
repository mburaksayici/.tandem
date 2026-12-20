// What the UI knows about each tracker: names, what a sign-in needs, where to make a token.
import type { TrackerKind } from "@shared/types";

export interface TrackerInfo {
  kind: TrackerKind;
  label: string;
  blurb: string;
  host: { label: string; placeholder: string } | null; // null: one fixed host, never asked
  fixedHost: string;
  extra: { label: string; placeholder: string } | null; // stored as the account's username
  secretLabel: string;
  help: string; // where to make the token
  picks: string | null; // what the user chooses to watch after connecting ("boards", "sheets and reports")
  picksRequired: boolean;
}

export const TRACKERS: TrackerInfo[] = [
  { kind: "jira", label: "Jira", blurb: "Issues assigned to you. Atlassian Cloud, or Data Center with a personal access token.",
    host: { label: "Site", placeholder: "acme.atlassian.net" }, fixedHost: "", extra: { label: "Account email (Cloud only)", placeholder: "you@acme.com" },
    secretLabel: "API token", help: "https://id.atlassian.com/manage-profile/security/api-tokens", picks: null, picksRequired: false },
  { kind: "monday", label: "monday.com", blurb: "Items where you are a person on the board. Pick which boards to watch to keep API use low.",
    host: null, fixedHost: "monday.com", extra: null, secretLabel: "Personal API token", help: "https://support.monday.com/hc/en-us/articles/360005144659", picks: "boards", picksRequired: false },
  { kind: "trello", label: "Trello", blurb: "Cards you are a member of. The list a card sits in is its status.",
    host: null, fixedHost: "trello.com", extra: { label: "API key", placeholder: "from your Power-Up admin page" }, secretLabel: "Token", help: "https://trello.com/power-ups/admin", picks: null, picksRequired: false },
  { kind: "smartsheet", label: "Smartsheet", blurb: "Smartsheet has no tasks: choose the sheets or reports to watch. Rows with you in a contact column show up.",
    host: null, fixedHost: "smartsheet.com", extra: null, secretLabel: "API access token", help: "https://help.smartsheet.com/articles/2482389-generate-API-key", picks: "sheets and reports", picksRequired: true },
  { kind: "asana", label: "Asana", blurb: "Incomplete tasks assigned to you, in every workspace.",
    host: null, fixedHost: "app.asana.com", extra: null, secretLabel: "Personal access token", help: "https://app.asana.com/0/my-apps", picks: null, picksRequired: false },
  { kind: "clickup", label: "ClickUp", blurb: "Open tasks assigned to you, in every workspace.",
    host: null, fixedHost: "clickup.com", extra: null, secretLabel: "Personal API token", help: "https://app.clickup.com/settings/apps", picks: null, picksRequired: false },
  { kind: "redmine", label: "Redmine", blurb: "Open issues assigned to you on your own server. An admin must enable the REST API.",
    host: { label: "Server", placeholder: "redmine.example.com" }, fixedHost: "", extra: null, secretLabel: "API key", help: "", picks: null, picksRequired: false },
];

export const trackerInfo = (kind: TrackerKind) => TRACKERS.find((t) => t.kind === kind)!;
