import { resolvedTheme, useSettings } from "../settings/store";

type Theme = "dark" | "light";

/** The theme on screen now ("system" resolved), and a setter; stored with the other settings. */
export function useTheme() {
  const [settings, update] = useSettings();
  return [resolvedTheme(settings) as Theme, (theme: Theme) => update({ theme })] as const;
}
