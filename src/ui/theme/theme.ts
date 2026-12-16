import { useLayoutEffect, useState } from "react";

type Theme = "dark" | "light";

/** Dark by default; the choice is kept in localStorage and set as `<html data-theme>`. */
export function useTheme() {
  const [theme, setTheme] = useState<Theme>(() => (localStorage.getItem("aide.theme") === "light" ? "light" : "dark"));
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("aide.theme", theme);
  }, [theme]);
  return [theme, setTheme] as const;
}
