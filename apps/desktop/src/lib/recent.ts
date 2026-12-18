/** Recently opened model files, kept on this computer for the home screen. */
export interface RecentFile {
  path: string;
  name: string;
  openedAt: number;
  lastSliceSeconds?: number;
  lastSliceGrams?: number;
}

const KEY = "brixell.recent";
const MAX = 12;

export function loadRecent(): RecentFile[] {
  try {
    const raw = localStorage.getItem(KEY);
    const list = raw ? (JSON.parse(raw) as RecentFile[]) : [];
    return Array.isArray(list) ? list.filter((r) => typeof r.path === "string") : [];
  } catch {
    return [];
  }
}

export function fileName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

/** Puts the files first, newest on top, without duplicates. */
export function rememberFiles(paths: string[], now = Date.now()): RecentFile[] {
  const existing = loadRecent();
  const byPath = new Map(existing.map((r) => [r.path, r]));
  const fresh = paths.map((path) => {
    const prev = byPath.get(path);
    return {
      path,
      name: fileName(path),
      openedAt: now,
      ...(prev?.lastSliceSeconds !== undefined ? { lastSliceSeconds: prev.lastSliceSeconds } : {}),
      ...(prev?.lastSliceGrams !== undefined ? { lastSliceGrams: prev.lastSliceGrams } : {}),
    };
  });
  const list = [...fresh, ...existing.filter((r) => !paths.includes(r.path))].slice(0, MAX);
  localStorage.setItem(KEY, JSON.stringify(list));
  return list;
}

/** Records the latest slice duration and filament weight on matching recent files. */
export function recordRecentSlice(paths: string[], seconds: number, grams: number): RecentFile[] {
  const existing = loadRecent();
  if (!Number.isFinite(seconds) || seconds <= 0 || !Number.isFinite(grams) || grams <= 0) {
    return existing;
  }
  const targets = new Set(paths.filter(Boolean));
  if (targets.size === 0) return existing;
  let changed = false;
  const list = existing.map((item) => {
    if (!targets.has(item.path)) return item;
    changed = true;
    return { ...item, lastSliceSeconds: seconds, lastSliceGrams: grams };
  });
  if (changed) localStorage.setItem(KEY, JSON.stringify(list));
  return list;
}

export function forgetFile(path: string): RecentFile[] {
  const list = loadRecent().filter((r) => r.path !== path);
  localStorage.setItem(KEY, JSON.stringify(list));
  return list;
}
