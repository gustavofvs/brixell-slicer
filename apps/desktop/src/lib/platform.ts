/** True on macOS, so the UI can show ⌘ instead of Ctrl. */
export function isMac(): boolean {
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  const platform = nav.userAgentData?.platform ?? navigator.platform ?? "";
  return /mac/i.test(platform);
}

/** Prefix for a shortcut with the primary modifier: "⌘" on macOS ("⌘K"), "Ctrl+" on Windows ("Ctrl+K"). */
export function modKeyLabel(): string {
  return isMac() ? "⌘" : "Ctrl+";
}
