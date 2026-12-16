import { AppWindow } from "lucide-react";
import { EmptyState } from "../shell/EmptyState";

export default function AppsPage() {
  return (
    <EmptyState
      icon={AppWindow}
      title="Apps"
      text="Internal apps flagged from conversations live here, with how to run them and what they look like."
      action="Flag an app"
    />
  );
}
