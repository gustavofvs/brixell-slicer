/**
 * Remembers "install it the next time I open the app" between launches.
 * Only the version is kept: if a newer one comes out meanwhile, the user is asked again.
 */
const KEY = "brixell.update.nextLaunch";

export function scheduledVersion(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function scheduleForNextLaunch(version: string) {
  try {
    localStorage.setItem(KEY, version);
  } catch {
    // Private storage off: the prompt just shows again next time.
  }
}

export function clearSchedule() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // Nothing to clear.
  }
}

/** What to do with an update found at launch. */
export function launchDecision(found: string | null, scheduled: string | null): "none" | "install" | "ask" {
  if (!found) return "none";
  return scheduled === found ? "install" : "ask";
}
