import { GitPullRequest } from "lucide-react";
import { EmptyState } from "../shell/EmptyState";

export default function GitHubPage() {
  return (
    <EmptyState
      icon={GitPullRequest}
      title="GitHub"
      text="Pull requests, CI runs, review comments and deployments for the repos in this panel."
      action="Connect GitHub"
    />
  );
}
