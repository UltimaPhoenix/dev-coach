// The theme picked in another tab of the site, read from a `storage` event.

export type ThemeChoice = "light" | "dark" | null;

/**
 * The choice another tab just stored: `null` is "follow the system". `undefined` when the event is
 * not that: another key, or an event a script made. Docusaurus sends itself scripted ones for a
 * change made in this tab, and those must reach it untouched.
 */
export function themeFromOtherTab(
  event: Pick<StorageEvent, "isTrusted" | "key" | "newValue">,
  themeKey: string,
): ThemeChoice | undefined {
  if (!event.isTrusted || event.key !== themeKey) return undefined;
  return event.newValue === "dark" || event.newValue === "light" ? event.newValue : null;
}
