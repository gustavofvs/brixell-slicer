/** True on macOS, so the UI can show ⌘ instead of Ctrl. */
export function isMac(): boolean {
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  const platform = nav.userAgentData?.platform ?? navigator.platform ?? "";
  return /mac/i.test(platform);
}

/** Label for the primary modifier key: ⌘ on macOS, Ctrl on Windows. */
export function modKeyLabel(): string {
  return isMac() ? "⌘" : "Ctrl";
}
