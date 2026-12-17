// Wraps the theme's Layout/Provider (`docusaurus swizzle @docusaurus/theme-classic Layout/Provider
// --wrap`) to change one thing: what a tab does when the theme is picked in another one.
import { useColorMode } from "@docusaurus/theme-common";
import SiteStorage from "@generated/site-storage";
import { type ThemeChoice, themeFromOtherTab } from "@site/src/lib/themeFromOtherTab";
import type { Props } from "@theme/Layout/Provider";
import Provider from "@theme-original/Layout/Provider";
import { type ReactNode, useEffect } from "react";

const THEME_KEY = `theme${SiteStorage.namespace}`;

/** `persist` is in the code and not in the types: themeFromOtherTab.test.ts holds it there. */
type SetColorMode = (choice: ThemeChoice, options?: { persist: boolean }) => void;

/**
 * Docusaurus stores again the theme it hears from another tab, and that write is news for every
 * other tab: when two changes cross, three open pages flip between light and dark without end.
 * Here the other tab's choice is shown, and never stored a second time.
 */
function ThemeFromOtherTabs(): null {
  const { setColorMode }: { setColorMode: SetColorMode } = useColorMode();
  useEffect(() => {
    const follow = (event: StorageEvent) => {
      const choice = themeFromOtherTab(event, THEME_KEY);
      if (choice === undefined) return;
      event.stopImmediatePropagation();
      setColorMode(choice, { persist: false });
    };
    window.addEventListener("storage", follow, { capture: true });
    return () => window.removeEventListener("storage", follow, { capture: true });
  }, [setColorMode]);
  return null;
}

export default function LayoutProvider({ children }: Props): ReactNode {
  return (
    <Provider>
      <ThemeFromOtherTabs />
      {children}
    </Provider>
  );
}
