/** Sites whose `brixell://` links open without asking, chosen by the user in the question itself. */
const KEY = "brixell.linkSites";

export function trustedSites(): string[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(list) ? list.filter((s): s is string => typeof s === "string") : [];
  } catch {
    return [];
  }
}

export function trustSite(host: string): void {
  localStorage.setItem(KEY, JSON.stringify([...new Set([...trustedSites(), host])]));
}

export function forgetSites(): void {
  localStorage.removeItem(KEY);
}
