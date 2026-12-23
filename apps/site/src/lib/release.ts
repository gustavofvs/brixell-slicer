import releases from "@/generated/releases.json";
import type { Release } from "./release-links";
import { REPO } from "./site";

export * from "./release-links";

/**
 * The version people get now, from the file the app's own updater reads. It has no request limit, unlike
 * GitHub's API. Asked again every ten minutes, so a release shows up here without touching the site.
 */
export async function latestRelease(): Promise<Release | null> {
  try {
    const answer = await fetch(`${REPO}/releases/latest/download/latest.json`, { next: { revalidate: 600 }, signal: AbortSignal.timeout(8000) });
    if (!answer.ok) return null;
    const { version, pub_date } = (await answer.json()) as { version?: unknown; pub_date?: unknown };
    const v = String(version).replace(/^v/, "");
    if (!/^\d+\.\d+\.\d+$/.test(v)) return null;
    return { version: v, date: typeof pub_date === "string" ? pub_date : null };
  } catch {
    return null;
  }
}

const number = (v: string) => v.split(".").reduce((n, part) => n * 1000 + Number(part), 0);

/** A version the site already describes and nobody can download yet. */
export const comingAfter = (latest: Release | null) => {
  const next = releases[0]?.version;
  return latest && next && number(next) > number(latest.version) ? next : null;
};

/** Notes of what people can download: the ones of a version still being prepared stay out. */
export async function publishedNotes() {
  const latest = await latestRelease();
  return releases.filter((r) => !latest || number(r.version) <= number(latest.version));
}
