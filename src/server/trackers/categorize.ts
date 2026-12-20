import type { TaskCategory } from "@shared/types";

/** Pure: Trello lists, Asana sections, Monday labels and Redmine statuses have no category, so read it from the name. */
export function categoryOf(label: string | null | undefined): TaskCategory {
  if (!label) return "todo";
  if (/\b(done|complete[d]?|closed|shipped|resolved|finished|released)\b/i.test(label)) return "done";
  if (/\b(doing|in progress|progress|review|wip|working|started|testing|blocked|active)\b/i.test(label)) return "doing";
  return "todo";
}
